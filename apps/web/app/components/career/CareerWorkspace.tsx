'use client';

import useApiToken from '../../hooks/useApiToken';
import { useUiState } from '../../contexts/AppProviders';
import { useApiCache, useCached } from '../../hooks/useApiCache';
import { keys } from '../../lib/cache-keys';
import {
  careerSections,
  resumeSections,
  refreshCareer,
  afterCareerWrite,
  type CareerRecords,
} from '../../lib/career-cache';
import RecordEditor from './RecordEditor';
import ResumeImport from './ResumeImport';

export default function CareerWorkspace({
  resumes = false,
}: {
  resumes?: boolean;
}) {
  const [token] = useApiToken();
  const scope = keys.career(resumes);
  const [busy, setBusy] = useUiState(`${scope}:busy`, false);
  const [error, setError] = useUiState(`${scope}:error`, '');
  const career = useCached<CareerRecords>(keys.career(false));
  const masters = useCached<CareerRecords>(keys.career(true));
  const cached = resumes ? masters : career;
  const records = cached?.value ?? {};
  const active = resumes ? resumeSections : careerSections;
  const api = useApiCache();

  async function reload() {
    setBusy(true);
    setError('');
    try {
      await refreshCareer(api, resumes);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function onSaved(resource: string) {
    // A successful write and a failed refresh are separate outcomes.
    try {
      await afterCareerWrite(
        api,
        resource,
        !!(resource === 'resumes' ? masters : career)
      );
    } catch (e) {
      setError(`Record saved, but refreshing records failed: ${String(e)}`);
    }
  }

  return (
    <main>
      <div className="page-heading">
        <h1>ApplyPilot — {resumes ? 'Resume management' : 'Career history'}</h1>
        <p>
          {resumes
            ? 'Maintain reusable master resumes. Tailor a resume from a discovered job after extracting its requirements.'
            : 'Record verified career facts for future application preparation.'}
        </p>
      </div>
      <div className="panel career-toolbar">
        <button
          className="button-primary"
          disabled={!token || busy}
          onClick={() => void reload()}
        >
          {busy ? 'Loading…' : cached ? 'Refresh records' : 'Load records'}
        </button>
        {!cached && (
          <p className="muted">Load your saved records to get started.</p>
        )}
      </div>
      {resumes && <ResumeImport token={token} reload={onSaved} />}
      {error && <p role="alert">{error}</p>}
      {cached?.stale && (
        <p role="status">
          Saved records changed. Refresh records to see the latest data.
        </p>
      )}
      {cached &&
        active.map((section) => (
          <RecordEditor
            key={section.resource}
            {...section}
            token={token}
            records={records[section.resource] ?? []}
            experience={records.experience ?? []}
            reload={onSaved}
            stale={cached.stale}
          />
        ))}
    </main>
  );
}
