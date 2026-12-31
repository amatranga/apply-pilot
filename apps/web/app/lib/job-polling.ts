import {
  isJobPending,
  type BackgroundJobStatus,
} from '@applypilot/discovery/background-job-status';

export const JOB_POLL_INTERVAL_MS = 2500;

type Options = {
  runId: string;
  read: (signal: AbortSignal) => Promise<BackgroundJobStatus>;
  onProgress: (status: BackgroundJobStatus) => void;
  /** Fetch authoritative detail. False means the original run remains pending. */
  onSettled: (
    status: BackgroundJobStatus,
    signal: AbortSignal
  ) => Promise<boolean>;
  onError: (error: unknown | null) => void;
  shouldRetry: (error: unknown) => boolean;
  intervalMs?: number;
};

/** Serial, cancellable polling. Never start the next read before the previous
 * status read (and any terminal detail refresh) has finished. */
export function startJobPolling({
  runId,
  read,
  onProgress,
  onSettled,
  onError,
  shouldRetry,
  intervalMs = JOB_POLL_INTERVAL_MS,
}: Options) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout>;
  let failures = 0;
  let terminal: BackgroundJobStatus | null = null;
  const schedule = (delay: number) => {
    if (!signal.aborted) timer = setTimeout(() => void poll(), delay);
  };

  async function poll() {
    try {
      const status = terminal ?? (await read(signal));
      if (signal.aborted) return;
      if (status.runId === runId && isJobPending(status.status)) {
        onProgress(status);
      } else {
        // A missing/replaced run is also a reason to refresh saved detail.
        // Do not apply another run's progress to the original run.
        terminal = status;
        const settled = await onSettled(status, signal);
        if (signal.aborted) return;
        terminal = null;
        if (settled) {
          onError(null);
          return;
        }
      }
      failures = 0;
      onError(null);
      schedule(intervalMs);
    } catch (error) {
      if (signal.aborted) return;
      onError(error);
      if (shouldRetry(error)) {
        failures++;
        schedule(Math.min(intervalMs * 2 ** (failures - 1), intervalMs * 6));
      }
    }
  }
  schedule(intervalMs);
  return () => {
    controller.abort();
    clearTimeout(timer);
  };
}
