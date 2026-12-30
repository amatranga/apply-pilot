import { beforeEach, describe, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({
  application: { findFirst: vi.fn() },
  applicationQuestion: { findMany: vi.fn(), createMany: vi.fn() },
  applicationFormInspection: {
    findUnique: vi.fn(),
    upsert: vi.fn(),
    updateMany: vi.fn(),
  },
  $transaction: vi.fn(),
}));
vi.mock('@applypilot/database', async (original) => ({
  ...(await original<typeof import('@applypilot/database')>()),
  prisma: db,
}));
import {
  beginFormInspection,
  processFormInspection,
  saveFormOverrides,
  inspectionStale,
  importFormQuestions,
  linkFormQuestions,
} from '../src/form-inspection-service';
import {
  INSPECTOR_VERSION,
  type InspectionResult,
  type FormField,
} from '../src/form-mapping';
const url = 'https://jobs.lever.co/example/id';
const app = {
  id: 'a',
  jobPostingId: 'j',
  profileId: 'primary',
  status: 'DRAFT',
  activeRunId: null,
  jobPosting: { canonicalApplyUrl: url },
};
const result: InspectionResult = {
  version: INSPECTOR_VERSION,
  provider: 'LEVER',
  finalUrl: url,
  fields: [],
  controls: [],
  warnings: [],
  partial: false,
};
const completed = {
  applicationId: 'a',
  runId: 'run',
  revision: 2,
  jobUrl: url,
  requestedUrl: url,
  inspectedAt: new Date(),
  status: 'COMPLETED',
  result,
  overrides: {},
};
beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation(async (fn) => fn(db));
  db.application.findFirst.mockResolvedValue(app);
  db.applicationFormInspection.findUnique.mockResolvedValue(null);
  db.applicationFormInspection.upsert.mockResolvedValue({});
  db.applicationFormInspection.updateMany.mockResolvedValue({ count: 1 });
});
describe('form inspection persistence', () => {
  it('queues only scoped editable applications and validates URL', async () => {
    const runId = await beginFormInspection('a', url);
    expect(db.application.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'a', profileId: 'primary' } })
    );
    expect(db.applicationFormInspection.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          status: 'QUEUED',
          requestedUrl: url,
          runId,
        }),
      })
    );
    await expect(
      beginFormInspection('a', 'http://localhost:3000')
    ).rejects.toMatchObject({ status: 422 });
    db.applicationFormInspection.findUnique.mockResolvedValue({
      status: 'RUNNING',
    });
    await expect(beginFormInspection('a', url)).rejects.toMatchObject({
      status: 409,
    });
  });
  it('does not browse deleted or duplicate work; late completion only updates its claimed run', async () => {
    db.applicationFormInspection.updateMany.mockResolvedValueOnce({ count: 0 });
    const inspect = vi.fn(async () => result);
    await processFormInspection('a', 'run', inspect);
    expect(inspect).not.toHaveBeenCalled();
    db.applicationFormInspection.findUnique.mockResolvedValue({
      ...completed,
      status: 'RUNNING',
    });
    await processFormInspection('a', 'run', inspect);
    expect(inspect).toHaveBeenCalledWith(url);
    expect(db.applicationFormInspection.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { applicationId: 'a', runId: 'run', status: 'RUNNING' },
        data: expect.objectContaining({ status: 'COMPLETED', result }),
      })
    );
    expect(db.applicationFormInspection.upsert).not.toHaveBeenCalled();
  });
  it('requires the current run/revision and rejects outdated application URL', async () => {
    db.applicationFormInspection.findUnique.mockResolvedValue(completed);
    await expect(saveFormOverrides('a', 'run', 1, {})).rejects.toMatchObject({
      status: 409,
    });
    await expect(saveFormOverrides('a', 'run', 2, {})).resolves.toBeUndefined();
    expect(db.applicationFormInspection.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          applicationId: 'a',
          runId: 'run',
          revision: 2,
          status: 'COMPLETED',
        },
      })
    );
    expect(
      inspectionStale(completed as never, result, 'https://example.com/')
    ).toBe(true);
    expect(
      inspectionStale(
        completed as never,
        result,
        url,
        Date.now() + 25 * 60 * 60 * 1000
      )
    ).toBe(true);
  });
});

