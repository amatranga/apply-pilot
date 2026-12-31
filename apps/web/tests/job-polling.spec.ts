import { expect, test } from '@playwright/test';
import { startJobPolling, JOB_POLL_INTERVAL_MS } from '../app/lib/job-polling';
import type { BackgroundJobStatus } from '@applypilot/discovery/background-job-status';

const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const status = (
  state: BackgroundJobStatus['status'],
  runId = 'run'
): BackgroundJobStatus => ({
  runId,
  status: state,
  error: null,
});

test('serial polling retries transient status and terminal refresh failures without overlapping or repeated terminal status reads', async () => {
  expect(JOB_POLL_INTERVAL_MS).toBe(2500);
  const waiting = deferred<BackgroundJobStatus>();
  const firstStarted = deferred<void>();
  const finished = deferred<void>();
  const errors: unknown[] = [];
  const progress: BackgroundJobStatus[] = [];
  let reads = 0;
  let refreshes = 0;
  const stop = startJobPolling({
    runId: 'run',
    intervalMs: 10,
    read: async () => {
      reads++;
      if (reads === 1) {
        firstStarted.resolve();
        return waiting.promise;
      }
      if (reads === 2) throw new Error('Temporary status problem');
      return status('COMPLETED');
    },
    onProgress: (next) => progress.push(next),
    onSettled: async () => {
      refreshes++;
      if (refreshes === 1) throw new Error('Temporary detail problem');
      finished.resolve();
      return true;
    },
    onError: (error) => errors.push(error),
    shouldRetry: () => true,
  });
  try {
    await firstStarted.promise;
    await pause(35);
    expect(reads).toBe(1);
    waiting.resolve(status('RUNNING'));
    await finished.promise;
    await pause(35);
    expect(reads).toBe(3);
    expect(refreshes).toBe(2);
    expect(progress).toEqual([status('RUNNING')]);
    expect(errors.filter(Boolean)).toHaveLength(2);
    expect(errors.at(-1)).toBeNull();
  } finally {
    stop();
  }
});

test('unmount cancels an in-flight read, ignores late results, and remount resumes the same pending run', async () => {
  const started = deferred<AbortSignal>();
  const waiting = deferred<BackgroundJobStatus>();
  const finished = deferred<void>();
  let progress = 0;
  let refreshes = 0;
  const stop = startJobPolling({
    runId: 'run',
    intervalMs: 10,
    read: async (signal) => {
      started.resolve(signal);
      return waiting.promise;
    },
    onProgress: () => {
      progress++;
    },
    onSettled: async () => {
      refreshes++;
      return true;
    },
    onError: () => {},
    shouldRetry: () => true,
  });
  const signal = await started.promise;
  stop();
  expect(signal.aborted).toBe(true);
  waiting.resolve(status('COMPLETED'));
  await pause(35);
  expect(progress).toBe(0);
  expect(refreshes).toBe(0);
  const stopAgain = startJobPolling({
    runId: 'run',
    intervalMs: 10,
    read: async () => status('COMPLETED'),
    onProgress: () => {
      progress++;
    },
    onSettled: async () => {
      refreshes++;
      finished.resolve();
      return true;
    },
    onError: () => {},
    shouldRetry: () => true,
  });
  try {
    await finished.promise;
    await pause(35);
    expect(progress).toBe(0);
    expect(refreshes).toBe(1);
  } finally {
    stopAgain();
  }
});

test('replaced runs trigger authoritative refresh rather than applying unrelated progress', async () => {
  const finished = deferred<void>();
  let progress = 0;
  let reads = 0;
  let refreshes = 0;
  const stop = startJobPolling({
    runId: 'old',
    intervalMs: 10,
    read: async () => {
      reads++;
      return status('RUNNING', 'new');
    },
    onProgress: () => {
      progress++;
    },
    onSettled: async (next) => {
      expect(next.runId).toBe('new');
      refreshes++;
      finished.resolve();
      return true;
    },
    onError: () => {},
    shouldRetry: () => false,
  });
  try {
    await finished.promise;
    await pause(35);
    expect(reads).toBe(1);
    expect(progress).toBe(0);
    expect(refreshes).toBe(1);
  } finally {
    stop();
  }
});

test('non-retryable errors stop the poller', async () => {
  const reported = deferred<void>();
  let reads = 0;
  const stop = startJobPolling({
    runId: 'run',
    intervalMs: 10,
    read: async () => {
      reads++;
      throw new Error('Unauthorized');
    },
    onProgress: () => {},
    onSettled: async () => true,
    onError: (error) => {
      if (error) reported.resolve();
    },
    shouldRetry: () => false,
  });
  try {
    await reported.promise;
    await pause(35);
    expect(reads).toBe(1);
  } finally {
    stop();
  }
});

test('all three status endpoints reject unauthenticated requests', async ({
  request,
}) => {
  test.setTimeout(90_000);
  for (const kind of ['cover-letter', 'form', 'preparation']) {
    const response = await request.get(
      '/api/applications/app1/' + kind + '/status'
    );
    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
  }
});
