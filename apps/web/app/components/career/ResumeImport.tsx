'use client';
import { useState } from 'react';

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
  reload: () => Promise<void>;
}) {
  const [file, setFile] = useState<File>();
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [edits, setEdits] = useState<string[]>([]);
  const [saved, setSaved] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [experience, setExperience] = useState<
    { id: string; employer: string; title: string }[]
  >([]);

  async function extract() {
    if (!file) return;
    setBusy(true);
    setMessage('');
    setDrafts([]);
    setSaved([]);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/resume-import', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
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
      const res = await fetch(`/api/career/${drafts[i].resource}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(JSON.parse(edits[i])),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(JSON.stringify(data));
      setSaved((old) => [...old, i]);
      if (drafts[i].resource === 'experience')
        setExperience((old) => [...old, data.record]);
      setMessage('Record saved.');
      await reload();
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h2>Import resume</h2>
      <p>
        Resume text will be sent to OpenAI for extraction. Nothing is saved
        until you approve each record.
      </p>
      <input
        type="file"
        accept=".pdf,.docx"
        disabled={busy}
        onChange={(e) => setFile(e.target.files?.[0])}
      />
      <button disabled={!token || !file || busy} onClick={() => void extract()}>
        Extract career records
      </button>
      <p role="status">{message}</p>
      {drafts.map((r, i) => (
        <article key={i}>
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
