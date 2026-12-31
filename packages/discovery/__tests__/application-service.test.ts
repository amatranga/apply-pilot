import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
const db = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock('@applypilot/database', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@applypilot/database')>()),
  prisma: db,
}));
vi.mock('../src/preparation/generate-requirements', () => ({
  prepareRequirements: vi.fn(),
}));
vi.mock('../src/preparation/generate-resume', () => ({
  prepareResume: vi.fn(),
}));
vi.mock('../src/preparation/generate-answer', () => ({
  prepareAnswer: vi.fn(),
}));

import {
  createApplication,
  applicationDetail,
  listApplications,
  changeApplication,
  beginPreparation,
  exportApplication,
  failPreparation,
} from '../src/application-service';
import { processApplication } from '../src/application-worker';
import { loadTailoringContext } from '../src/preparation/tailoring';
import { loadAnswerContext } from '../src/preparation/application-answers';
import { aiModel } from '../src/preparation/ai';
import { prepareRequirements } from '../src/preparation/generate-requirements';
import { prepareResume } from '../src/preparation/generate-resume';
import { prepareAnswer } from '../src/preparation/generate-answer';
import { TAILORING_VERSION } from '../src/resume-tailoring';
import { ANSWER_VERSION } from '../src/application-answers';
import {
  changeCoverLetter,
  beginCoverLetterGeneration,
  processCoverLetterGeneration,
  failCoverLetterGeneration,
  activeCoverLetterRun,
} from '../src/cover-letter-service';
import { loadCoverLetterContext } from '../src/preparation/cover-letter';
import type { ApplicationCoverLetter } from '@applypilot/database';

const now = new Date('2026-12-23T18:00:00Z');
const description = 'Experience with React required.';
const master = {
  id: 'master',
  profileId: 'primary',
  name: 'Frontend',
  targetRole: 'Engineer',
  summary: 'Builds applications.',
  content: 'React developer',
};
const job = {
  id: 'job',
  title: 'Engineer',
  company: 'Example Labs',
  description,
  location: 'Chicago',
  workplaceType: 'REMOTE',
  employmentType: 'FULL_TIME',
  salaryMinUsd: 150000,
  salaryMaxUsd: 180000,
  postedAt: now,
  metadata: null,
  canonicalApplyUrl: 'https://example.test/jobs/1',
};
const requirements = {
  jobPostingId: 'job',
  inputHash: createHash('sha256').update(description).digest('hex'),
  extractorVersion: '1',
  model: aiModel(),
  requirements: {
    items: [
      {
        category: 'required_skill',
        requirement: 'React',
        evidence: 'Experience with React',
        evidenceVerified: true,
      },
    ],
  },
};
function candidate() {
  return {
    id: 'primary',
    name: 'Candidate',
    headline: 'Engineer',
    location: 'Chicago',
    yearsOfExperience: 8,
    skills: { primary: ['React'], secondary: [] },
    preferences: {
      targetTitles: ['Engineer'],
      workplaceTypes: ['REMOTE'],
      employmentTypes: ['FULL_TIME'],
      minimumBaseSalary: null,
      preferredIndustries: [],
      excludedCompanies: [],
    },
    experience: [
      {
        id: 'exp',
        employer: 'Old Co',
        title: 'Engineer',
        startDate: '2018-01',
        endDate: null,
        responsibilities: 'Built React applications.',
      },
    ],
    accomplishments: [],
    projects: [],
    education: [],
    certifications: [],
  };
}
let profile: ReturnType<typeof candidate>;
type ApplicationRow = {
  id: string;
  profileId: string;
  jobPostingId: string;
  templateId: string;
  status: string;
  priority: number;
  notes: string;
  activeRunId: string | null;
  approvedVersion: number | null;
  createdAt: Date;
  updatedAt: Date;
  submittedAt: Date | null;
};
type TailoredResumeRow = {
  id: string;
  templateId: string;
  templateName: string;
  inputHash: string;
  generatorVersion: string;
  approvedAt: Date | null;
  updatedAt: Date;
  resumeText: string;
  acceptedRewriteIds: string[];
  contactLine: string;
  snapshot: unknown;
  plan: unknown;
};
type ApplicationAnswerRow = {
  id: string;
  questionId: string;
  inputHash: string;
  revision: number;
  generatorVersion: string;
  approvedAt: Date | null;
  answerText: string;
  proposal: unknown;
  snapshot: unknown;
};
type ApplicationQuestionRow = {
  id: string;
  jobPostingId: string;
  profileId: string;
  question: string;
  mode: 'NARRATIVE' | 'MANUAL';
  maxCharacters: number | null;
};
type ApplicationTaskRow = {
  id: string;
  key: string;
  runId: string;
  status: string;
  attempts: number;
  [key: string]: unknown;
};
type ApplicationPackageRow = {
  id: string;
  version: number;
  approvedAt: Date;
  [key: string]: unknown;
};
type ApplicationEventRow = {
  id: string;
  type: string;
  createdAt: Date;
  [key: string]: unknown;
};
type TaskWhere = {
  runId: string;
  key?: string;
  status?: string | { in?: string[] };
};
type TaskData = Record<string, unknown> & { attempts?: { increment: number } };

