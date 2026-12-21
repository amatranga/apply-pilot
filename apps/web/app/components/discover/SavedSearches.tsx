'use client';

import { useUiState } from '../../contexts/AppProviders';
import { useApiCache, useCached } from '../../hooks/useApiCache';
import { keys } from '../../lib/cache-keys';
import type { SavedSearch, Run } from '../../lib/discovery-types';

interface SavedSearchesProps {
  token: string;
  savedSearches: SavedSearch[];
  stale: boolean;
  loaded: boolean;
  onLoadSearches: () => Promise<void>;
  onToggleSearch: (search: SavedSearch) => Promise<void>;
  onDeleteSearch: (id: string) => Promise<void>;
  onRunSaved: (id: string) => Promise<void>;
  onError: (error: string) => void;
}

function SearchRow({
  search: s,
  onToggleSearch,
  onDeleteSearch,
  onRunSaved,
  onError,
}: {
  search: SavedSearch;
  onToggleSearch: SavedSearchesProps['onToggleSearch'];
  onDeleteSearch: SavedSearchesProps['onDeleteSearch'];
  onRunSaved: SavedSearchesProps['onRunSaved'];
  onError: SavedSearchesProps['onError'];
}) {
  const [open, setOpen] = useUiState(`search:${s.id}:history-open`, false);
  const [busy, setBusy] = useUiState(`search:${s.id}:busy`, false);
  const history = useCached<{ runs: Run[] }>(keys.runs(s.id));
  const api = useApiCache();
  async function operate(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      onError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function refreshHistory() {
    await api.load<{ runs: Run[] }>(keys.runs(s.id));
  }
  return (
    <li>
      <strong>{s.name}</strong>— {s.enabled ? 'Enabled' : 'Paused'}— every{' '}
      {s.intervalMinutes} minutes — next{' '}
      {s.nextRunAt ? new Date(s.nextRunAt).toLocaleString() : 'not scheduled'}{' '}
      <button
        disabled={busy}
        onClick={() => void operate(() => onToggleSearch(s))}
      >
        {s.enabled ? 'Pause' : 'Resume'}
      </button>{' '}
      <button
        disabled={busy || !s.enabled}
        onClick={() =>
          void operate(async () => {
            await onRunSaved(s.id);
            setOpen(true);
            await refreshHistory();
          })
        }
      >
        Run now
      </button>{' '}
      <button
        disabled={busy}
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          if (!open && (!history || history.stale))
            void operate(refreshHistory);
        }}
      >
        {open ? 'Hide History' : 'History'}
      </button>{' '}
      <button
        disabled={busy}
        onClick={() => {
          if (
            window.confirm(
              `Delete "${s.name}"? Discovered jobs and history will be retained.`
            )
          )
            void operate(() => onDeleteSearch(s.id));
        }}
      >
        Delete
      </button>
      {open && (
        <>
          <button disabled={busy} onClick={() => void operate(refreshHistory)}>
            Refresh history
          </button>
          {history?.stale && <p>History may be outdated.</p>}
          <ul>
            {(history?.value.runs ?? []).map((r) => (
              <li key={r.id}>
                {r.status}— {r.jobsFound} found, {r.jobsNew} new{' '}
                {r.error && `— ${r.error}`}
              </li>
            ))}
          </ul>
          {history && !history.value.runs.length && <p>No runs yet.</p>}
        </>
      )}
    </li>
  );
}

export default function SavedSearches({
  token,
  savedSearches,
  stale,
  loaded,
  onLoadSearches,
  onToggleSearch,
  onDeleteSearch,
  onRunSaved,
  onError,
}: SavedSearchesProps) {
  const [busy, setBusy] = useUiState('searches:busy', false);
  return (
    <>
      <h2>Saved searches</h2>
      <button
        disabled={!token || busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onLoadSearches();
          } catch (e) {
            onError(String(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy
          ? 'Loading…'
          : loaded
            ? 'Refresh saved searches'
            : 'Load saved searches'}
      </button>
      {stale && <p>Saved searches may be outdated.</p>}
      <ul>
        {savedSearches.map((s) => (
          <SearchRow
            key={s.id}
            search={s}
            onToggleSearch={onToggleSearch}
            onDeleteSearch={onDeleteSearch}
            onRunSaved={onRunSaved}
            onError={onError}
          />
        ))}
      </ul>
    </>
  );
}
