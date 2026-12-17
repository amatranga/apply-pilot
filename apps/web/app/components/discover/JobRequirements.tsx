'use client';
import { useState } from 'react';
type RecordData = {
  model: string;
  extractedAt: string;
  durationMs: number;
  usage: { total_tokens?: number } | null;
  requirements: {
    items: {
      category: string;
      requirement: string;
      evidence: string;
      evidenceVerified: boolean;
    }[];
  };
};
export default function JobRequirements({
  id,
  token,
}: {
  id: string;
  token: string;
}) {
  const [record, setRecord] = useState<RecordData | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function load(extract: boolean) {
    setBusy(true);
    setMessage('');
    setRecord(null);
    try {
      const res = await fetch(
        `/api/jobs/${encodeURIComponent(id)}/requirements`,
        {
          method: extract ? 'POST' : 'GET',
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Request failed');
      setRecord(data.record);
      setMessage(
        data.status === 'stale'
          ? 'Saved extraction is outdated.'
          : data.status === 'missing'
            ? 'No extraction yet.'
            : data.cached
              ? 'Loaded saved requirements.'
              : 'Extraction complete.'
      );
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details>
      <summary>Job requirements</summary>
      <button disabled={busy || !token} onClick={() => void load(false)}>
        Load requirements
      </button>{' '}
      <button disabled={busy || !token} onClick={() => void load(true)}>
        Extract requirements (AI)
      </button>
      <p>
        Extraction sends the job description to OpenAI and may incur API
        charges.
      </p>
      <p role="status">{busy ? 'Processing…' : message}</p>
      {record && (
        <>
          <p>
            {record.model} — {new Date(record.extractedAt).toLocaleString()} —{' '}
            {record.durationMs} ms — {record.usage?.total_tokens ?? 'Unknown'}{' '}
            tokens
          </p>
          {record.requirements.items.length === 0 && (
            <p>No explicit requirements extracted.</p>
          )}
          <ul>
            {record.requirements.items.map((item, index) => (
              <li key={index}>
                <strong>{item.category.replaceAll('_', ' ')}:</strong>{' '}
                {item.requirement}
                <blockquote>{item.evidence}</blockquote>
                {!item.evidenceVerified && (
                  <p>Warning: quotation not verified.</p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}
