import { prisma } from '@applypilot/database';
import { ApplicationError, applicationWhere } from './application-service';
import type { BackgroundJobStatus } from './background-job-status';

const idle = (): BackgroundJobStatus => ({
  runId: null,
  status: null,
  error: null,
});

/** Scope each query to the current profile and select progress data only.
 * No material rendering, evidence validation, mapping, Redis or AI work. */
export async function coverLetterJobStatus(
  id: string
): Promise<BackgroundJobStatus> {
  const app = await prisma.application.findFirst({
    where: applicationWhere(id),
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
  if (!app) throw new ApplicationError(404, 'Application not found.');
  const row = app.coverLetter;
  if (!row?.generationRunId || !row.generationStatus) return idle();
  return {
    runId: row.generationRunId,
    status: row.generationStatus,
    error: row.generationError,
  };
}

export async function formInspectionJobStatus(
  id: string
): Promise<BackgroundJobStatus> {
  const app = await prisma.application.findFirst({
    where: applicationWhere(id),
    select: {
      formInspection: { select: { runId: true, status: true, error: true } },
    },
  });
  if (!app) throw new ApplicationError(404, 'Application not found.');
  const row = app.formInspection;
  return row
    ? { runId: row.runId, status: row.status, error: row.error }
    : idle();
}

export async function preparationJobStatus(
  id: string
): Promise<BackgroundJobStatus> {
  const app = await prisma.application.findFirst({
    where: applicationWhere(id),
    select: {
      activeRunId: true,
      tasks: {
        select: { runId: true, key: true, status: true, message: true },
      },
    },
  });
  if (!app) throw new ApplicationError(404, 'Application not found.');
  // Preparation retains the latest run ID on its task rows after clearing
  // activeRunId. All five task rows are assigned the same ID at queue time.
  const runId = app.activeRunId ?? app.tasks[0]?.runId;
  if (!runId) return idle();
  const tasks = app.tasks
    .filter((task) => task.runId === runId)
    .map(({ key, status, message }) => ({ key, status, message }));
  const failure = tasks.find((task) => task.status === 'FAILED');
  const status = app.activeRunId
    ? tasks.some((task) => task.status !== 'PENDING')
      ? 'RUNNING'
      : 'QUEUED'
    : failure ||
        tasks.some(
          (task) => task.status === 'PENDING' || task.status === 'RUNNING'
        )
      ? 'FAILED'
      : 'COMPLETED';
  return {
    runId,
    status,
    error:
      status === 'FAILED'
        ? (failure?.message ?? 'Preparation did not finish.')
        : null,
    tasks,
  };
}
