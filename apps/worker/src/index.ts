import { Worker } from 'bullmq';
import IORedis from 'ioredis';
import {
  JSearchAdapter,
  executeDiscovery,
  reconcileEvaluations,
} from '@applypilot/discovery';
import { prisma } from '@applypilot/database';
import { Queue } from 'bullmq';
import { processApplication } from '@applypilot/discovery/application-worker';
import { processFormInspection } from '@applypilot/discovery/form-inspection-service';
import { processCoverLetterGeneration } from '@applypilot/discovery/cover-letter-service';
import { inspectApplicationForm } from './form-inspection/inspect';
import type { PreparationStep } from '@applypilot/discovery/application-workspace';

const redis = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
  maxRetriesPerRequest: null,
});
const key = process.env.JSEARCH_KEY ?? process.env.RAPIDAPI_KEY;

if (!key) throw new Error('JSEARCH_KEY is required');

const adapter = new JSearchAdapter(key);
const applicationWorker = new Worker(
  'application-preparation',
  async (job) => {
    await processApplication(
      job.data.applicationId as string,
      job.data.runId as string,
      job.data.retryFrom as PreparationStep | undefined
    );
  },
  { connection: redis, concurrency: 1 }
);
applicationWorker.on('failed', (job, error) =>
  console.error('Application preparation failed', job?.id, error.message)
);

const formInspectionWorker = new Worker(
  'form-inspection',
  async (job) => {
    await processFormInspection(
      job.data.applicationId as string,
      job.data.runId as string,
      inspectApplicationForm
    );
  },
  { connection: redis, concurrency: 1 }
);
formInspectionWorker.on('failed', (job) =>
  console.error('Form inspection worker failed', job?.id)
);

const coverLetterWorker = new Worker(
  'cover-letter-generation',
  async (job) => {
    await processCoverLetterGeneration(
      job.data.applicationId as string,
      job.data.runId as string
    );
  },
  { connection: redis, concurrency: 1 }
);
coverLetterWorker.on('failed', (job, error) =>
  console.error('Cover letter worker failed', job?.id, error.name)
);

const evaluationQueue = new Queue('evaluation', { connection: redis });
const evaluationWorker = new Worker(
  'evaluation',
  async () => {
    await reconcileEvaluations();
  },
  { connection: redis, concurrency: 1 }
);
evaluationWorker.on('failed', (job, error) =>
  console.error('Evaluation failed', job?.id, error)
);
async function enqueueEvaluation() {
  await evaluationQueue.add(
    'reconcile',
    {},
    {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: 100,
      removeOnFail: 100,
    }
  );
}
// A repeatable reconciliation repairs missed enqueue events and stale snapshots.
async function initializeEvaluation() {
  await evaluationQueue.upsertJobScheduler(
    'evaluation-reconciliation',
    { every: 60_000 },
    {
      name: 'reconcile',
      data: {},
      opts: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    }
  );
  await enqueueEvaluation();
}
void initializeEvaluation().catch((error) =>
  console.error('Evaluation initialization failed', error)
);
const worker = new Worker(
  'discovery',
  async (job) => {
    await executeDiscovery(job.data.runId as string, adapter);
    try {
      await enqueueEvaluation();
    } catch (error) {
      console.error('Discovery completed; evaluation enqueue failed', error);
    }
  },
  { connection: redis, concurrency: 2 }
);

worker.on('failed', (job, error) =>
  console.error('Discovery failed', job?.id, error)
);
// Polling scheduler. Disabled unless explicitly enabled, to avoid unexpected API costs.
const scheduleQueue = new Queue('discovery', { connection: redis });
let scheduling = false;

async function scheduleDueSearches() {
  if (scheduling) return;

  scheduling = true;

  try {
    const now = new Date();
    const due = await prisma.savedSearch.findMany({
      where: { enabled: true, deletedAt: null, nextRunAt: { lte: now } },
      orderBy: { nextRunAt: 'asc' },
      take: 20,
    });

    for (const search of due) {
      // Atomic conditional claim prevents two scheduler processes claiming same due time.
      const claim = await prisma.savedSearch.updateMany({
        where: {
          id: search.id,
          enabled: true,
          deletedAt: null,
          nextRunAt: search.nextRunAt,
        },
        data: {
          nextRunAt: new Date(now.getTime() + search.intervalMinutes * 60000),
          lastRunAt: now,
        },
      });

      if (claim.count !== 1) continue;

      const run = await prisma.discoveryRun.create({
        data: {
          savedSearchId: search.id,
          querySnapshot: search.query as object,
          trigger: 'SCHEDULED',
        },
      });

      try {
        await scheduleQueue.add(
          'discover',
          { runId: run.id },
          { jobId: run.id, attempts: 1, removeOnComplete: 100 }
        );
      } catch (error) {
        await prisma.discoveryRun.update({
          where: { id: run.id },
          data: {
            status: 'FAILED',
            completedAt: new Date(),
            error: 'Unable to enqueue scheduled search',
          },
        });

        console.error('Failed to enqueue', run.id, error);
      }
    }
  } catch (error) {
    console.error('Scheduler error', error);
  } finally {
    scheduling = false;
  }
}

const schedulerTimer =
  process.env.ENABLE_DISCOVERY_SCHEDULER === 'true'
    ? setInterval(() => {
        void scheduleDueSearches();
      }, 60_000)
    : null;

if (schedulerTimer) void scheduleDueSearches();

let closing = false;

async function shutdown(signal: string) {
  if (closing) {
    console.warn('Forcing worker shutdown...');
    process.exit(1);
  }

  closing = true;

  console.log(`Received ${signal}. Shutting down worker...`);

  if (schedulerTimer) {
    clearInterval(schedulerTimer);
  }

  const timeout = setTimeout(() => {
    console.error('Graceful shutdown timed out.');
    process.exit(1);
  }, 10_000);

  timeout.unref();

  try {
    console.log('Closing workers...');

    await Promise.all([
      worker.close(),
      evaluationWorker.close(),
      applicationWorker.close(),
      formInspectionWorker.close(),
      coverLetterWorker.close(),
    ]);

    console.log('Closing queues...');

    await Promise.all([scheduleQueue.close(), evaluationQueue.close()]);

    console.log('Closing database and Redis connections...');

    await Promise.all([redis.quit(), prisma.$disconnect()]);

    console.log('Worker shutdown complete.');

    process.exit(0);
  } catch (error) {
    console.error('Worker shutdown failed:', error);
    process.exit(1);
  } finally {
    clearTimeout(timeout);
  }
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void shutdown(signal);
  });
}
