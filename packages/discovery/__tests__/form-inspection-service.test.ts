import { beforeEach, describe, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({
  application: { findFirst: vi.fn() },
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
} from '../src/form-inspection-service';
import type { InspectionResult } from '../src/form-mapping';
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
  version: '1',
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
