'use client';

import useSWR, { useSWRConfig } from 'swr';
import { useSession } from '../contexts/AppProviders';

export type Cached<T> = { value: T; stale: boolean };

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

export function useCached<T>(key: string) {
  // Intentionally lazy: visiting a route must not load data, spend AI tokens,
  // or discard the user's unsaved draft. Reads are initiated by explicit actions.
  return useSWR<Cached<T>>(key, null).data;
}

export function useApiCache() {
  const { token, signal } = useSession();
  const { mutate } = useSWRConfig();

  async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
    const requestSignal = init.signal
      ? AbortSignal.any([signal, init.signal])
      : signal;
    requestSignal.throwIfAborted();
    if (!token) throw new Error('Enter the API token first.');
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (typeof init.body === 'string')
      headers.set('Content-Type', 'application/json');
    const res = await fetch(url, {
      ...init,
      headers,
      cache: 'no-store',
      signal: requestSignal,
    });
    const text = await res.text();
    requestSignal.throwIfAborted();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    if (!res.ok) {
      const message = data?.error ?? (text || `HTTP ${res.status}`);
      throw new ApiError(
        data?.issues
          ? `${message}: ${JSON.stringify(data.issues.fieldErrors ?? data.issues)}`
          : message,
        res.status
      );
    }
    if (data === null) throw new Error('Expected JSON response.');
    return data as T;
  }

  async function load<T>(
    key: string,
    read: () => Promise<T> = () => request<T>(key)
  ): Promise<T> {
    signal.throwIfAborted();
    // SWR's scoped mutate works even after the initiating component unmounts.
    // Passing the promise to mutate establishes its race ordering immediately.
    const entry = await mutate<Cached<T>>(
      key,
      async () => {
        const value = await read();
        signal.throwIfAborted();
        return { value, stale: false };
      },
      { revalidate: false, throwOnError: true }
    );
    signal.throwIfAborted();
    if (!entry) throw new Error('No cached response.');
    return entry.value;
  }

  async function write<T>(key: string, value: T) {
    signal.throwIfAborted();
    await mutate<Cached<T>>(
      key,
      { value, stale: false },
      { revalidate: false }
    );
  }

  async function invalidate(matches: (key: string) => boolean) {
    signal.throwIfAborted();
    // Retain the last response for inspection; flag it instead of erasing it.
    // Explicit refresh clears the flag. No implicit background API calls.
    await mutate<Cached<unknown>>(
      (key) => typeof key === 'string' && matches(key),
      (entry) => (entry ? { ...entry, stale: true } : undefined),
      { revalidate: false }
    );
  }

  async function remove(matches: (key: string) => boolean) {
    signal.throwIfAborted();
    await mutate((key) => typeof key === 'string' && matches(key), undefined, {
      revalidate: false,
    });
  }

  async function update<T>(
    matches: (key: string) => boolean,
    transform: (value: T) => T,
    stale = false
  ) {
    signal.throwIfAborted();
    await mutate<Cached<T>>(
      (key) => typeof key === 'string' && matches(key),
      (entry) =>
        entry
          ? { value: transform(entry.value), stale: stale || entry.stale }
          : undefined,
      { revalidate: false }
    );
  }

  return { request, load, write, invalidate, remove, update, signal };
}