let letter: ApplicationCoverLetter | null;
let app: ApplicationRow,
  draft: TailoredResumeRow,
  answer: ApplicationAnswerRow,
  questions: ApplicationQuestionRow[],
  tasks: ApplicationTaskRow[],
  packages: ApplicationPackageRow[],
  events: ApplicationEventRow[];
function rows<T>(array: T[]) {
  return structuredClone(array);
}
beforeEach(async () => {
  vi.clearAllMocks();
  profile = candidate();
  app = {
    id: 'app',
    profileId: 'primary',
    jobPostingId: 'job',
    templateId: 'master',
    status: 'READY_FOR_REVIEW',
    priority: 0,
    notes: '',
    activeRunId: null,
    approvedVersion: null,
    createdAt: now,
    updatedAt: now,
    submittedAt: null,
  };
  questions = [
    {
      id: 'q',
      jobPostingId: 'job',
      profileId: 'primary',
      question: 'Describe your React work.',
      mode: 'NARRATIVE',
      maxCharacters: null,
    },
  ];
  tasks = [];
  packages = [];
  events = [];
  letter = null;
  const taskWhere = (where: TaskWhere, t: ApplicationTaskRow) =>
    t.runId === where.runId &&
    (!where.key || where.key === t.key) &&
    (!where.status ||
      t.status === where.status ||
      where.status.in?.includes(t.status));
  const setTask = (t: ApplicationTaskRow, data: TaskData) =>
    Object.assign(t, {
      ...data,
      ...(data.attempts
        ? { attempts: t.attempts + data.attempts.increment }
        : {}),
    });
  Object.assign(db, {
    $transaction: vi.fn(async (fn: (tx: Record<string, unknown>) => unknown) =>
      fn(db)
    ),
    application: {
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) =>
        app && where.id === app.id ? { ...app, jobPosting: { ...job } } : null
      ),
      findUnique: vi.fn(async () => app),
      findMany: vi.fn(async ({ where }: { where: { status?: string } }) =>
        where.status ? [] : [{ ...app, jobPosting: { ...job } }]
      ),
      create: vi.fn(
        async ({ data }: { data: Record<string, unknown> }) =>
          (app = {
            id: 'app',
            status: 'DRAFT',
            ...(data as Partial<ApplicationRow>),
          } as ApplicationRow)
      ),
      update: vi.fn(async ({ data }: { data: Partial<ApplicationRow> }) => {
        Object.assign(app, data);
        return { ...app };
      }),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { activeRunId: string | null };
          data: Partial<ApplicationRow>;
        }) => {
          if (app.activeRunId !== where.activeRunId) return { count: 0 };
          Object.assign(app, data);
          return { count: 1 };
        }
      ),
    },
    applicationCoverLetter: {
      findUnique: vi.fn(async () => (letter ? structuredClone(letter) : null)),
      create: vi.fn(
        async ({ data }: { data: Partial<ApplicationCoverLetter> }) => {
          letter = {
            id: 'letter',
            revision: 0,
            approvedAt: null,
            createdAt: now,
            updatedAt: now,
            ...data,
          } as ApplicationCoverLetter;
          return letter;
        }
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        }) => {
          if (!letter) return { count: 0 };
          for (const [key, value] of Object.entries(where)) {
            const actual = letter[key as keyof ApplicationCoverLetter];
            if (value && typeof value === 'object' && 'in' in value) {
              if (!(value.in as unknown[]).includes(actual))
                return { count: 0 };
            } else if (actual !== value) return { count: 0 };
          }
          const revision = data.revision as { increment: number } | undefined;
          const values = { ...data };
          delete values.revision;
          letter = {
            ...letter,
            ...values,
            revision: letter.revision + (revision?.increment ?? 0),
          } as ApplicationCoverLetter;
          return { count: 1 };
        }
      ),
      delete: vi.fn(async () => {
        letter = null;
      }),
    },
    jobPosting: { findUnique: vi.fn(async () => ({ ...job, requirements })) },
    candidateProfile: { findUnique: vi.fn(async () => profile) },
    resumeTemplate: {
      findMany: vi.fn(async () => [master]),
      findFirst: vi.fn(async () => master),
    },
    jobRequirements: { findUnique: vi.fn(async () => requirements) },
    tailoredResume: {
      findUnique: vi.fn(
        async ({
          where,
        }: {
          where: {
            jobPostingId_profileId_templateId_inputHash: { inputHash: string };
          };
        }) =>
          draft?.inputHash ===
          where.jobPostingId_profileId_templateId_inputHash.inputHash
            ? draft
            : null
      ),
    },
    applicationQuestion: { findMany: vi.fn(async () => questions) },
    applicationAnswer: {
      findUnique: vi.fn(
        async ({
          where,
        }: {
          where: {
            questionId_inputHash: { inputHash: string; questionId: string };
          };
        }) =>
          answer?.inputHash === where.questionId_inputHash.inputHash &&
          answer.questionId === where.questionId_inputHash.questionId
            ? answer
            : null
      ),
    },
    applicationTask: {
      findMany: vi.fn(async () => rows(tasks)),
      findUnique: vi.fn(
        async ({ where }: { where: { applicationId_key: { key: string } } }) =>
          tasks.find((t) => t.key === where.applicationId_key.key)
      ),
      upsert: vi.fn(
        async ({
          where,
          create,
          update,
        }: {
          where: { applicationId_key: { key: string } };
          create: Record<string, unknown> & { key: string };
          update: TaskData;
        }) => {
          const t = tasks.find((t) => t.key === where.applicationId_key.key);
          if (t) Object.assign(t, update);
          else
            tasks.push({
              ...create,
              id: create.key,
              status: 'PENDING',
              attempts: 0,
            } as ApplicationTaskRow);
        }
      ),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { applicationId_key: { key: string } };
          data: TaskData;
        }) =>
          setTask(
            tasks.find((t) => t.key === where.applicationId_key.key),
            data
          )
      ),
      updateMany: vi.fn(
        async ({ where, data }: { where: TaskWhere; data: TaskData }) => {
          let count = 0;
          for (const t of tasks)
            if (taskWhere(where, t)) {
              setTask(t, data);
              count++;
            }
          return { count };
        }
      ),
    },
    applicationPackage: {
      findMany: vi.fn(async () => rows(packages)),
      findUnique: vi.fn(
        async ({
          where,
        }: {
          where: { applicationId_version: { version: number } };
        }) =>
          packages.find(
            (p) => p.version === where.applicationId_version.version
          ) ?? null
      ),
      findFirst: vi.fn(async () => packages.at(-1) ?? null),
      create: vi.fn(
        async ({
          data,
        }: {
          data: Record<string, unknown> & { version: number };
        }) => {
          packages.push({
            ...structuredClone(data),
            id: 'p' + data.version,
            approvedAt: now,
          } as ApplicationPackageRow);
          return packages.at(-1);
        }
      ),
    },
    applicationEvent: {
      findMany: vi.fn(async () => rows(events)),
      create: vi.fn(
        async ({
          data,
        }: {
          data: Record<string, unknown> & { type: string };
        }) => {
          events.push({
            ...data,
            id: String(events.length),
            createdAt: now,
          } as ApplicationEventRow);
          return events.at(-1);
        }
      ),
    },
  });
  const ctx = await loadTailoringContext('job', 'master');
  if (!ctx.ok) throw Error(ctx.error);
  draft = {
    id: 'resume',
    templateId: 'master',
    templateName: master.name,
    inputHash: ctx.inputHash,
    generatorVersion: TAILORING_VERSION,
    approvedAt: now,
    updatedAt: now,
    resumeText: 'Approved resume',
    acceptedRewriteIds: [],
    contactLine: '',
    snapshot: ctx.snapshot,
    plan: { selections: [], warnings: [] },
  };
  const answers = await loadAnswerContext('job');
  if (!answers.ok) throw Error(answers.error);
  const a = answers.input(questions[0]);
  answer = {
    id: 'answer',
    questionId: 'q',
    inputHash: a.inputHash,
    revision: 1,
    generatorVersion: ANSWER_VERSION,
    approvedAt: now,
    answerText: 'Built React applications.',
    proposal: null,
    snapshot: a.snapshot,
  };
  vi.mocked(prepareRequirements).mockResolvedValue({
    status: 200,
    body: { status: 'current', record: requirements, cached: true },
  } as Awaited<ReturnType<typeof prepareRequirements>>);
  vi.mocked(prepareResume).mockResolvedValue({
    status: 200,
    body: { draft, cached: true },
  } as Awaited<ReturnType<typeof prepareResume>>);
  vi.mocked(prepareAnswer).mockResolvedValue({
    status: 200,
    body: { draft: answer, cached: true },
  } as Awaited<ReturnType<typeof prepareAnswer>>);
});

