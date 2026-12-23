'use client';
import { useUiState } from '../../contexts/AppProviders';
import { useApiCache } from '../../hooks/useApiCache';

type Draft = {
  resource: string;
  data: Record<string, unknown>;
  evidence: string;
  evidenceVerified: boolean;
  duplicates: string[];
};

export default function ResumeImport({
  token,
  reload,
}: {
  token: string;
  reload: (resource: string) => Promise<void>;
}) {
  const api = useApiCache();
  const [file, setFile] = useUiState<File | undefined>(
    'resume-import:file',
    undefined
  );
  const [drafts, setDrafts] = useUiState<Draft[]>('resume-import:drafts', []);
  const [edits, setEdits] = useUiState<string[]>('resume-import:edits', []);
  const [saved, setSaved] = useUiState<number[]>('resume-import:saved', []);
  const [busy, setBusy] = useUiState('resume-import:busy', false);
  const [message, setMessage] = useUiState('resume-import:message', '');
  const [experience, setExperience] = useUiState<
    { id: string; employer: string; title: string }[]
  >('resume-import:experience', []);

  async function extract() {
    if (!file) return;
    setBusy(true);
    setMessage('');
    setDrafts([]);
    setSaved([]);
    try {
      const form = new FormData();
      form.append('file', file);
      const data = await api.request<{
        records: Draft[];
        experience: { id: string; employer: string; title: string }[];
        usage?: { total_tokens?: number };
      }>('/api/resume-import', {
        method: 'POST',
        body: form,
      });
      setDrafts(data.records);
      setEdits(data.records.map((r: Draft) => JSON.stringify(r.data, null, 2)));
      setExperience(data.experience);
      setMessage(
        `Extracted ${data.records.length} records. Review before saving. Tokens: ${data.usage?.total_tokens ?? 'unknown'}`
      );
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function save(i: number) {
    setBusy(true);
    setMessage('');
    try {
      const data = await api.request<{
        record: { id: string; employer: string; title: string };
      }>(`/api/career/${drafts[i].resource}`, {
        method: 'POST',
        body: JSON.stringify(JSON.parse(edits[i])),
      });
      setSaved((old) => [...old, i]);
      if (drafts[i].resource === 'experience')
        setExperience((old) => [...old, data.record]);
      setMessage('Record saved.');
      await reload(drafts[i].resource);
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel resume-import">
      <h2>Import resume</h2>
      <p>
        Resume text will be sent to OpenAI for extraction. Nothing is saved
        until you approve each record.
      </p>
      <input
        aria-label="Resume file"
        type="file"
        accept=".pdf,.docx"
        disabled={busy}
        onChange={(e) => setFile(e.target.files?.[0])}
      />
      {file && <p>Selected file: {file.name}</p>}
      <button
        className="button-primary"
        disabled={!token || !file || busy}
        onClick={() => void extract()}
      >
        Extract career records
      </button>
      <p role="status">{message}</p>
      {drafts.map((r, i) => (
        <article key={i} className="record-item">
          <h3>{r.resource}</h3>
          <p>Source: {r.evidence}</p>
          {!r.evidenceVerified && <p>Warning: quotation not verified.</p>}
          {r.duplicates.length > 0 && (
            <p>
              Possible existing duplicate. Review before creating another
              record.
            </p>
          )}
          {r.resource === 'accomplishments' && (
            <select
              disabled={busy || saved.includes(i)}
              value=""
              onChange={(e) => {
                try {
                  const data = JSON.parse(edits[i]);
                  data.workExperienceId = e.target.value;
                  setEdits((old) =>
                    old.map((v, j) =>
                      j === i ? JSON.stringify(data, null, 2) : v
                    )
                  );
                } catch {
                  setMessage('Correct JSON first');
                }
              }}
            >
              <option value="">Select associated experience</option>
              {experience.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.employer} — {x.title}
                </option>
              ))}
            </select>
          )}
          <textarea
            rows={10}
            cols={70}
            value={edits[i]}
            disabled={busy || saved.includes(i)}
            onChange={(e) =>
              setEdits((old) =>
                old.map((v, j) => (j === i ? e.target.value : v))
              )
            }
          />
          <button
            disabled={busy || saved.includes(i)}
            onClick={() => void save(i)}
          >
            {saved.includes(i) ? 'Saved' : 'Approve and create'}
          </button>
        </article>
      ))}
    </section>
  );
}