const questionField = (
  id: string,
  label: string,
  patch: Partial<FormField> = {}
): FormField => ({
  id: id.repeat(64),
  label,
  required: true,
  kind: 'TEXT',
  options: [],
  optionsTruncated: false,
  existing: false,
  selected: [],
  maxLength: 120,
  locator: {
    frame: url,
    ordinal: 0,
    name: '',
    elementId: '',
    autocomplete: '',
  },
  ...patch,
});
describe('import inspected questions', () => {
  const a = questionField('a', 'What are your compensation expectations? *');
  const b = questionField('b', 'Describe your React experience');
  const c = questionField('c', 'Gender identity');
  const d = questionField('d', 'Unknown question?', { manualOnly: true });
  const e = questionField('e', 'Primary Address');
  const f = questionField('f', 'Phone number');
  const inventory = { ...result, fields: [a, b, c, d, e, f] };
  beforeEach(() => {
    db.applicationFormInspection.findUnique.mockResolvedValue({
      ...completed,
      result: inventory,
    });
    db.applicationQuestion.findMany.mockResolvedValue([]);
    db.applicationQuestion.createMany.mockResolvedValue({ count: 1 });
  });
  it('links only safe application questions and normalizes markers', () => {
    expect(
      linkFormQuestions(inventory, [
        { id: 'salary', question: 'What are your compensation expectations?' },
      ])
    ).toEqual([
      {
        fieldId: a.id,
        questionId: 'salary',
        ambiguous: false,
        canUseAI: false,
      },
      { fieldId: b.id, questionId: null, ambiguous: false, canUseAI: true },
    ]);
  });
  it('imports selected questions as manual without AI, reuses previous records and limits', async () => {
    db.applicationQuestion.findMany.mockResolvedValue([
      { id: 'salary', question: 'What are your compensation expectations?' },
    ]);
    expect(
      await importFormQuestions('a', 'run', 2, [a.id, b.id, b.id])
    ).toEqual({ created: 1, reused: 1 });
    expect(db.applicationQuestion.createMany).toHaveBeenCalledWith({
      data: [
        {
          jobPostingId: 'j',
          profileId: 'primary',
          question: b.label,
          mode: 'MANUAL',
          maxCharacters: 120,
        },
      ],
    });
    db.applicationQuestion.findMany.mockResolvedValue([
      { id: 'salary', question: a.label },
      { id: 'career', question: b.label },
    ]);
    db.applicationQuestion.createMany.mockClear();
    expect(await importFormQuestions('a', 'run', 2, [a.id, b.id])).toEqual({
      created: 0,
      reused: 2,
    });
    expect(db.applicationQuestion.createMany).not.toHaveBeenCalled();
  });
  it.each([c, d, e, f])('rejects non-importable field $label', async (f) => {
    await expect(
      importFormQuestions('a', 'run', 2, [f.id])
    ).rejects.toMatchObject({ status: 422 });
    expect(db.applicationQuestion.createMany).not.toHaveBeenCalled();
  });
  it('rejects stale inspection, unsupported narrative mode and unobserved field IDs', async () => {
    await expect(
      importFormQuestions('a', 'run', 1, [a.id])
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      importFormQuestions('a', 'run', 2, [a.id], true)
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      importFormQuestions('a', 'run', 2, ['0'.repeat(64)])
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      importFormQuestions('a', 'run', 2, [b.id], true)
    ).resolves.toMatchObject({ created: 1 });
    expect(db.applicationQuestion.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ mode: 'NARRATIVE' })],
    });
  });
});
