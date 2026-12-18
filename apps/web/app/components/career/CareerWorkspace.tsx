'use client';
import { useState } from 'react';
import ApiTokenInput from '../ApiTokenInput';
import useApiToken from '../../hooks/useApiToken';
import RecordEditor from './RecordEditor';
import ResumeImport from './ResumeImport';

type RecordRow = { id: string } & Record<string, unknown>;
const sections = [
  { resource: 'experience', title: 'Work experience' },
  { resource: 'accomplishments', title: 'Accomplishments' },
  { resource: 'education', title: 'Education' },
  { resource: 'projects', title: 'Projects' },
  { resource: 'certifications', title: 'Certifications' },
];

export default function CareerWorkspace({
  resumes = false,
}: {
  resumes?: boolean;
}) {
  const [token, setToken] = useApiToken();
  const [records, setRecords] = useState<Record<string, RecordRow[]>>({});
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = resumes
    ? [{ resource: 'resumes', title: 'Master resumes' }]
    : sections;

  async function reload() {
    setBusy(true);
    setError('');
    try {
      const entries = await Promise.all(
        active.map(async ({ resource }) => {
          const res = await fetch(`/api/career/${resource}`, {
            headers: { Authorization: `Bearer ${token}` },
            cache: 'no-store',
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error ?? 'Unable to load records');
          return [resource, data.records] as const;
        })
      );
      setRecords(Object.fromEntries(entries));
      setLoaded(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setLoaded(false);
    } finally {
      setBusy(false);
    }
  }

  function handleTokenChange(nextToken: string) {
    setToken(nextToken);
    setLoaded(false);
    setRecords({});
  }

  return (
    <main>
      <h1>ApplyPilot — {resumes ? 'Resume management' : 'Career history'}</h1>
      <p>
        {resumes
          ? 'Maintain reusable master resumes. Tailor a resume from a discovered job after extracting its requirements.'
          : 'Record verified career facts for future application preparation.'}
      </p>
      <ApiTokenInput
        token={token}
        disabled={busy}
        onChange={handleTokenChange}
      />{' '}
      <button disabled={!token || busy} onClick={() => void reload()}>
        {busy ? 'Loading…' : 'Load records'}
      </button>
      {resumes && <ResumeImport key={token} token={token} reload={reload} />}
      {error && <p role="alert">{error}</p>}
      {loaded &&
        active.map((section) => (
          <RecordEditor
            key={section.resource}
            {...section}
            token={token}
            records={records[section.resource] ?? []}
            experience={records.experience ?? []}
            reload={reload}
          />
        ))}
    </main>
  );
}
