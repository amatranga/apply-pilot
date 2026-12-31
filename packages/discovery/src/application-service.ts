import { isManualOnlyQuestion } from './application-question-policy';
import { randomUUID } from 'node:crypto';
import {
  prisma,
  Prisma,
  type Application,
  type JobPosting,
} from '@applypilot/database';
import { CandidateProfileInputSchema } from './candidate-profile';
import { filterJob } from './filtering';
import { matchJob } from './matching';
import {
  TAILORING_VERSION,
  ResumeSnapshotSchema,
  TailoringPlanSchema,
} from './resume-tailoring';
import { ANSWER_VERSION } from './application-answers';
import { loadTailoringContext, PROFILE_ID } from './preparation/tailoring';
import { loadAnswerContext } from './preparation/application-answers';
import { aiModel } from './preparation/ai';
import { REQUIREMENTS_VERSION } from './preparation/job-requirements';
import { compareJobSkills } from './skill-gaps';
import {
  approvalIsCurrent,
  isEditableApplication,
  isPreparationAllowed,
  manualTransitions,
  packageFingerprint,
  PREPARATION_STEPS,
  safeApplyUrl,
  type ApplicationAction,
  type PreparationStep,
} from './application-workspace';
import { createHash } from 'node:crypto';
import { approvedLetter, coverLetterState } from './preparation/cover-letter';
import { isCoverLetterPending } from './cover-letter';

export class ApplicationError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}
const fail = (status: number, message: string): never => {
  throw new ApplicationError(status, message);
};
type DB = Prisma.TransactionClient;
export function transaction<T>(fn: (db: DB) => Promise<T>) {
  return prisma.$transaction(fn, {
    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    timeout: 20_000,
  });
}
export const applicationWhere = (id: string) => ({ id, profileId: PROFILE_ID });
export async function event(
  db: DB,
  applicationId: string,
  type: string,
  actor: 'CANDIDATE' | 'WORKER' | 'SYSTEM',
  message: string
) {
  return db.applicationEvent.create({
    data: { applicationId, type, actor, message },
  });
}
export async function getApplication(db: DB, id: string) {
  const row = await db.application.findFirst({
    where: applicationWhere(id),
    include: { jobPosting: true },
  });
  if (!row) throw new ApplicationError(404, 'Application not found.');
  return row;
}
export async function createApplication(jobPostingId: string) {
  // A database uniqueness constraint, not a client-side check, prevents duplicates.
  try {
    return await transaction(async (db) => {
      const existing = await db.application.findUnique({
        where: {
          profileId_jobPostingId: { profileId: PROFILE_ID, jobPostingId },
        },
      });
      if (existing) return { application: existing, created: false };
      const [profile, job] = await Promise.all([
        db.candidateProfile.findUnique({
          where: { id: PROFILE_ID },
          select: { id: true },
        }),
        db.jobPosting.findUnique({
          where: { id: jobPostingId },
          select: { id: true },
        }),
      ]);
      if (!profile)
        throw new ApplicationError(422, 'Save a candidate profile first.');
      if (!job) throw new ApplicationError(404, 'Job posting not found.');
      const application = await db.application.create({
        data: { profileId: PROFILE_ID, jobPostingId },
      });
      await event(
        db,
        application.id,
        'CREATED',
        'CANDIDATE',
        'Application created.'
      );
      return { application, created: true };
    });
  } catch (cause) {
    if (
      cause instanceof Prisma.PrismaClientKnownRequestError &&
      ['P2002', 'P2034'].includes(cause.code)
    ) {
      const existing = await prisma.application.findUnique({
        where: {
          profileId_jobPostingId: { profileId: PROFILE_ID, jobPostingId },
        },
      });
      if (existing) return { application: existing, created: false };
    }
    throw cause;
  }
}
/** Permanently remove an application and its job/profile preparation records.
 * The posting and reusable career data are deliberately retained. */
