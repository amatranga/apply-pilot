import { prisma } from '@applypilot/database';
import {
  PREPARATION_STEPS,
  type PreparationStep,
} from './application-workspace';
import {
  candidateInput,
  event,
  getApplication,
  transaction,
  failPreparation,
} from './application-service';
import { filterJob } from './filtering';
import { compareJobSkills } from './skill-gaps';
import { requiresManualAnswer } from './application-answers';
import { prepareRequirements } from './preparation/generate-requirements';
import { prepareResume } from './preparation/generate-resume';
import { prepareAnswer } from './preparation/generate-answer';
import { PROFILE_ID, loadTailoringContext } from './preparation/tailoring';
import { TAILORING_VERSION } from './resume-tailoring';

type Result = { status: number; body: unknown };
function check(result: Result) {
  if (result.status >= 400) {
    const body = result.body as { error?: string };
    throw new Error(body.error ?? 'Preparation step failed.');
  }
  return (result.body as { cached?: boolean }).cached
    ? 'Reused saved result.'
    : 'Prepared current result.';
}
class RunEnded extends Error {}

/** Exported for testability: the orchestrator only invokes dependent steps in
 * order and stops before downstream AI calls when a prerequisite fails. */
export async function runPreparationSteps(
  run: (step: PreparationStep) => Promise<void>,
  steps: readonly PreparationStep[] = PREPARATION_STEPS
) {
  for (const step of steps) await run(step);
}

