import {
  prisma,
  type Prisma,
  type Application,
  type JobPosting,
} from '@applypilot/database';
import {
  COVER_LETTER_VERSION,
  MAX_LETTER_INPUT_CHARS,
  MAX_LETTER_CHARS,
  coverLetterInputHash,
  isCoverLetterPending,
  type CoverLetterSnapshot,
} from '../cover-letter';
import { packageFingerprint } from '../application-workspace';
import {
  ResumeSnapshotSchema,
  TailoringPlanSchema,
  TAILORING_VERSION,
} from '../resume-tailoring';
import { renderTailoredResume } from '../resume-render';
import { aiModel } from './ai';
import { loadTailoringContext } from './tailoring';

type App = Application & { jobPosting: JobPosting };
type DB = Prisma.TransactionClient;
const failure = (error: string) => ({ ok: false as const, error });

export async function loadCoverLetterContext(app: App, db: DB = prisma) {
  if (!app.templateId) return failure('Select and save a master resume first.');
  if (!app.jobPosting.description?.trim())
    return failure('Job description is missing.');
  const context = await loadTailoringContext(
    app.jobPostingId,
    app.templateId,
    db
  );
  if (!context.ok) return failure(context.error);
  const row = await db.tailoredResume.findUnique({
    where: {
      jobPostingId_profileId_templateId_inputHash: {
        jobPostingId: app.jobPostingId,
        profileId: app.profileId,
        templateId: app.templateId,
        inputHash: context.inputHash,
      },
    },
  });
  if (
    !row?.approvedAt ||
    row.generatorVersion !== TAILORING_VERSION ||
    !row.resumeText.trim()
  )
    return failure(
      'Approve the current tailored resume before preparing a cover letter.'
    );
  const saved = ResumeSnapshotSchema.parse(row.snapshot);
  const plan = TailoringPlanSchema.parse(row.plan);
  // Strip the resume header and separate project URL fields before sending the
  // body. Free-text evidence may still contain information the user supplied.
  const body = renderTailoredResume(
    {
      ...saved,
      candidate: { ...saved.candidate, name: '', location: null },
      facts: saved.facts.map((f) => ({
        ...f,
        evidence: f.evidence.filter((e) => e.field !== 'URL'),
      })),
    },
    plan,
    row.acceptedRewriteIds
  );
  const snapshot: CoverLetterSnapshot = {
    job: {
      id: app.jobPostingId,
      title: app.jobPosting.title,
      company: app.jobPosting.company,
      description: app.jobPosting.description,
    },
    resume: {
      id: row.id,
      inputHash: row.inputHash,
      approvedAt: row.approvedAt.toISOString(),
      textHash: packageFingerprint({
        text: row.resumeText,
        updated: row.updatedAt,
      }),
      body,
    },
    candidateName: saved.candidate.name,
    facts: saved.facts.map(({ id, label, source, text }) => ({
      id,
      label,
      source,
      text,
    })),
  };
  const model = aiModel();
  const prompt = JSON.stringify({
    job: snapshot.job,
    resumeBody: snapshot.resume.body,
    facts: snapshot.facts,
  });
  if (prompt.length > MAX_LETTER_INPUT_CHARS)
    return failure(
      'Cover letter inputs are too large. Reduce the saved evidence before generating.'
    );
  return {
    ok: true as const,
    snapshot,
    model,
    prompt,
    inputHash: coverLetterInputHash(snapshot, model),
  };
}

/** Stale or unapproved letters must not enter current packages or mappings. */
export async function coverLetterState(db: DB, app: App) {
  const draft = await db.applicationCoverLetter.findUnique({
    where: { applicationId: app.id },
  });
  if (!draft) return { draft: null, current: false, approved: false };
  const ctx = await loadCoverLetterContext(app, db);
  const current =
    ctx.ok &&
    ctx.inputHash === draft.inputHash &&
    draft.generatorVersion === COVER_LETTER_VERSION;
  return {
    draft,
    current,
    approved:
      current &&
      !isCoverLetterPending(draft.generationStatus) &&
      !!draft.approvedAt &&
      !!draft.text.trim() &&
      draft.text.length <= MAX_LETTER_CHARS,
  };
}

export function approvedLetter(
  state: Awaited<ReturnType<typeof coverLetterState>>
) {
  if (!state.approved || !state.draft) return null;
  const d = state.draft;
  return {
    id: d.id,
    inputHash: d.inputHash,
    revision: d.revision,
    model: d.model,
    text: d.text,
    approvedAt: d.approvedAt!.toISOString(),
    proposal: d.proposal,
    evidence: d.snapshot,
  };
}