export async function deleteApplication(id: string) {
  return transaction(async (db) => {
    const app = await getApplication(db, id);
    if (app.activeRunId || app.status === 'PREPARING')
      return fail(
        409,
        'Preparation is queued or running. Wait for it to finish (or recover an interrupted run) before deleting.'
      );
    // Inspection rows cascade with the application. Late workers cannot recreate a deleted row.
    const scope = { jobPostingId: app.jobPostingId, profileId: app.profileId };
    // Requirements belong to the posting, not the profile. Do not remove a
    // shared extraction if another profile has an application for this job.
    const shared = await db.application.count({
      where: { jobPostingId: app.jobPostingId, id: { not: id } },
    });
    // Packages and events have restrictive foreign keys; tasks and answers have
    // cascading FKs. Explicit order keeps the entire operation atomic.
    await db.applicationPackage.deleteMany({ where: { applicationId: id } });
    await db.applicationEvent.deleteMany({ where: { applicationId: id } });
    await db.applicationTask.deleteMany({ where: { applicationId: id } });
    await db.applicationCoverLetter.deleteMany({
      where: { applicationId: id },
    });
    await db.applicationQuestion.deleteMany({ where: scope });
    await db.tailoredResume.deleteMany({ where: scope });
    await db.jobEvaluation.deleteMany({ where: scope });
    if (!shared)
      await db.jobRequirements.deleteMany({
        where: { jobPostingId: app.jobPostingId },
      });
    await db.application.delete({ where: applicationWhere(id) });
    return {
      deleted: true as const,
      applicationId: id,
      jobPostingId: app.jobPostingId,
    };
  });
}

export async function candidateInput(db: DB) {
  const profile = await db.candidateProfile.findUnique({
    where: { id: PROFILE_ID },
  });
  if (!profile)
    throw new ApplicationError(422, 'Save a candidate profile first.');
  const parsed = CandidateProfileInputSchema.safeParse({
    name: profile.name,
    headline: profile.headline,
    location: profile.location,
    yearsOfExperience: profile.yearsOfExperience,
    skills: profile.skills,
    preferences: profile.preferences,
  });
  if (!parsed.success)
    throw new ApplicationError(422, 'Review and save your candidate profile.');
  return parsed.data;
}
export function jobSummary(job: JobPosting) {
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    description: job.description,
    location: job.location,
    workplaceType: job.workplaceType,
    employmentType: job.employmentType,
    salaryMinUsd: job.salaryMinUsd,
    salaryMaxUsd: job.salaryMaxUsd,
    metadata: job.metadata,
    postedAt: job.postedAt?.toISOString() ?? null,
    canonicalApplyUrl: safeApplyUrl(job.canonicalApplyUrl),
  };
}

