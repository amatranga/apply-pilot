import { randomUUID } from 'node:crypto';
import { Prisma } from '@applypilot/database';
import {
  ApplicationError,
  event,
  getApplication,
  transaction,
} from './application-service';
import { isEditableApplication } from './application-workspace';
import {
  COVER_LETTER_PROMPT,
  COVER_LETTER_VERSION,
  ModelCoverLetterSchema,
  planCoverLetterReview,
  renderCoverLetter,
  validateCoverLetter,
  canRetryCoverLetter,
  isCoverLetterPending,
  type CoverLetterAction,
} from './cover-letter';
import {
  coverLetterState,
  loadCoverLetterContext,
} from './preparation/cover-letter';
import { extractJson } from './preparation/ai';

async function editableApp(db: Prisma.TransactionClient, id: string) {
  const app = await getApplication(db, id);
  if (!isEditableApplication(app.status) || app.activeRunId)
    throw new ApplicationError(
      409,
      'Application is not editable. Wait for preparation or reopen the workspace.'
    );
  return app;
}

type GenerationAction = Extract<
  CoverLetterAction,
  { action: 'generate' | 'retry' }
>;

async function invalidateApproval(
  db: Prisma.TransactionClient,
  app: Awaited<ReturnType<typeof getApplication>>
) {
  if (app.status !== 'APPROVED') return;
  await db.application.update({
    where: { id: app.id },
    data: { status: 'READY_FOR_REVIEW', approvedVersion: null },
  });
  await event(
    db,
    app.id,
    'APPROVAL_INVALIDATED',
    'SYSTEM',
    'Cover letter changed. Review and approve a new package.'
  );
}

/** Persist a unique run before queueing. The web request never invokes AI. */
export async function beginCoverLetterGeneration(
  id: string,
  action: GenerationAction
) {
  return transaction(async (db) => {
    const app = await editableApp(db, id);
    const existing = await db.applicationCoverLetter.findUnique({
      where: { applicationId: id },
    });
    if (action.action === 'generate' && existing)
      throw new ApplicationError(
        409,
        'A cover letter already exists. Review or retry the saved letter.'
      );
    if (
      action.action === 'retry' &&
      (!existing ||
        existing.id !== action.draftId ||
        existing.revision !== action.revision ||
        !canRetryCoverLetter(existing))
    )
      throw new ApplicationError(
        409,
        'Only an unchanged, empty AI draft may be retried. Refresh first.'
      );
    const context = await loadCoverLetterContext(app, db);
    if (!context.ok) throw new ApplicationError(422, context.error);
    const runId = randomUUID();
    const data = {
      inputHash: context.inputHash,
      generatorVersion: COVER_LETTER_VERSION,
      model: context.model,
      snapshot: context.snapshot,
      text: '',
      generationStatus: 'QUEUED' as const,
      generationRunId: runId,
      generationError: null,
      approvedAt: null,
    };
    if (existing) {
      const changed = await db.applicationCoverLetter.updateMany({
        where: { id: existing.id, revision: existing.revision },
        data: {
          ...data,
          revision: { increment: 1 },
          proposal: Prisma.DbNull,
          usage: Prisma.DbNull,
          durationMs: null,
        },
      });
      if (changed.count !== 1)
        throw new ApplicationError(409, 'Cover letter changed. Refresh first.');
    } else
      await db.applicationCoverLetter.create({
        data: { applicationId: id, ...data },
      });
    await invalidateApproval(db, app);
    await event(
      db,
      id,
      'COVER_LETTER_QUEUED',
      'CANDIDATE',
      'Cover letter generation queued.'
    );
    return runId;
  });
}

export async function activeCoverLetterRun(
  id: string,
  draftId: string,
  revision: number
) {
  return transaction(async (db) => {
    await getApplication(db, id);
    const draft = await db.applicationCoverLetter.findUnique({
      where: { applicationId: id },
    });
    if (
      !draft ||
      draft.id !== draftId ||
      draft.revision !== revision ||
      !draft.generationRunId ||
      !isCoverLetterPending(draft.generationStatus)
    )
      throw new ApplicationError(
        409,
        'Cover letter generation is no longer pending. Refresh first.'
      );
    return draft.generationRunId;
  });
}

const runWhere = (applicationId: string, generationRunId: string) => ({
  applicationId,
  generationRunId,
});
export async function failCoverLetterGeneration(
  id: string,
  runId: string,
  message: string
) {
  await transaction(async (db) => {
    const changed = await db.applicationCoverLetter.updateMany({
      where: {
        ...runWhere(id, runId),
        generationStatus: { in: ['QUEUED', 'RUNNING'] },
      },
      data: {
        generationStatus: 'FAILED',
        generationError: message,
        revision: { increment: 1 },
      },
    });
    if (changed.count)
      await event(db, id, 'COVER_LETTER_FAILED', 'SYSTEM', message);
  });
}

/** Claim exactly one queued delivery. Only the current run can save a result.
 * An interrupted or deleted run cannot overwrite a later retry or resurrect a draft. */
