import type { SetStateAction } from 'react';

/** One store per authentication session; values are not written to disk. */
export function createUiStore() {
  const values = new Map<string, unknown>();
  const listeners = new Map<string, Set<() => void>>();
  return {
    read<T>(key: string, fallback: T): T {
      return values.has(key) ? (values.get(key) as T) : fallback;
    },
    write<T>(key: string, fallback: T, action: SetStateAction<T>) {
      const previous = values.has(key) ? (values.get(key) as T) : fallback;
      const next =
        typeof action === 'function'
          ? (action as (old: T) => T)(previous)
          : action;
      values.set(key, next);
      if (!Object.is(previous, next)) listeners.get(key)?.forEach((fn) => fn());
    },
    clear(matches: (key: string) => boolean) {
      for (const key of [...values.keys()]) {
        if (!matches(key)) continue;
        values.delete(key);
        listeners.get(key)?.forEach((fn) => fn());
      }
    },
    subscribe(key: string, listener: () => void) {
      const subscribers = listeners.get(key) ?? new Set<() => void>();
      subscribers.add(listener);
      listeners.set(key, subscribers);
      return () => {
        subscribers.delete(listener);
        if (!subscribers.size) listeners.delete(key);
      };
    },
  };
}