describe('application persistence and approval (mocked Prisma)', () => {
  it('reopens an existing application rather than creating a duplicate', async () => {
    expect(await createApplication('job')).toMatchObject({
      created: false,
      application: { id: 'app' },
    });
    expect(
      (db as { application: { create: ReturnType<typeof vi.fn> } }).application
        .create
    ).not.toHaveBeenCalled();
  });
  it('creates a persistent application and records the first event', async () => {
    app = null;
    expect(await createApplication('job')).toMatchObject({
      created: true,
      application: { jobPostingId: 'job', profileId: 'primary' },
    });
    expect(events[0].type).toBe('CREATED');
  });
  it('approves only the exact snapshot, creates versions, and preserves prior package contents', async () => {
    const review = await applicationDetail('app');
    expect(review.review.blockers).toEqual([]);
    expect(
      (
        await changeApplication('app', {
          action: 'approve',
          inputHash: '0'.repeat(64),
          acknowledge: true,
        })
      ).conflict
    ).toBeTruthy();
    expect(packages).toHaveLength(0);
    expect(
      (
        await changeApplication('app', {
          action: 'approve',
          inputHash: review.review.inputHash!,
          acknowledge: true,
        })
      ).conflict
    ).toBeNull();
    expect(app.status).toBe('APPROVED');
    expect(await exportApplication('app')).toMatchObject({
      current: true,
      record: { version: 1 },
    });
    answer.answerText = 'New reviewed text';
    answer.revision++;
    expect(
      (
        await changeApplication('app', {
          action: 'transition',
          status: 'SUBMITTED',
          acknowledge: true,
        })
      ).conflict
    ).toBeTruthy();
    expect(app.status).toBe('READY_FOR_REVIEW');
    expect(app.approvedVersion).toBeNull();
    expect(events.some((e) => e.type === 'APPROVAL_INVALIDATED')).toBe(true);
    expect(await exportApplication('app')).toHaveProperty('conflict');
    expect(await exportApplication('app', 1)).toMatchObject({
      historical: true,
      record: {
        snapshot: { answers: [{ text: 'Built React applications.' }] },
      },
    });
    const fresh = await applicationDetail('app');
    await changeApplication('app', {
      action: 'approve',
      inputHash: fresh.review.inputHash!,
      acknowledge: true,
    });
    expect(packages.map((p) => p.version)).toEqual([1, 2]);
    expect(
      (
        await changeApplication('app', {
          action: 'transition',
          status: 'SUBMITTED',
          acknowledge: true,
        })
      ).conflict
    ).toBeNull();
    expect(app.submittedAt).toBeInstanceOf(Date);
    answer.answerText = 'Changed later';
    expect(await applicationDetail('app')).toMatchObject({
      application: { status: 'SUBMITTED' },
    });
  });
  it('blocks a package when a new question lacks a current approval', async () => {
    questions.push({
      ...questions[0],
      id: 'new',
      question: 'Salary expectations?',
      mode: 'MANUAL',
    });
    const view = await applicationDetail('app');
    expect(view.review.inputHash).toBeNull();
    expect(view.review.blockers.join(' ')).toContain('Salary expectations?');
  });
  it('invalidates approval if relevant candidate data changes', async () => {
    const view = await applicationDetail('app');
    await changeApplication('app', {
      action: 'approve',
      inputHash: view.review.inputHash!,
      acknowledge: true,
    });
    profile.name = 'Updated Name';
    expect((await applicationDetail('app')).application.status).toBe(
      'READY_FOR_REVIEW'
    );
  });
  it('does not permit approval without an approved current resume', async () => {
    draft.approvedAt = null;
    const view = await applicationDetail('app');
    expect(view.review.inputHash).toBeNull();
    expect(view.review.blockers.join(' ')).toContain(
      'Approve the current tailored resume'
    );
  });
  it('claims a single active preparation run and recovers it without deleting work', async () => {
    const run = await beginPreparation('app');
    await expect(beginPreparation('app')).rejects.toThrow('already preparing');
    await failPreparation('app', 'wrong-run', 'Wrong run');
    expect(app.activeRunId).toBe(run);
    await failPreparation('app', run, 'Interrupted');
    expect(app.activeRunId).toBeNull();
    expect(app.status).toBe('DRAFT');
    expect(tasks.every((t) => t.status === 'FAILED')).toBe(true);
  });
});

