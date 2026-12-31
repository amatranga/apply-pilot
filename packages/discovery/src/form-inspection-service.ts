import { randomUUID } from 'node:crypto';
import {
  prisma,
  Prisma,
  type ApplicationFormInspection,
} from '@applypilot/database';
import {
  ApplicationError,
  applicationWhere,
  getApplication,
  transaction,
} from './application-service';
import {
  isEditableApplication,
  packageFingerprint,
} from './application-workspace';
import { validateFetchUrl } from './imports/safe-fetch';
import {
  CandidateProfileInputSchema,
  WorkAuthorizationsSchema,
} from './candidate-profile';
import { isManualOnlyQuestion } from './application-question-policy';
import { suggestCompensation } from './compensation-suggestion';
import { loadTailoringContext } from './preparation/tailoring';
import { loadAnswerContext } from './preparation/application-answers';
import { ANSWER_VERSION, requiresManualAnswer } from './application-answers';
import { TAILORING_VERSION } from './resume-tailoring';
import { coverLetterState, approvedLetter } from './preparation/cover-letter';
import {
  INSPECTOR_VERSION,
  InspectionResultSchema,
  OverridesSchema,
  mapFields,
  isImportableQuestion,
  isCoverLetterField,
  normalizeLabel,
  questionLabel,
  validateOverrides,
  type InspectionResult,
  type Overrides,
  type MappingSources,
} from './form-mapping';

const maxAge = 24 * 60 * 60 * 1000;
const pending = (status: string) => status === 'QUEUED' || status === 'RUNNING';

export function inspectionStale(
  row: Pick<ApplicationFormInspection, 'jobUrl' | 'inspectedAt' | 'status'>,
  result: InspectionResult,
  jobUrl: string | null,
  now = Date.now()
) {
  return (
    row.status !== 'COMPLETED' ||
    row.jobUrl !== jobUrl ||
    result.version !== INSPECTOR_VERSION ||
    !row.inspectedAt ||
    now - row.inspectedAt.getTime() > maxAge
  );
}

