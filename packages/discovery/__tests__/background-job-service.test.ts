import { beforeEach, describe, expect, it, vi } from 'vitest';

const findFirst = vi.hoisted(() => vi.fn());
vi.mock('@applypilot/database', async (original) => ({
  ...(await original<typeof import('@applypilot/database')>()),
  prisma: { application: { findFirst } },
}));
import {
  coverLetterJobStatus,
  formInspectionJobStatus,
  preparationJobStatus,
} from '../src/background-job-service';
import { BackgroundJobStatusSchema } from '../src/background-job-status';

beforeEach(() => findFirst.mockReset());

describe('lightweight application job status reads', () => {
  it('selects only generation metadata for a scoped application', async () => {
    findFirst.mockResolvedValue({
      coverLetter: {
        generationRunId: 'letter',
        generationStatus: 'RUNNING',
        generationError: null,
      },
    });
    expect(await coverLetterJobStatus('app')).toEqual({
      runId: 'letter',
      status: 'RUNNING',
      error: null,
    });
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(findFirst).toHaveBeenCalledWith({
      where: { id: 'app', profileId: 'primary' },
      select: {
        coverLetter: {
          select: {
            generationRunId: true,
            generationStatus: true,
            generationError: true,
          },
        },
      },
    });
  });
  it('selects only inspection metadata, with no results, sources or mappings', async () => {
    findFirst.mockResolvedValue({
      formInspection: {
        runId: 'form',
        status: 'FAILED',
        error: 'Retry inspection.',
      },
    });
    expect(await formInspectionJobStatus('app')).toEqual({
      runId: 'form',
      status: 'FAILED',
      error: 'Retry inspection.',
    });
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(findFirst).toHaveBeenCalledWith({
      where: { id: 'app', profileId: 'primary' },
      select: {
        formInspection: { select: { runId: true, status: true, error: true } },
      },
    });
  });
  it.each([
    { activeRunId: 'prep', task: 'PENDING', expected: 'QUEUED' },
    { activeRunId: 'prep', task: 'RUNNING', expected: 'RUNNING' },
    { activeRunId: 'prep', task: 'COMPLETED', expected: 'RUNNING' },
    { activeRunId: null, task: 'COMPLETED', expected: 'COMPLETED' },
    { activeRunId: null, task: 'FAILED', expected: 'FAILED' },
    { activeRunId: null, task: 'SKIPPED', expected: 'COMPLETED' },
    { activeRunId: null, task: 'PENDING', expected: 'FAILED' },
  ])(
    'derives preparation status $expected with task progress',
    async ({ activeRunId, task, expected }) => {
      findFirst.mockResolvedValue({
        activeRunId,
        tasks: [
          {
            runId: 'prep',
            key: 'resume',
            status: task,
            message: 'Step message',
          },
        ],
      });
      const result = await preparationJobStatus('app');
      expect(result).toMatchObject({
        runId: 'prep',
        status: expected,
        tasks: [{ key: 'resume', status: task, message: 'Step message' }],
      });
      expect(result.error).toBe(
        expected === 'FAILED'
          ? task === 'FAILED'
            ? 'Step message'
            : 'Preparation did not finish.'
          : null
      );
      expect(BackgroundJobStatusSchema.safeParse(result).success).toBe(true);
      expect(findFirst).toHaveBeenCalledTimes(1);
      expect(findFirst).toHaveBeenCalledWith({
        where: { id: 'app', profileId: 'primary' },
        select: {
          activeRunId: true,
          tasks: {
            select: { runId: true, key: true, status: true, message: true },
          },
        },
      });
    }
  );
  it('does not report a prior run’s steps for a replacement', async () => {
    findFirst.mockResolvedValue({
      activeRunId: 'new',
      tasks: [
        { runId: 'old', key: 'resume', status: 'FAILED', message: 'Old error' },
      ],
    });
    expect(await preparationJobStatus('app')).toEqual({
      runId: 'new',
      status: 'QUEUED',
      error: null,
      tasks: [],
    });
  });
  it.each([
    ['letter absent', coverLetterJobStatus, { coverLetter: null }],
    [
      'legacy or manual letter',
      coverLetterJobStatus,
      {
        coverLetter: {
          generationRunId: null,
          generationStatus: null,
          generationError: null,
        },
      },
    ],
    ['form absent', formInspectionJobStatus, { formInspection: null }],
    ['prep absent', preparationJobStatus, { activeRunId: null, tasks: [] }],
  ] as const)('returns idle for %s', async (_case, read, row) => {
    findFirst.mockResolvedValue(row);
    expect(await read('app')).toEqual({
      runId: null,
      status: null,
      error: null,
    });
  });
  it.each([
    coverLetterJobStatus,
    formInspectionJobStatus,
    preparationJobStatus,
  ])('rejects missing or foreign applications (%s)', async (read) => {
    findFirst.mockResolvedValue(null);
    await expect(read('foreign')).rejects.toMatchObject({ status: 404 });
    expect(findFirst.mock.calls[0][0].where).toEqual({
      id: 'foreign',
      profileId: 'primary',
    });
  });
  it('rejects incoherent or unknown status contracts', () => {
    expect(
      BackgroundJobStatusSchema.safeParse({
        runId: null,
        status: 'RUNNING',
        error: null,
      }).success
    ).toBe(false);
    expect(
      BackgroundJobStatusSchema.safeParse({
        runId: 'run',
        status: 'OTHER',
        error: null,
      }).success
    ).toBe(false);
  });
});