async function inspectReview(
  db: DB,
  app: Application & { jobPosting: JobPosting }
) {
  const job = app.jobPosting;
  const candidate = await candidateInput(db);
  const evaluation = filterJob(job, candidate.preferences);
  const match = matchJob(job, candidate);
  const blockers: string[] = [];
  const warnings = evaluation.unknowns.map((x) => x.message);
  const masters = await db.resumeTemplate.findMany({
    where: { profileId: PROFILE_ID },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  const report = compareJobSkills({
    description: job.description,
    profile: candidate.skills,
    resumes: masters,
  });
  const record = await db.jobRequirements.findUnique({
    where: { jobPostingId: job.id },
  });
  const descriptionHash = createHash('sha256')
    .update(job.description ?? '')
    .digest('hex');
  const requirementsCurrent =
    !!record &&
    record.inputHash === descriptionHash &&
    record.extractorVersion === REQUIREMENTS_VERSION &&
    record.model === aiModel();
  if (!evaluation.eligible)
    blockers.push(...evaluation.reasons.map((r) => r.message));
  if (!job.description?.trim()) blockers.push('Job description is missing.');
  if (!safeApplyUrl(job.canonicalApplyUrl))
    blockers.push('No valid application URL is available.');
  if (!requirementsCurrent) blockers.push('Extract current job requirements.');
  if (!app.templateId || !masters.some((x) => x.id === app.templateId))
    blockers.push('Select an available master resume.');
  let resume = null;
  let resumeCurrent = false;
  if (app.templateId) {
    const context = await loadTailoringContext(job.id, app.templateId, db);
    if (context.ok) {
      const draft = await db.tailoredResume.findUnique({
        where: {
          jobPostingId_profileId_templateId_inputHash: {
            jobPostingId: job.id,
            profileId: PROFILE_ID,
            templateId: app.templateId,
            inputHash: context.inputHash,
          },
        },
      });
      if (draft && draft.generatorVersion === TAILORING_VERSION) {
        resumeCurrent = true;
        if (draft.approvedAt && draft.resumeText.trim()) {
          const snapshot = ResumeSnapshotSchema.parse(draft.snapshot);
          const plan = TailoringPlanSchema.parse(draft.plan);
          resume = {
            id: draft.id,
            templateId: draft.templateId,
            templateName: draft.templateName,
            text: draft.resumeText,
            inputHash: draft.inputHash,
            approvedAt: draft.approvedAt.toISOString(),
            updatedAt: draft.updatedAt.toISOString(),
            acceptedRewriteIds: draft.acceptedRewriteIds,
            contactLine: draft.contactLine,
            evidence: {
              requirements: snapshot.requirements,
              plan,
              facts: snapshot.facts,
            },
          };
        }
      }
    } else blockers.push(context.error);
  }
  if (!resume)
    blockers.push(
      'Approve the current tailored resume for the selected master.'
    );
  const answerContext = await loadAnswerContext(job.id, db);
  const questions = await db.applicationQuestion.findMany({
    where: { jobPostingId: job.id, profileId: PROFILE_ID },
    orderBy: { id: 'asc' },
  });
  const answers = [];
  const questionStates = [];
  for (const question of questions) {
    if (isManualOnlyQuestion(question.question)) {
      warnings.push(
        'Manual-only question omitted; complete on employer site: ' +
          question.question
      );
      continue;
    }
    const ctx = answerContext.ok ? answerContext.input(question) : null;
    const draft = ctx
      ? await db.applicationAnswer.findUnique({
          where: {
            questionId_inputHash: {
              questionId: question.id,
              inputHash: ctx.inputHash,
            },
          },
        })
      : null;
    const current = !!draft && draft.generatorVersion === ANSWER_VERSION;
    const approved =
      current &&
      !!draft.approvedAt &&
      !!draft.answerText.trim() &&
      draft.answerText.length <= (question.maxCharacters ?? 10000);
    questionStates.push({
      id: question.id,
      question: question.question,
      mode: question.mode,
      current,
      approved,
    });
    if (!approved || !draft) {
      blockers.push('Review and approve answer: ' + question.question);
      continue;
    }
    answers.push({
      questionId: question.id,
      question: question.question,
      mode: question.mode,
      maxCharacters: question.maxCharacters,
      id: draft.id,
      revision: draft.revision,
      inputHash: draft.inputHash,
      text: draft.answerText,
      approvedAt: draft.approvedAt!.toISOString(),
      proposal: draft.proposal,
      evidence: draft.snapshot,
    });
  }
  if (!questions.length)
    warnings.push(
      'No application questions recorded. Verify the external form before filing.'
    );
  const coverLetter = await coverLetterState(db, app);
  if (coverLetter.draft && !coverLetter.approved)
    blockers.push(
      isCoverLetterPending(coverLetter.draft.generationStatus)
        ? 'Cover letter generation is in progress.'
        : coverLetter.current
          ? 'Approve or remove the cover letter.'
          : 'Cover letter inputs changed. Remove the stale draft and prepare a current letter if needed.'
    );
  const letter = approvedLetter(coverLetter);
  const snapshot =
    blockers.length === 0 && resume && requirementsCurrent
      ? {
          schemaVersion: 1,
          applicationId: app.id,
          job: jobSummary(job),
          candidate,
          eligibility: evaluation,
          requirements: {
            inputHash: record!.inputHash,
            model: record!.model,
            items: record!.requirements,
          },
          resume,
          answers,
          ...(letter ? { coverLetter: letter } : {}),
          warnings,
        }
      : null;
  return {
    blockers,
    warnings,
    templateOptions: masters.map(({ id, name, targetRole }) => ({
      id,
      name,
      targetRole,
    })),
    evaluation,
    match,
    report,
    requirementsCurrent,
    resumeCurrent,
    resumeApproved: !!resume,
    questionStates,
    coverLetter,
    snapshot,
    inputHash: snapshot ? packageFingerprint(snapshot) : null,
  };
}

async function reviewAndInvalidate(
  db: DB,
  app: Awaited<ReturnType<typeof getApplication>>
) {
  const review = await inspectReview(db, app);
  if (app.status === 'APPROVED') {
    const current =
      app.approvedVersion === null
        ? null
        : await db.applicationPackage.findUnique({
            where: {
              applicationId_version: {
                applicationId: app.id,
                version: app.approvedVersion,
              },
            },
          });
    if (
      !approvalIsCurrent(
        current?.inputHash ?? null,
        review.inputHash,
        review.blockers
      )
    ) {
      const changed = await db.application.update({
        where: { id: app.id },
        data: { status: 'READY_FOR_REVIEW', approvedVersion: null },
      });
      await event(
        db,
        app.id,
        'APPROVAL_INVALIDATED',
        'SYSTEM',
        'Application inputs changed. Review and approve a new package.'
      );
      app = { ...app, ...changed };
    }
  }
  return { app, review };
}

export async function applicationDetail(id: string) {
  return transaction(async (db) => {
    const { app, review } = await reviewAndInvalidate(
      db,
      await getApplication(db, id)
    );
    const [tasks, packages, events] = await Promise.all([
      db.applicationTask.findMany({
        where: { applicationId: id },
        orderBy: { key: 'asc' },
      }),
      db.applicationPackage.findMany({
        where: { applicationId: id },
        orderBy: { version: 'desc' },
        select: { id: true, version: true, approvedAt: true, inputHash: true },
      }),
      db.applicationEvent.findMany({
        where: { applicationId: id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 200,
      }),
    ]);
    return {
      application: { ...app, jobPosting: jobSummary(app.jobPosting) },
      review,
      tasks,
      packages,
      events,
      transitions: manualTransitions(app.status),
    };
  });
}
export type ApplicationDetail = Awaited<ReturnType<typeof applicationDetail>>;
export async function listApplications() {
  // Refresh approval validity on reads; historical submitted packages remain immutable.
  const approved = await prisma.application.findMany({
    where: { profileId: PROFILE_ID, status: 'APPROVED' },
    select: { id: true },
  });
  for (const { id } of approved)
    await transaction(async (db) => {
      const app = await getApplication(db, id);
      if (app.status === 'APPROVED') await reviewAndInvalidate(db, app);
    });
  const rows = await prisma.application.findMany({
    where: { profileId: PROFILE_ID },
    include: { jobPosting: true },
    orderBy: [{ priority: 'desc' }, { updatedAt: 'desc' }],
  });
  if (!rows.length) return [];
  const candidate = await candidateInput(prisma);
  return rows.map(({ jobPosting, ...application }) => {
    const match = matchJob(jobPosting, candidate);
    return {
      ...application,
      job: {
        id: jobPosting.id,
        title: jobPosting.title,
        company: jobPosting.company,
        location: jobPosting.location,
      },
      score: match.score,
      evidenceCoverage: match.evidenceCoverage,
    };
  });
}
export type ApplicationList = Awaited<ReturnType<typeof listApplications>>;

export async function beginPreparation(
  id: string,
  retryFrom?: PreparationStep
) {
  return transaction(async (db) => {
    const app = await getApplication(db, id);
    if (app.activeRunId || !isPreparationAllowed(app.status))
      return fail(
        409,
        'Application is already preparing or is not editable. Reopen approval first.'
      );
    if (
      !app.templateId ||
      !(await db.resumeTemplate.findFirst({
        where: { id: app.templateId, profileId: PROFILE_ID },
      }))
    )
      return fail(422, 'Select and save a master resume first.');
    if (retryFrom) {
      const failed = await db.applicationTask.findUnique({
        where: { applicationId_key: { applicationId: id, key: retryFrom } },
      });
      if (failed?.status !== 'FAILED')
        return fail(
          409,
          'Only a failed preparation step can be retried individually.'
        );
    }
    // Don't charge for AI until candidate explicitly queues, and an eligible job is confirmed by worker.
    const runId = randomUUID();
    await db.application.update({
      where: { id },
      data: { status: 'PREPARING', activeRunId: runId },
    });
    for (const key of PREPARATION_STEPS)
      await db.applicationTask.upsert({
        where: { applicationId_key: { applicationId: id, key } },
        create: { applicationId: id, key, runId },
        update: {
          runId,
          status: 'PENDING',
          message: null,
          startedAt: null,
          completedAt: null,
        },
      });
    await event(
      db,
      id,
      'PREPARATION_QUEUED',
      'CANDIDATE',
      retryFrom
        ? 'Retry queued from ' +
            retryFrom +
            '; earlier prerequisites will be checked without new AI calls.'
        : 'Preparation queued; current saved results will be reused.'
    );
    return runId;
  });
}
export async function failPreparation(
  id: string,
  runId: string,
  message: string
) {
  await transaction(async (db) => {
    const changed = await db.application.updateMany({
      where: { ...applicationWhere(id), activeRunId: runId },
      data: { activeRunId: null, status: 'DRAFT' },
    });
    if (!changed.count) return;
    await db.applicationTask.updateMany({
      where: {
        applicationId: id,
        runId,
        status: { in: ['PENDING', 'RUNNING'] },
      },
      data: { status: 'FAILED', message, completedAt: new Date() },
    });
    await event(db, id, 'PREPARATION_FAILED', 'SYSTEM', message);
  });
}

export async function changeApplication(
  id: string,
  action: Exclude<ApplicationAction, { action: 'prepare' | 'recover' }>
) {
  // Return a conflict AFTER committing invalidation, rather than rolling it back
  // when an outdated approval is exercised.
  return transaction(async (db) => {
    const raw = await getApplication(db, id);
    if (raw.activeRunId) return fail(409, 'Wait for preparation to finish.');
    const { app, review } = await reviewAndInvalidate(db, raw);
    if (action.action === 'update') {
      if (!isEditableApplication(app.status)) {
        if (action.templateId !== app.templateId)
          return fail(409, 'The master resume cannot be changed after filing.');
      }
      if (
        action.templateId &&
        !review.templateOptions.some((t) => t.id === action.templateId) &&
        action.templateId !== app.templateId
      )
        return fail(422, 'Master resume not found.');
      const changed = action.templateId !== app.templateId;
      await db.application.update({
        where: { id },
        data: {
          notes: action.notes,
          priority: action.priority,
          templateId: action.templateId,
          ...(changed ? { status: 'DRAFT', approvedVersion: null } : {}),
        },
      });
      await event(
        db,
        id,
        changed ? 'MASTER_CHANGED' : 'DETAILS_UPDATED',
        'CANDIDATE',
        changed
          ? 'Master resume changed; review is required.'
          : 'Notes or priority updated.'
      );
    } else if (action.action === 'reopen') {
      if (app.status !== 'APPROVED')
        return {
          conflict: 'Application is no longer approved. Refresh the workspace.',
        };
      await db.application.update({
        where: { id },
        data: { status: 'READY_FOR_REVIEW', approvedVersion: null },
      });
      await event(
        db,
        id,
        'REOPENED',
        'CANDIDATE',
        'Approval reopened for review.'
      );
    } else if (action.action === 'approve') {
      if (!isPreparationAllowed(app.status))
        return { conflict: 'Application is not ready for approval.' };
      if (
        !review.snapshot ||
        !review.inputHash ||
        review.blockers.length ||
        action.inputHash !== review.inputHash
      )
        return {
          conflict:
            'Package changed or has unresolved items. Refresh and review current materials.',
        };
      const last = await db.applicationPackage.findFirst({
        where: { applicationId: id },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const version = (last?.version ?? 0) + 1;
      await db.applicationPackage.create({
        data: {
          applicationId: id,
          version,
          inputHash: review.inputHash,
          snapshot: review.snapshot as Prisma.InputJsonValue,
        },
      });
      await db.application.update({
        where: { id },
        data: { status: 'APPROVED', approvedVersion: version },
      });
      await event(
        db,
        id,
        'APPROVED',
        'CANDIDATE',
        'Application package version ' + version + ' approved.'
      );
    } else {
      if (!manualTransitions(app.status).includes(action.status))
        return { conflict: 'This status transition is not allowed.' };
      await db.application.update({
        where: { id },
        data: {
          status: action.status,
          ...(action.status === 'SUBMITTED' ? { submittedAt: new Date() } : {}),
        },
      });
      await event(
        db,
        id,
        'STATUS_CHANGED',
        'CANDIDATE',
        'Marked ' + action.status.replaceAll('_', ' ').toLowerCase() + '.'
      );
    }
    return { conflict: null };
  });
}
export async function exportApplication(id: string, version?: number) {
  return transaction(async (db) => {
    const { app, review } = await reviewAndInvalidate(
      db,
      await getApplication(db, id)
    );
    const selected = version ?? app.approvedVersion;
    if (!selected)
      return {
        conflict: 'No approved package. Review and approve first.',
      } as const;
    const record = await db.applicationPackage.findUnique({
      where: {
        applicationId_version: { applicationId: id, version: selected },
      },
    });
    if (!record) return { conflict: 'Package version not found.' } as const;
    // Historical exports are explicitly identified; do not present as usable current materials.
    const current =
      app.status === 'APPROVED' &&
      app.approvedVersion === selected &&
      approvalIsCurrent(record.inputHash, review.inputHash, review.blockers);
    if (version === undefined && !current && app.submittedAt === null)
      return {
        conflict: 'Approval is outdated. Review and approve a new package.',
      } as const;
    return { record, current, historical: !current } as const;
  });
}
