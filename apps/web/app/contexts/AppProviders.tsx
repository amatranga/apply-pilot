'use client';

import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { SWRConfig } from 'swr';
import ApiTokenInput from '../components/ApiTokenInput';
import { createUiStore } from './ui-store';

type Session = {
  token: string;
  revision: number;
  signal: AbortSignal;
  ui: ReturnType<typeof createUiStore>;
};
type SessionContextValue = Session & { setToken: (token: string) => void };
const SessionContext = createContext<SessionContextValue | null>(null);

function makeSession(token: string, revision: number) {
  const controller = new AbortController();
  const session: Session = {
    token,
    revision,
    signal: controller.signal,
    ui: createUiStore(),
  };
  return { session, controller };
}

function SessionCache({ children }: { children: ReactNode }) {
  // A new provider instance on a token change isolates even late responses.
  const [config] = useState(() => ({
    provider: () => new Map(),
    revalidateOnMount: false,
    revalidateIfStale: false,
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    shouldRetryOnError: false,
  }));
  return <SWRConfig value={config}>{children}</SWRConfig>;
}

export default function AppProviders({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState(() => makeSession('', 0));
  const latest = useRef(current);
  const setToken = useCallback((token: string) => {
    const old = latest.current;
    if (old.session.token === token) return;
    old.controller.abort();
    const next = makeSession(token, old.session.revision + 1);
    latest.current = next;
    setCurrent(next);
  }, []);
  return (
    <SessionContext.Provider value={{ ...current.session, setToken }}>
      <div style={{ marginBottom: 16 }}>
        <ApiTokenInput token={current.session.token} onChange={setToken} />
      </div>
      <SessionCache key={current.session.revision}>{children}</SessionCache>
    </SessionContext.Provider>
  );
}

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error('AppProviders is missing');
  return session;
}

/** Context stores only UI state; SWR is the source of truth for fetched records.
 * Individual keys subscribe independently. Async writes survive route unmounts.
 */
export function useUiState<T>(key: string, initial: T | (() => T)) {
  const { ui, signal } = useSession();
  const [fallback] = useState(initial);
  const subscribe = useCallback(
    (listener: () => void) => ui.subscribe(key, listener),
    [ui, key]
  );
  const getSnapshot = useCallback(
    () => ui.read(key, fallback),
    [ui, key, fallback]
  );
  const value = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const setValue = useCallback(
    (action: SetStateAction<T>) => {
      if (!signal.aborted) ui.write(key, fallback, action);
    },
    [ui, key, fallback, signal]
  );
  return [value, setValue] as const;
}