export async function processCoverLetterGeneration(id: string, runId: string) {
  try {
    const started = await transaction(async (db) => {
      const claimed = await db.applicationCoverLetter.updateMany({
        where: { ...runWhere(id, runId), generationStatus: 'QUEUED' },
        data: { generationStatus: 'RUNNING' },
      });
      if (!claimed.count) return null;
      const app = await editableApp(db, id);
      const saved = await db.applicationCoverLetter.findUnique({
        where: { applicationId: id },
      });
      const ctx = await loadCoverLetterContext(app, db);
      if (!saved || !ctx.ok || ctx.inputHash !== saved.inputHash)
        throw new ApplicationError(
          409,
          'Job, resume or career evidence changed. Refresh and retry.'
        );
      return ctx;
    });
    if (!started) return;
    if (!process.env.OPENAI_API_KEY)
      throw new ApplicationError(
        503,
        'Configure OPENAI_API_KEY for the worker.'
      );
    const result = await extractJson(
      COVER_LETTER_PROMPT,
      started.prompt,
      ModelCoverLetterSchema,
      started.model
    );
    const proposal = validateCoverLetter(started.snapshot, result.data);
    const text = renderCoverLetter(
      proposal.segments.map((s) => s.text),
      started.snapshot.candidateName
    );
    await transaction(async (db) => {
      const saved = await db.applicationCoverLetter.findUnique({
        where: { applicationId: id },
      });
      if (
        !saved ||
        saved.generationRunId !== runId ||
        saved.generationStatus !== 'RUNNING'
      )
        return;
      const app = await editableApp(db, id);
      const ctx = await loadCoverLetterContext(app, db);
      if (!ctx.ok || ctx.inputHash !== started.inputHash)
        throw new ApplicationError(
          409,
          'Job, resume or career evidence changed during generation. Refresh and retry.'
        );
      const error = text
        ? null
        : 'No generated paragraphs passed evidence validation. Retry generation or write manually.';
      const changed = await db.applicationCoverLetter.updateMany({
        where: {
          ...runWhere(id, runId),
          revision: saved.revision,
          generationStatus: 'RUNNING',
        },
        data: {
          text,
          proposal,
          usage: result.usage ?? undefined,
          durationMs: result.durationMs,
          generationStatus: text ? 'COMPLETED' : 'FAILED',
          generationError: error,
          revision: { increment: 1 },
        },
      });
      if (changed.count)
        await event(
          db,
          id,
          text ? 'COVER_LETTER_CREATED' : 'COVER_LETTER_FAILED',
          'WORKER',
          error ??
            (proposal.warnings.length
              ? 'Cover letter draft prepared with omitted paragraphs. Human review required.'
              : 'AI cover letter draft prepared. Human review required.')
        );
    });
  } catch (cause) {
    const message =
      cause instanceof ApplicationError
        ? cause.message
        : 'Cover letter generation failed. Retry or write manually.';
    console.error(
      'Cover letter generation failed',
      cause instanceof Error ? cause.name : 'Unknown error'
    );
    await failCoverLetterGeneration(id, runId, message);
  }
}

export async function changeCoverLetter(
  id: string,
  action: Exclude<
    CoverLetterAction,
    { action: 'generate' | 'retry' | 'recover' }
  >
) {
  if (action.action === 'manual') {
    await transaction(async (db) => {
      const app = await editableApp(db, id);
      if (
        await db.applicationCoverLetter.findUnique({
          where: { applicationId: id },
        })
      )
        throw new ApplicationError(
          409,
          'A cover letter already exists. Review it or discard it before starting another.'
        );
      const context = await loadCoverLetterContext(app, db);
      if (!context.ok) throw new ApplicationError(422, context.error);
      await db.applicationCoverLetter.create({
        data: {
          applicationId: id,
          inputHash: context.inputHash,
          generatorVersion: COVER_LETTER_VERSION,
          model: null,
          snapshot: context.snapshot,
          text: '',
        },
      });
      await invalidateApproval(db, app);
      await event(
        db,
        id,
        'COVER_LETTER_CREATED',
        'CANDIDATE',
        'Manual cover letter draft created.'
      );
    });
    return;
  }
  await transaction(async (db) => {
    const app = await editableApp(db, id);
    const state = await coverLetterState(db, app);
    const draft = state.draft;
    if (!draft) throw new ApplicationError(404, 'Cover letter not found.');
    if (isCoverLetterPending(draft.generationStatus))
      throw new ApplicationError(
        409,
        'Wait for cover letter generation to finish or recover an interrupted run.'
      );
    const plan = planCoverLetterReview(
      draft,
      state.current ? draft.inputHash : null,
      action
    );
    if (!plan.ok) throw new ApplicationError(plan.status, plan.error);
    if (plan.discard) {
      await db.applicationCoverLetter.delete({ where: { id: draft.id } });
      await event(
        db,
        id,
        'COVER_LETTER_DISCARDED',
        'CANDIDATE',
        'Cover letter removed from current materials.'
      );
    } else {
      const changed = await db.applicationCoverLetter.updateMany({
        where: { id: draft.id, revision: draft.revision },
        data: {
          text: plan.text,
          revision: { increment: 1 },
          approvedAt: plan.approve ? new Date() : null,
          ...(draft.generationStatus === 'FAILED'
            ? {
                generationStatus: null,
                generationError: null,
                generationRunId: null,
              }
            : {}),
        },
      });
      if (changed.count !== 1)
        throw new ApplicationError(409, 'Cover letter changed. Refresh first.');
      await event(
        db,
        id,
        'COVER_LETTER_' + action.action.toUpperCase(),
        'CANDIDATE',
        action.action === 'approve'
          ? 'Cover letter approved.'
          : action.action === 'reopen'
            ? 'Cover letter reopened for review.'
            : 'Cover letter draft saved.'
      );
    }
    await invalidateApproval(db, app);
  });
}
