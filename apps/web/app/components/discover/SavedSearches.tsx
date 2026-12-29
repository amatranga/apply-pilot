'use client';
import { ConfirmButton } from '../ConfirmationDialog';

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
    <li className="saved-search-card">
      <div className="section-heading">
        <strong>{s.name}</strong>
        <span className={`chip ${s.enabled ? 'chip-success' : ''}`}>
          {s.enabled ? 'Enabled' : 'Paused'}
        </span>
      </div>
      <p className="muted small">
        Every {s.intervalMinutes} minutes · Next{' '}
        {s.nextRunAt ? new Date(s.nextRunAt).toLocaleString() : 'not scheduled'}
      </p>
      <div className="actions">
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
        <ConfirmButton
          triggerLabel="Delete"
          title="Delete saved search?"
          confirmLabel="Delete search"
          pendingLabel="Deleting…"
          disabled={busy}
          action={() => operate(() => onDeleteSearch(s.id))}
        >
          <p>
            <strong>{s.name}</strong>
          </p>
          <p>This removes the saved search and stops future scheduled runs.</p>
          <p className="muted small">
            Previously discovered jobs and search history will be retained.
          </p>
        </ConfirmButton>
      </div>
      {open && (
        <div className="search-history">
          <button disabled={busy} onClick={() => void operate(refreshHistory)}>
            Refresh history
          </button>
          {history?.stale && <p>History may be outdated.</p>}
          <ul>
            {(history?.value.runs ?? []).map((r) => (
              <li key={r.id}>
                <span
                  className={`chip ${r.status === 'COMPLETED' ? 'chip-success' : r.status === 'FAILED' ? 'chip-danger' : 'chip-warning'}`}
                >
                  {r.status}
                </span>
                <span>
                  {r.jobsFound} found · {r.jobsNew} new{' '}
                  {r.error && `— ${r.error}`}
                </span>
              </li>
            ))}
          </ul>
          {history && !history.value.runs.length && <p>No runs yet.</p>}
        </div>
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
    <section className="panel saved-searches">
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
      {loaded && !savedSearches.length && (
        <p className="empty-state">No saved searches yet.</p>
      )}
      <ul className="saved-search-list">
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
    </section>
  );
}