describe('application worker (mocked persistence and AI services)', () => {
  it('prepares narrative and manual drafts without generating manual answers or approving the application', async () => {
    questions.push({
      ...questions[0],
      id: 'manual',
      question: 'Salary expectations?',
      mode: 'MANUAL',
    });
    const run = await beginPreparation('app');
    await processApplication('app', run);
    expect(app.status).toBe('READY_FOR_REVIEW');
    expect(app.approvedVersion).toBeNull();
    expect(prepareAnswer).toHaveBeenCalledWith('job', 'q', true);
    expect(prepareAnswer).toHaveBeenCalledWith('job', 'manual', false);
    expect(tasks.every((t) => t.status === 'COMPLETED')).toBe(true);
  });
  it('stops at failing prerequisites and retries the failed step plus downstream work', async () => {
    vi.mocked(prepareRequirements).mockResolvedValueOnce({
      status: 502,
      body: { error: 'Provider error' },
    } as Awaited<ReturnType<typeof prepareRequirements>>);
    const run = await beginPreparation('app');
    await expect(processApplication('app', run)).rejects.toThrow(
      'requirements'
    );
    expect(prepareResume).not.toHaveBeenCalled();
    expect(tasks.find((t) => t.key === 'eligibility').status).toBe('COMPLETED');
    expect(tasks.find((t) => t.key === 'requirements').status).toBe('FAILED');
    expect(tasks.find((t) => t.key === 'answers').status).toBe('SKIPPED');
    const retry = await beginPreparation('app', 'requirements');
    await processApplication('app', retry, 'requirements');
    expect(app.status).toBe('READY_FOR_REVIEW');
    expect(prepareResume).toHaveBeenCalledOnce();
  });
  it('does not make any paid generation call when eligibility excludes the job', async () => {
    profile.preferences.excludedCompanies = ['Example Labs'];
    const run = await beginPreparation('app');
    await expect(processApplication('app', run)).rejects.toThrow('eligibility');
    expect(prepareRequirements).not.toHaveBeenCalled();
    expect(prepareResume).not.toHaveBeenCalled();
    expect(prepareAnswer).not.toHaveBeenCalled();
  });
  it('refuses a stale queue delivery', async () => {
    const run = await beginPreparation('app');
    await processApplication('app', 'not-the-run');
    expect(app.activeRunId).toBe(run);
    expect(prepareRequirements).not.toHaveBeenCalled();
  });
  it('rechecks earlier cached prerequisites without calling AI on answer-stage retry', async () => {
    let run = await beginPreparation('app');
    vi.mocked(prepareAnswer).mockResolvedValueOnce({
      status: 502,
      body: { error: 'Provider error' },
    } as Awaited<ReturnType<typeof prepareAnswer>>);
    await expect(processApplication('app', run)).rejects.toThrow('answers');
    vi.mocked(prepareRequirements).mockClear();
    vi.mocked(prepareResume).mockClear();
    run = await beginPreparation('app', 'answers');
    await processApplication('app', run, 'answers');
    expect(prepareRequirements).toHaveBeenCalledWith('job', false);
    expect(prepareResume).not.toHaveBeenCalled();
    expect(app.status).toBe('READY_FOR_REVIEW');
  });
});