async function getSources(
  db: Prisma.TransactionClient,
  app: Awaited<ReturnType<typeof getApplication>>
): Promise<MappingSources> {
  const profile = await db.candidateProfile.findUniqueOrThrow({
    where: { id: app.profileId },
    include: { experience: true, education: true },
  });
  const prefs = CandidateProfileInputSchema.shape.preferences.safeParse(
    profile.preferences
  );
  const currentWork = profile.experience.filter((r) => r.endDate == null);
  let resume: MappingSources['resume'] = null;
  if (app.templateId) {
    const context = await loadTailoringContext(
      app.jobPostingId,
      app.templateId,
      db
    );
    if (context.ok) {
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
        row?.approvedAt &&
        row.generatorVersion === TAILORING_VERSION &&
        row.resumeText.trim()
      )
        resume = {
          id: row.id,
          label: row.templateName + ' — approved tailored resume',
        };
    }
  }
  const answers: MappingSources['answers'] = [];
  const context = await loadAnswerContext(app.jobPostingId, db);
  if (context.ok) {
    const questions = await db.applicationQuestion.findMany({
      where: { jobPostingId: app.jobPostingId, profileId: app.profileId },
      include: { answers: { where: { approvedAt: { not: null } } } },
    });
    for (const q of questions) {
      if (isManualOnlyQuestion(q.question)) continue;
      const input = context.input(q);
      const approved = q.answers.find(
        (a) =>
          a.inputHash === input.inputHash &&
          a.generatorVersion === ANSWER_VERSION &&
          a.answerText.trim() &&
          a.answerText.length <= (q.maxCharacters ?? 10000)
      );
      if (approved)
        answers.push({
          question: q.question,
          text: approved.answerText,
          id: approved.id,
        });
    }
  }
  const letter = approvedLetter(await coverLetterState(db, app));
  return {
    profile: {
      ...profile,
      workAuthorizations:
        WorkAuthorizationsSchema.safeParse(profile.workAuthorizations).data ??
        [],
      minimumBaseSalary: prefs.success ? prefs.data.minimumBaseSalary : null,
    },
    compensation: suggestCompensation(
      app.jobPosting.metadata,
      prefs.success ? prefs.data.minimumBaseSalary : null
    ),
    currentWork: currentWork.length === 1 ? currentWork[0] : null,
    education: profile.education.length === 1 ? profile.education[0] : null,
    resume,
    coverLetter: letter
      ? { id: letter.id, text: letter.text, label: 'Approved cover letter' }
      : null,
    answers,
  };
}
export async function formWorkspace(id: string) {
  return transaction(async (db) => {
    const app = await getApplication(db, id);
    const row = await db.applicationFormInspection.findUnique({
      where: { applicationId: id },
    });
    const canEdit = isEditableApplication(app.status) && !app.activeRunId;
    if (!row)
      return {
        inspection: null,
        canEdit,
        jobUrl: app.jobPosting.canonicalApplyUrl,
        mappings: [],
        questionLinks: [] as QuestionLink[],
        overrides: {} as Overrides,
      };
    const result = InspectionResultSchema.safeParse(row.result);
    const overrides = OverridesSchema.safeParse(row.overrides);
    const valid = result.success ? redactManualFields(result.data) : null;
    const saved =
      overrides.success && valid
        ? Object.fromEntries(
            Object.entries(overrides.data).filter(([id, override]) => {
              const field = valid.fields.find((f) => f.id === id);
              return (
                field &&
                !(
                  override.mode === 'manual' &&
                  (field.manualOnly ||
                    isManualOnlyQuestion(field.label) ||
                    isCoverLetterField(field))
                )
              );
            })
          )
        : {};
    const stale =
      !valid || inspectionStale(row, valid, app.jobPosting.canonicalApplyUrl);
    const mappings = valid
      ? mapFields(valid.fields, await getSources(db, app), saved)
      : [];
    const questions = valid
      ? await db.applicationQuestion.findMany({
          where: { jobPostingId: app.jobPostingId, profileId: app.profileId },
          select: { id: true, question: true },
        })
      : [];
    return {
      questionLinks: valid ? linkFormQuestions(valid, questions) : [],
      canEdit,
      jobUrl: app.jobPosting.canonicalApplyUrl,
      inspection: {
        status: row.status,
        runId: row.runId,
        requestedUrl: row.requestedUrl,
        revision: row.revision,
        error: row.error,
        result: valid,
        stale,
        startedAt: row.startedAt?.toISOString() ?? null,
        inspectedAt: row.inspectedAt?.toISOString() ?? null,
        completedAt: row.completedAt?.toISOString() ?? null,
      },
      mappings,
      overrides: saved,
    };
  });
}
export type QuestionLink = {
  fieldId: string;
  questionId: string | null;
  ambiguous: boolean;
  canUseAI: boolean;
};
export function linkFormQuestions(
  result: InspectionResult,
  questions: { id: string; question: string }[]
): QuestionLink[] {
  return result.fields.filter(isImportableQuestion).map((field) => {
    const matches = questions.filter(
      (q) => normalizeLabel(q.question) === normalizeLabel(field.label)
    );
    return {
      fieldId: field.id,
      questionId: matches.length === 1 ? matches[0].id : null,
      ambiguous: matches.length > 1,
      canUseAI: !requiresManualAnswer(field.label),
    };
  });
}

/** Explicit import from the current server-side inspection. Serializable scope
 * prevents concurrent imports/deletion from duplicating or resurrecting questions. */
