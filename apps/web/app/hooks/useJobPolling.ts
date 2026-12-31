'use client';

import { useEffect, useRef, useState } from 'react';
import {
  BackgroundJobStatusSchema,
  type BackgroundJobStatus,
} from '@applypilot/discovery/background-job-status';
import { useSession } from '../contexts/AppProviders';
import { ApiError, useApiCache } from './useApiCache';
import { startJobPolling } from '../lib/job-polling';

type Options = {
  enabled: boolean;
  runId?: string | null;
  statusUrl: string;
  onSettled: (
    status: BackgroundJobStatus,
    signal: AbortSignal
  ) => Promise<boolean>;
};

/** Only active, mounted runs poll. Progress is transient; the full SWR workspace
 * remains authoritative and is refreshed once on terminal/replaced status. */
export function useJobPolling({
  enabled,
  runId,
  statusUrl,
  onSettled,
}: Options) {
  const { token, signal: sessionSignal } = useSession();
  const api = useApiCache();
  const latest = useRef({ request: api.request, onSettled });
  useEffect(() => {
    latest.current = { request: api.request, onSettled };
  });
  const [progress, setProgress] = useState<BackgroundJobStatus | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setProgress(null);
    setError('');
    if (!enabled || !token || !runId || sessionSignal.aborted) return;
    return startJobPolling({
      runId,
      read: async (signal) =>
        BackgroundJobStatusSchema.parse(
          await latest.current.request(statusUrl, { signal })
        ),
      onProgress: setProgress,
      onSettled: (status, signal) => latest.current.onSettled(status, signal),
      onError: (cause) => setError(cause ? String(cause) : ''),
      shouldRetry: (cause) =>
        !(cause instanceof ApiError) ||
        cause.status === 408 ||
        cause.status === 429 ||
        cause.status >= 500,
    });
  }, [enabled, runId, statusUrl, token, sessionSignal]);

  return {
    progress: enabled && progress?.runId === runId ? progress : null,
    error: enabled ? error : '',
  };
}
