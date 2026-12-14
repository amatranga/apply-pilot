import { useState } from 'react';

type SavedSearch = {
  id: string;
  name: string;
  enabled: boolean;
  intervalMinutes: number;
  nextRunAt: string | null;
  query: {
    keywords: string;
    postedWithinHours: number;
  };
};

type Run = {
  id: string;
  status: string;
  jobsFound: number;
  jobsNew: number;
  error: string | null;
  createdAt: string;
};

interface SavedSearchesProps {
  savedSearches: SavedSearch[];
  runs: Record<string, Run[]>;
  onLoadSearches: () => Promise<void>;
  onToggleSearch: (search: SavedSearch) => Promise<void>;
  onDeleteSearch: (id: string) => Promise<void>;
  onRunSaved: (id: string) => Promise<void>;
  onLoadRuns: (id: string) => Promise<void>;
  onError: (error: string) => void;
}

export default function SavedSearches({
  savedSearches,
  runs,
  onLoadSearches,
  onToggleSearch,
  onRunSaved,
  onDeleteSearch,
  onLoadRuns,
  onError,
}: SavedSearchesProps) {
  const [deleting, setDeleting] = useState<string[]>([]);

  async function deleteSearch(search: SavedSearch) {
    if (
      !window.confirm(
        `Delete "${search.name}"? Discovered jobs and history will be retained.`
      )
    )
      return;
    setDeleting((old) => [...old, search.id]);
    try {
      await onDeleteSearch(search.id);
    } catch (error) {
      onError(String(error));
    } finally {
      setDeleting((old) => old.filter((id) => id !== search.id));
    }
  }

  return (
    <>
      <h2>Saved searches</h2>
      <button onClick={() => onLoadSearches().catch((e) => onError(String(e)))}>
        Load saved searches
      </button>
      <ul>
        {savedSearches.map((s) => (
          <li key={s.id}>
            <strong>{s.name}</strong>— {s.enabled ? 'Enabled' : 'Paused'}— every{' '}
            {s.intervalMinutes} minutes — next{' '}
            {s.nextRunAt
              ? new Date(s.nextRunAt).toLocaleString()
              : 'not scheduled'}{' '}
            <button
              disabled={deleting.includes(s.id)}
              onClick={() => onToggleSearch(s).catch((e) => onError(String(e)))}
            >
              {s.enabled ? 'Pause' : 'Resume'}
            </button>{' '}
            <button
              disabled={!s.enabled || deleting.includes(s.id)}
              onClick={() => onRunSaved(s.id).catch((e) => onError(String(e)))}
            >
              Run now
            </button>{' '}
            <button
              onClick={() => onLoadRuns(s.id).catch((e) => onError(String(e)))}
              disabled={deleting.includes(s.id)}
              aria-expanded={runs[s.id] !== undefined}
            >
              {runs[s.id] !== undefined ? 'Hide History' : 'History'}
            </button>{' '}
            <button
              disabled={deleting.includes(s.id)}
              onClick={() => void deleteSearch(s)}
            >
              {deleting.includes(s.id) ? 'Deleting...' : 'Delete'}
            </button>
            <ul>
              {(runs[s.id] ?? []).map((r) => (
                <li key={r.id}>
                  {r.status}— {r.jobsFound} found,
                  {r.jobsNew} new {r.error && `— ${r.error}`}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </>
  );
}