export async function importFormQuestions(
  id: string,
  runId: string,
  revision: number,
  fieldIds: string[],
  narrative = false
) {
  return transaction(async (db) => {
    const app = await getApplication(db, id);
    if (!isEditableApplication(app.status) || app.activeRunId)
      throw new ApplicationError(409, 'Application is not editable.');
    const row = await db.applicationFormInspection.findUnique({
      where: { applicationId: id },
    });
    const parsed = InspectionResultSchema.safeParse(row?.result);
    if (
      !row ||
      !parsed.success ||
      row.runId !== runId ||
      row.revision !== revision ||
      inspectionStale(row, parsed.data, app.jobPosting.canonicalApplyUrl)
    )
      throw new ApplicationError(
        409,
        'Inspection changed or is outdated. Refresh or inspect again.'
      );
    const fields = [...new Set(fieldIds)].map((id) =>
      parsed.data.fields.find((f) => f.id === id)
    );
    if (!fields.length || fields.some((f) => !f || !isImportableQuestion(f)))
      throw new ApplicationError(
        422,
        'Selected fields are not importable application questions.'
      );
    if (
      narrative &&
      (fields.length !== 1 ||
        fields.some((f) => requiresManualAnswer(f!.label)))
    )
      throw new ApplicationError(
        422,
        'Only an individually selected career question can use narrative mode.'
      );
    const where = { jobPostingId: app.jobPostingId, profileId: app.profileId };
    const existing = await db.applicationQuestion.findMany({
      where,
      select: { id: true, question: true },
    });
    const seen = new Set(existing.map((q) => normalizeLabel(q.question)));
    const additions = [];
    for (const field of fields) {
      const f = field!;
      const question = questionLabel(f.label);
      const key = normalizeLabel(question);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      additions.push({
        ...where,
        question,
        mode: narrative ? ('NARRATIVE' as const) : ('MANUAL' as const),
        maxCharacters:
          f.maxLength === null ? null : Math.min(f.maxLength, 10_000),
      });
    }
    if (existing.length + additions.length > 50)
      throw new ApplicationError(422, 'Maximum 50 questions per job.');
    if (additions.length)
      await db.applicationQuestion.createMany({ data: additions });
    return {
      created: additions.length,
      reused: fields.length - additions.length,
    };
  });
}

export type FormWorkspace = Awaited<ReturnType<typeof formWorkspace>>;

export async function beginFormInspection(id: string, raw: string) {
  let url: string;
  try {
    const validated = validateFetchUrl(raw);
    validated.hash = '';
    url = validated.href;
    if (url.length > 2000) throw new Error('too long');
  } catch {
    throw new ApplicationError(
      422,
      'Use a public HTTP(S) application URL without credentials or a nonstandard port.'
    );
  }
  return transaction(async (db) => {
    const app = await getApplication(db, id);
    if (!isEditableApplication(app.status) || app.activeRunId)
      throw new ApplicationError(
        409,
        'Application must be editable and preparation idle.'
      );
    const row = await db.applicationFormInspection.findUnique({
      where: { applicationId: id },
    });
    if (row && pending(row.status))
      throw new ApplicationError(
        409,
        'Inspection is already queued or running.'
      );
    const runId = randomUUID();
    await db.applicationFormInspection.upsert({
      where: { applicationId: id },
      create: {
        applicationId: id,
        runId,
        status: 'QUEUED',
        requestedUrl: url,
        jobUrl: app.jobPosting.canonicalApplyUrl,
      },
      update: {
        runId,
        status: 'QUEUED',
        requestedUrl: url,
        jobUrl: app.jobPosting.canonicalApplyUrl,
        error: null,
        startedAt: null,
        completedAt: null,
        revision: { increment: 1 },
      },
    });
    return runId;
  });
}
export async function activeFormRun(id: string) {
  await getApplication(prisma, id);
  const row = await prisma.applicationFormInspection.findUnique({
    where: { applicationId: id },
  });
  if (!row || !pending(row.status))
    throw new ApplicationError(409, 'No pending inspection to recover.');
  return row.runId;
}
export async function failFormInspection(
  id: string,
  runId: string,
  message: string,
  queuedOnly = false
) {
  await prisma.applicationFormInspection.updateMany({
    where: {
      applicationId: id,
      runId,
      status: queuedOnly ? 'QUEUED' : { in: ['QUEUED', 'RUNNING'] },
    },
    data: {
      status: 'FAILED',
      error: message.slice(0, 500),
      completedAt: new Date(),
      revision: { increment: 1 },
    },
  });
}
export async function saveFormOverrides(
  id: string,
  runId: string,
  revision: number,
  overrides: Overrides
) {
  return transaction(async (db) => {
    const app = await getApplication(db, id);
    if (!isEditableApplication(app.status) || app.activeRunId)
      throw new ApplicationError(409, 'Application is not editable.');
    const row = await db.applicationFormInspection.findUnique({
      where: { applicationId: id },
    });
    const parsed = InspectionResultSchema.safeParse(row?.result);
    if (
      !row ||
      !parsed.success ||
      row.runId !== runId ||
      row.revision !== revision ||
      inspectionStale(row, parsed.data, app.jobPosting.canonicalApplyUrl)
    )
      throw new ApplicationError(
        409,
        'Inspection or mappings changed or are outdated. Refresh or inspect again.'
      );
    const error = validateOverrides(parsed.data.fields, overrides);
    if (error) throw new ApplicationError(422, error);
    const saved = await db.applicationFormInspection.updateMany({
      where: { applicationId: id, runId, revision, status: 'COMPLETED' },
      data: {
        overrides: overrides as Prisma.InputJsonValue,
        revision: { increment: 1 },
      },
    });
    if (!saved.count)
      throw new ApplicationError(409, 'Mapping changed; refresh and retry.');
  });
}