it('uses the same current score and evidence coverage in the application list and detail', async () => {
  const list = await listApplications();
  const detail = await applicationDetail('app');
  expect(list[0]).toMatchObject({
    score: detail.review.match.score,
    evidenceCoverage: detail.review.match.evidenceCoverage,
  });
  expect(detail.review.match.factors.map((factor) => factor.code)).toContain(
    'SKILL_ALIGNMENT'
  );
});

describe('cover letter lifecycle (mocked Prisma and provider)', () => {
  it('keeps optional applications unchanged, then creates, approves, packages, reopens and removes a manual letter', async () => {
    const prior = await applicationDetail('app');
    expect(prior.review.snapshot).not.toHaveProperty('coverLetter');
    await changeApplication('app', {
      action: 'approve',
      inputHash: prior.review.inputHash!,
      acknowledge: true,
    });
    await changeCoverLetter('app', { action: 'manual' });
    expect(app.status).toBe('READY_FOR_REVIEW');
    expect((await applicationDetail('app')).review.blockers).toContain(
      'Approve or remove the cover letter.'
    );
    await expect(
      changeCoverLetter('app', { action: 'manual' })
    ).rejects.toMatchObject({ status: 409 });
    await changeCoverLetter('app', {
      action: 'save',
      draftId: 'letter',
      revision: 0,
      text: 'Working draft',
    });
    await expect(
      changeCoverLetter('app', {
        action: 'approve',
        draftId: 'letter',
        revision: 0,
        text: 'Outdated',
        acknowledge: true,
      })
    ).rejects.toMatchObject({ status: 409 });
    await changeCoverLetter('app', {
      action: 'approve',
      draftId: 'letter',
      revision: 1,
      text: 'Approved final letter',
      acknowledge: true,
    });
    const detail = await applicationDetail('app');
    expect(detail.review.coverLetter.approved).toBe(true);
    expect(detail.review.snapshot?.coverLetter).toMatchObject({
      text: 'Approved final letter',
      revision: 2,
    });
    await changeApplication('app', {
      action: 'approve',
      inputHash: detail.review.inputHash!,
      acknowledge: true,
    });
    await changeCoverLetter('app', {
      action: 'reopen',
      draftId: 'letter',
      revision: 2,
    });
    expect(app.status).toBe('READY_FOR_REVIEW');
    expect((await applicationDetail('app')).review.coverLetter.approved).toBe(
      false
    );
    await changeCoverLetter('app', {
      action: 'discard',
      draftId: 'letter',
      revision: 3,
      acknowledge: true,
    });
    expect((await applicationDetail('app')).review.snapshot).not.toHaveProperty(
      'coverLetter'
    );
    expect(await exportApplication('app', 2)).toMatchObject({
      historical: true,
      record: { snapshot: { coverLetter: { text: 'Approved final letter' } } },
    });
    expect(await exportApplication('app', 1)).toMatchObject({
      historical: true,
    });
  });
  it('blocks stale letters and refuses preparation without a current approved resume', async () => {
    draft.approvedAt = null;
    await expect(
      changeCoverLetter('app', { action: 'manual' })
    ).rejects.toMatchObject({ status: 422 });
    draft.approvedAt = now;
    await changeCoverLetter('app', { action: 'manual' });
    await changeCoverLetter('app', {
      action: 'approve',
      draftId: 'letter',
      revision: 0,
      text: 'Approved',
      acknowledge: true,
    });
    draft.resumeText = 'Changed approved resume';
    const detail = await applicationDetail('app');
    expect(detail.review.coverLetter).toMatchObject({
      current: false,
      approved: false,
    });
    expect(detail.review.snapshot).toBeNull();
    await expect(
      changeCoverLetter('app', {
        action: 'reopen',
        draftId: 'letter',
        revision: 1,
      })
    ).rejects.toMatchObject({ status: 409 });
    await changeCoverLetter('app', {
      action: 'discard',
      draftId: 'letter',
      revision: 1,
      acknowledge: true,
    });
    expect(
      (await applicationDetail('app')).review.coverLetter.draft
    ).toBeNull();
    app.status = 'SUBMITTED';
    await expect(
      changeCoverLetter('app', { action: 'manual' })
    ).rejects.toMatchObject({ status: 409 });
  });
  it('generates only on explicit consent, omits header data and saves an unapproved, evidence-grounded draft', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'fake-test-key');
    const context = await loadCoverLetterContext(
      { ...app, jobPosting: job } as never,
      db as never
    );
    if (!context.ok) throw Error(context.error);
    const fact = context.snapshot.facts.find(
      (f) => f.text === 'Built React applications.'
    )!;
    expect(fact).toBeDefined();
    const provider = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify({
                    segments: [
                      {
                        text: 'I built React applications.',
                        citations: [{ factId: fact.id, quote: fact.text }],
                      },
                    ],
                    gaps: [],
                  }),
                },
              },
            ],
            usage: { total_tokens: 100 },
          })
        )
    );
    vi.stubGlobal('fetch', provider);
    try {
      const run = await beginCoverLetterGeneration('app', {
        action: 'generate',
        acknowledge: true,
      });
      expect(provider).not.toHaveBeenCalled();
      expect(
        (await applicationDetail('app')).review.coverLetter.draft
          ?.generationStatus
      ).toBe('QUEUED');
      await expect(
        changeCoverLetter('app', {
          action: 'save',
          draftId: 'letter',
          revision: 0,
          text: 'Should not overwrite',
        })
      ).rejects.toMatchObject({ status: 409 });
      await processCoverLetterGeneration('app', run);
      await processCoverLetterGeneration('app', run); // duplicate delivery is a no-op
      const view = await applicationDetail('app');
      expect(view.review.coverLetter).toMatchObject({
        current: true,
        approved: false,
        draft: {
          text: 'Dear Hiring Team,\n\nI built React applications.\n\nSincerely,\nCandidate',
          approvedAt: null,
          generationStatus: 'COMPLETED',
        },
      });
      expect(provider).toHaveBeenCalledOnce();
      const payload = JSON.parse(
        (provider.mock.calls[0] as unknown as [string, { body: string }])[1]
          .body
      );
      const source = JSON.parse(payload.messages[1].content);
      expect(source.job.description).toBe(description);
      expect(source.resumeBody).not.toContain('Candidate');
      expect(source).not.toHaveProperty('candidateName');
      await expect(
        beginCoverLetterGeneration('app', {
          action: 'generate',
          acknowledge: true,
        })
      ).rejects.toMatchObject({ status: 409 });
      expect(provider).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});