export async function processApplication(
  applicationId: string,
  runId: string,
  retryFrom?: PreparationStep
) {
  // BullMQ renews the job lock. A stale or duplicate queue delivery cannot
  // start a different run. On stalled restart, services reuse persisted inputs.
  const fresh = async () => {
    const app = await getApplication(prisma, applicationId);
    if (app.activeRunId !== runId || app.status !== 'PREPARING')
      throw new RunEnded();
    return app;
  };
  let step: PreparationStep = 'eligibility';
  try {
    await fresh();
    await runPreparationSteps(async (key) => {
      step = key;
      const app = await fresh();
      const earlier =
        retryFrom !== undefined &&
        PREPARATION_STEPS.indexOf(key) < PREPARATION_STEPS.indexOf(retryFrom);
      // Recheck eligibility before every stage, including a retry after a pause.
      const evaluation = filterJob(
        app.jobPosting,
        (await candidateInput(prisma)).preferences
      );
      if (!evaluation.eligible)
        throw new Error(evaluation.reasons.map((x) => x.message).join(' '));
      await transaction(async (db) => {
        const current = await getApplication(db, applicationId);
        if (current.activeRunId !== runId) throw new RunEnded();
        await db.applicationTask.update({
          where: { applicationId_key: { applicationId, key } },
          data: {
            status: 'RUNNING',
            attempts: { increment: 1 },
            startedAt: new Date(),
            message: null,
            completedAt: null,
          },
        });
        await event(
          db,
          applicationId,
          'TASK_STARTED',
          'WORKER',
          key + ' started.'
        );
      });
      let message: string;
      let skipped = false;
      switch (key) {
        case 'eligibility': {
          const evaluation = filterJob(
            app.jobPosting,
            (await candidateInput(prisma)).preferences
          );
          if (!evaluation.eligible)
            throw new Error(evaluation.reasons.map((x) => x.message).join(' '));
          message = evaluation.unknowns.length
            ? 'Eligible with unverified preferences; review warnings.'
            : 'Eligible for preparation.';
          break;
        }
        case 'requirements': {
          const result = await prepareRequirements(app.jobPostingId, !earlier);
          message = check(result);
          if (
            earlier &&
            (result.body as { status?: string }).status !== 'current'
          )
            throw new Error(
              'Earlier requirements are stale. Retry requirements or run full preparation.'
            );
          break;
        }
        case 'skill-gaps': {
          const candidate = await candidateInput(prisma);
          const resumes = await prisma.resumeTemplate.findMany({
            where: { profileId: PROFILE_ID },
          });
          const gaps = compareJobSkills({
            description: app.jobPosting.description,
            profile: candidate.skills,
            resumes,
          });
          message =
            gaps.skills.length +
            ' recognized JD skills; ' +
            gaps.skills.filter((s) => s.profile === 'not_listed').length +
            ' not listed in profile.';
          break;
        }
        case 'resume':
          if (!app.templateId) throw new Error('Select a master resume.');
          if (earlier) {
            const ctx = await loadTailoringContext(
              app.jobPostingId,
              app.templateId
            );
            const existing = ctx.ok
              ? await prisma.tailoredResume.findUnique({
                  where: {
                    jobPostingId_profileId_templateId_inputHash: {
                      jobPostingId: app.jobPostingId,
                      profileId: PROFILE_ID,
                      templateId: app.templateId,
                      inputHash: ctx.inputHash,
                    },
                  },
                })
              : null;
            if (!existing || existing.generatorVersion !== TAILORING_VERSION)
              throw new Error(
                'Earlier resume draft is stale. Retry resume preparation or run full preparation.'
              );
            message = 'Reused saved result.';
          } else
            message = check(
              await prepareResume(app.jobPostingId, app.templateId)
            );
          break;
        case 'answers': {
          const questions = await prisma.applicationQuestion.findMany({
            where: { jobPostingId: app.jobPostingId, profileId: PROFILE_ID },
            orderBy: { id: 'asc' },
          });
          if (!questions.length) {
            skipped = true;
            message =
              'No questions recorded; paste questions from the actual application.';
            break;
          }
          let manual = 0;
          for (const question of questions) {
            await fresh();
            const narrative =
              question.mode === 'NARRATIVE' &&
              !requiresManualAnswer(question.question);
            if (!narrative) manual++;
            // Manual drafts are local blank records, never model requests.
            check(
              await prepareAnswer(app.jobPostingId, question.id, narrative)
            );
          }
          message =
            questions.length +
            ' known questions prepared; ' +
            manual +
            ' require manual answers. All need review.';
          break;
        }
      }
      await transaction(async (db) => {
        const current = await getApplication(db, applicationId);
        if (current.activeRunId !== runId) throw new RunEnded();
        await db.applicationTask.update({
          where: { applicationId_key: { applicationId, key } },
          data: {
            status: skipped ? 'SKIPPED' : 'COMPLETED',
            message,
            completedAt: new Date(),
          },
        });
        await event(
          db,
          applicationId,
          'TASK_COMPLETED',
          'WORKER',
          key + ': ' + message
        );
      });
    });
    await transaction(async (db) => {
      const claimed = await db.application.updateMany({
        where: { id: applicationId, profileId: PROFILE_ID, activeRunId: runId },
        data: { status: 'READY_FOR_REVIEW', activeRunId: null },
      });
      if (claimed.count)
        await event(
          db,
          applicationId,
          'PREPARATION_COMPLETED',
          'WORKER',
          'Materials prepared. Human review required.'
        );
    });
  } catch (cause) {
    if (cause instanceof RunEnded) return;
    const message =
      cause instanceof Error && !cause.name.startsWith('Prisma')
        ? cause.message.slice(0, 500)
        : 'Preparation failed; retry or check the worker configuration.';
    try {
      await transaction(async (db) => {
        const claimed = await db.application.updateMany({
          where: {
            id: applicationId,
            profileId: PROFILE_ID,
            activeRunId: runId,
          },
          data: { status: 'DRAFT', activeRunId: null },
        });
        if (!claimed.count) return;
        await db.applicationTask.updateMany({
          where: { applicationId, runId, key: step },
          data: { status: 'FAILED', message, completedAt: new Date() },
        });
        await db.applicationTask.updateMany({
          where: { applicationId, runId, status: 'PENDING' },
          data: {
            status: 'SKIPPED',
            message: 'Blocked by prerequisite: ' + step,
            completedAt: new Date(),
          },
        });
        await event(
          db,
          applicationId,
          'PREPARATION_FAILED',
          'WORKER',
          step + ': ' + message
        );
      });
    } catch {
      await failPreparation(
        applicationId,
        runId,
        'Preparation interrupted. Retry from saved results.'
      );
    }
    throw new Error('Application preparation failed at ' + step, { cause });
  }
}