/** Claim exactly one run. Browser is injected by the worker; web never launches it.
 * A late completion after deletion/recovery cannot create or update a replacement. */
export async function processFormInspection(
  id: string,
  runId: string,
  inspect: (url: string) => Promise<InspectionResult>
) {
  const claimed = await prisma.applicationFormInspection.updateMany({
    where: {
      applicationId: id,
      runId,
      status: 'QUEUED',
      application: applicationWhere(id),
    },
    data: { status: 'RUNNING', startedAt: new Date() },
  });
  if (!claimed.count) return;
  try {
    const row = await prisma.applicationFormInspection.findUnique({
      where: { applicationId: id },
    });
    if (!row || row.runId !== runId || row.status !== 'RUNNING') return;
    const result = redactManualFields(
      InspectionResultSchema.parse(await inspect(row.requestedUrl))
    );
    // Only identical field inventories on the same final page keep overrides.
    const before = InspectionResultSchema.safeParse(row.result);
    const same =
      before.success &&
      packageFingerprint({
        url: before.data.finalUrl,
        fields: before.data.fields,
        version: before.data.version,
      }) ===
        packageFingerprint({
          url: result.finalUrl,
          fields: result.fields,
          version: result.version,
        });
    await prisma.applicationFormInspection.updateMany({
      where: { applicationId: id, runId, status: 'RUNNING' },
      data: {
        status: 'COMPLETED',
        result: result as Prisma.InputJsonValue,
        ...(!same ? { overrides: {} } : {}),
        inspectedAt: new Date(),
        completedAt: new Date(),
        error: null,
        revision: { increment: 1 },
      },
    });
  } catch (error) {
    // Only controlled, redacted inspector messages may be shown; raw browser errors
    // may contain URLs and user data. No page contents or contact details are logged.
    await failFormInspection(
      id,
      runId,
      error instanceof Error && error.name === 'InspectionFailure'
        ? error.message
        : 'Inspection failed. Check that Chromium is installed and the page is available, then retry.'
    );
  }
}

/** Public field inventory only; never expose or persist selected demographic values. */
export function redactManualFields(result: InspectionResult): InspectionResult {
  return {
    ...result,
    fields: result.fields.map((field) =>
      field.manualOnly || isManualOnlyQuestion(field.label)
        ? {
            ...field,
            manualOnly: true,
            options: [],
            selected: [],
            existing: false,
          }
        : field
    ),
  };
}
