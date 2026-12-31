import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  const deleted = () => ({ deleteMany: vi.fn(async () => ({ count: 1 })) });
  return {
    application: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
      delete: vi.fn(),
    },
    applicationPackage: deleted(),
    applicationEvent: deleted(),
    applicationTask: deleted(),
    applicationCoverLetter: deleted(),
    applicationQuestion: deleted(),
    tailoredResume: deleted(),
    jobEvaluation: deleted(),
    jobRequirements: deleted(),
    $transaction: vi.fn(),
  };
});
vi.mock('@applypilot/database', async (original) => ({
  ...(await original<typeof import('@applypilot/database')>()),
  prisma: db,
}));

import { deleteApplication } from '../src/application-service';
import {
  preparationOwner,
  savePreparation,
  PreparationOwnerChanged,
} from '../src/preparation/preparation-owner';

const application = {
  id: 'app',
  jobPostingId: 'job',
  profileId: 'primary',
  status: 'ARCHIVED',
  activeRunId: null,
};
beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (fn) => fn(db));
  db.application.findFirst.mockResolvedValue(application);
  db.application.findUnique.mockResolvedValue({ id: 'app' });
  db.application.count.mockResolvedValue(0);
  db.application.delete.mockResolvedValue(application);
  db.jobRequirements.deleteMany.mockResolvedValue({ count: 1 });
});

describe('permanent application deletion', () => {
  it('deletes workspace children and every scoped preparation record in one serializable transaction', async () => {
    await expect(deleteApplication('app')).resolves.toEqual({
      deleted: true,
      applicationId: 'app',
      jobPostingId: 'job',
    });
    expect(db.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ isolationLevel: 'Serializable' })
    );
    expect(db.application.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'app', profileId: 'primary' } })
    );
    for (const table of [
      db.applicationPackage,
      db.applicationEvent,
      db.applicationTask,
      db.applicationCoverLetter,
    ]) {
      expect(table.deleteMany).toHaveBeenCalledWith({
        where: { applicationId: 'app' },
      });
      expect(table.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
        db.application.delete.mock.invocationCallOrder[0]
      );
    }
    for (const table of [
      db.applicationQuestion,
      db.tailoredResume,
      db.jobEvaluation,
    ]) {
      expect(table.deleteMany).toHaveBeenCalledWith({
        where: { jobPostingId: 'job', profileId: 'primary' },
      });
    }
    expect(db.jobRequirements.deleteMany).toHaveBeenCalledWith({
      where: { jobPostingId: 'job' },
    });
    expect(db.application.delete).toHaveBeenCalledWith({
      where: { id: 'app', profileId: 'primary' },
    });
  });
  it('preserves shared requirements when another profile tracks the same job', async () => {
    db.application.count.mockResolvedValue(1);
    await deleteApplication('app');
    expect(db.jobRequirements.deleteMany).not.toHaveBeenCalled();
    expect(db.application.count).toHaveBeenCalledWith({
      where: { jobPostingId: 'job', id: { not: 'app' } },
    });
    expect(db.application.delete).toHaveBeenCalledOnce();
  });
  it.each([
    { status: 'PREPARING', activeRunId: 'run' },
    { status: 'DRAFT', activeRunId: 'queued' },
    { status: 'PREPARING', activeRunId: null },
  ])(
    'rejects active preparation %j without deleting anything',
    async (state) => {
      db.application.findFirst.mockResolvedValue({ ...application, ...state });
      await expect(deleteApplication('app')).rejects.toMatchObject({
        status: 409,
      });
      expect(db.applicationPackage.deleteMany).not.toHaveBeenCalled();
      expect(db.application.delete).not.toHaveBeenCalled();
    }
  );
  it('returns 404 for missing or unowned applications', async () => {
    db.application.findFirst.mockResolvedValue(null);
    await expect(deleteApplication('unknown')).rejects.toMatchObject({
      status: 404,
    });
    expect(db.applicationPackage.deleteMany).not.toHaveBeenCalled();
  });
  it('propagates cleanup failures instead of deleting the parent or reporting success', async () => {
    db.jobRequirements.deleteMany.mockRejectedValueOnce(
      new Error('DB failure')
    );
    await expect(deleteApplication('app')).rejects.toThrow('DB failure');
    expect(db.application.delete).not.toHaveBeenCalled();
  });
});

describe('in-flight job preparation ownership fence', () => {
  it('allows saving within the same existing application', async () => {
    const owner = await preparationOwner('job');
    const save = vi.fn(async () => 'saved');
    await expect(savePreparation('job', owner, save)).resolves.toBe('saved');
    expect(save).toHaveBeenCalledWith(db);
  });
  it.each([null, { id: 'replacement-app' }])(
    'discards an old result after application deletion or replacement: %j',
    async (replacement) => {
      const owner = await preparationOwner('job');
      db.application.findUnique.mockResolvedValue(replacement);
      const save = vi.fn();
      await expect(savePreparation('job', owner, save)).rejects.toBeInstanceOf(
        PreparationOwnerChanged
      );
      expect(save).not.toHaveBeenCalled();
    }
  );
  it('still supports direct preparation without a tracked application', async () => {
    db.application.findUnique.mockResolvedValue(null);
    const save = vi.fn(async () => 'saved');
    await expect(savePreparation('job', null, save)).resolves.toBe('saved');
  });
});
