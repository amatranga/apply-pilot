import { Queue } from 'bullmq';
import IORedis from 'ioredis';

const globalQueue = globalThis as unknown as {
  queueRedis?: IORedis;
  discoveryQueue?: Queue;
  evaluationQueue?: Queue;
  applicationQueue?: Queue;
  formInspectionQueue?: Queue;
  coverLetterQueue?: Queue;
};

function getRedis() {
  return (globalQueue.queueRedis ??= new IORedis(
    process.env.REDIS_URL ?? 'redis://localhost:6379',
    {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    }
  ));
}

export function getDiscoveryQueue() {
  return (globalQueue.discoveryQueue ??= new Queue('discovery', {
    connection: getRedis(),
  }));
}

export function getEvaluationQueue() {
  return (globalQueue.evaluationQueue ??= new Queue('evaluation', {
    connection: getRedis(),
  }));
}

export function getApplicationQueue() {
  return (globalQueue.applicationQueue ??= new Queue(
    'application-preparation',
    { connection: getRedis() }
  ));
}

export function getFormInspectionQueue() {
  return (globalQueue.formInspectionQueue ??= new Queue('form-inspection', {
    connection: getRedis(),
  }));
}

export function getCoverLetterQueue() {
  return (globalQueue.coverLetterQueue ??= new Queue(
    'cover-letter-generation',
    {
      connection: getRedis(),
    }
  ));
}