it('records provider failure and changed inputs without saving generated text; a retry gets a new run', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake-test-key');
  const provider = vi
    .fn()
    .mockResolvedValueOnce(new Response('', { status: 503 }))
    .mockImplementationOnce(async () => {
      draft.resumeText = 'Edited while generating';
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content: JSON.stringify({
                  segments: [],
                  gaps: ['Missing evidence'],
                }),
              },
            },
          ],
        })
      );
    });
  vi.stubGlobal('fetch', provider);
  try {
    const run = await beginCoverLetterGeneration('app', {
      action: 'generate',
      acknowledge: true,
    });
    await processCoverLetterGeneration('app', run);
    let state = (await applicationDetail('app')).review.coverLetter;
    expect(state.draft).toMatchObject({
      generationStatus: 'FAILED',
      text: '',
      approvedAt: null,
    });
    const second = await beginCoverLetterGeneration('app', {
      action: 'retry',
      draftId: state.draft!.id,
      revision: state.draft!.revision,
      acknowledge: true,
    });
    expect(second).not.toBe(run);
    await processCoverLetterGeneration('app', run);
    expect(provider).toHaveBeenCalledTimes(1);
    await processCoverLetterGeneration('app', second);
    state = (await applicationDetail('app')).review.coverLetter;
    expect(state.draft).toMatchObject({
      generationStatus: 'FAILED',
      text: '',
      approvedAt: null,
    });
    expect(state.draft?.generationError).toContain('changed during generation');
    expect(provider).toHaveBeenCalledTimes(2);
    expect(app.status).toBe('READY_FOR_REVIEW');
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it('retries the legacy blank draft returned by v0.13.2, retains verified paragraphs and clearly reports omissions', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake-test-key');
  await changeCoverLetter('app', { action: 'manual' });
  // Simulate the actual response: empty text, model and a rejected numeric claim, no run metadata.
  letter = {
    ...letter!,
    model: aiModel(),
    proposal: {
      segments: [],
      gaps: [],
      warnings: ['A numeric claim was not present in the cited evidence.'],
    },
    generationStatus: null,
  };
  const context = await loadCoverLetterContext(
    { ...app, jobPosting: job } as never,
    db as never
  );
  if (!context.ok) throw Error(context.error);
  const fact = context.snapshot.facts.find(
    (f) => f.text === 'Built React applications.'
  )!;
  const raw = {
    segments: [
      {
        text: 'I built React applications.',
        citations: [{ factId: fact.id, quote: fact.text }],
      },
      {
        text: 'I delivered 90 applications.',
        citations: [{ factId: fact.id, quote: fact.text }],
      },
      {
        text: 'My experience includes building React applications.',
        citations: [{ factId: fact.id, quote: fact.text }],
      },
    ],
    gaps: [],
  };
  const provider = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: { content: JSON.stringify(raw) },
            },
          ],
        })
      )
  );
  vi.stubGlobal('fetch', provider);
  try {
    const run = await beginCoverLetterGeneration('app', {
      action: 'retry',
      draftId: 'letter',
      revision: 0,
      acknowledge: true,
    });
    await processCoverLetterGeneration('app', run);
    const state = (await applicationDetail('app')).review.coverLetter;
    expect(state.draft?.generationStatus).toBe('COMPLETED');
    expect(state.draft?.text).toContain('I built React applications.');
    expect(state.draft?.text).toContain(
      'My experience includes building React applications.'
    );
    expect(state.draft?.text).not.toContain('90 applications');
    expect(state.draft?.proposal).toMatchObject({
      warnings: [expect.stringContaining('Paragraph 2 omitted')],
    });
    expect(state.approved).toBe(false);
    await expect(
      beginCoverLetterGeneration('app', {
        action: 'retry',
        draftId: 'letter',
        revision: state.draft!.revision,
        acknowledge: true,
      })
    ).rejects.toMatchObject({ status: 409 });
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it('marks a wholly rejected proposal failed, and recovers a lost run without calling the provider', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake-test-key');
  const provider = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content: JSON.stringify({
                  segments: [],
                  gaps: ['No suitable facts'],
                }),
              },
            },
          ],
        })
      )
  );
  vi.stubGlobal('fetch', provider);
  try {
    const run = await beginCoverLetterGeneration('app', {
      action: 'generate',
      acknowledge: true,
    });
    expect(await activeCoverLetterRun('app', 'letter', 0)).toBe(run);
    await failCoverLetterGeneration('app', run, 'Interrupted');
    await processCoverLetterGeneration('app', run);
    expect(provider).not.toHaveBeenCalled();
    const failed = (await applicationDetail('app')).review.coverLetter.draft!;
    const retry = await beginCoverLetterGeneration('app', {
      action: 'retry',
      draftId: failed.id,
      revision: failed.revision,
      acknowledge: true,
    });
    await processCoverLetterGeneration('app', retry);
    const state = (await applicationDetail('app')).review.coverLetter;
    expect(state.draft).toMatchObject({
      generationStatus: 'FAILED',
      text: '',
      generationError: expect.stringContaining('No generated paragraphs'),
    });
    expect(state.approved).toBe(false);
    await changeCoverLetter('app', {
      action: 'approve',
      draftId: state.draft!.id,
      revision: state.draft!.revision,
      text: 'My own reviewed cover letter.',
      acknowledge: true,
    });
    expect((await applicationDetail('app')).review.coverLetter.approved).toBe(
      true
    );
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it('does not recreate a deleted application cover letter after a slow generation result', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake-test-key');
  const provider = vi.fn(async () => {
    letter = null;
    return new Response(
      JSON.stringify({
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({
                segments: [],
                gaps: ['No suitable facts'],
              }),
            },
          },
        ],
      })
    );
  });
  vi.stubGlobal('fetch', provider);
  try {
    const run = await beginCoverLetterGeneration('app', {
      action: 'generate',
      acknowledge: true,
    });
    await processCoverLetterGeneration('app', run);
    expect(letter).toBeNull();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
