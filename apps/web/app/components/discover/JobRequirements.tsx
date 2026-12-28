'use client';
import { useUiState } from '../../contexts/AppProviders';
import { useApiCache, useCached } from '../../hooks/useApiCache';
import { keys, isApplications } from '../../lib/cache-keys';
import PersistentDetails from '../PersistentDetails';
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
  type Response = {
    record: RecordData | null;
    status: string;
    cached?: boolean;
  };
  const key = keys.requirements(id);
  const cached = useCached<Response>(key);
  const record = cached?.value.record;
  const api = useApiCache();
  const [busy, setBusy] = useUiState(`${key}:busy`, false);
  const [message, setMessage] = useUiState(`${key}:message`, '');
  async function load(extract: boolean) {
    setBusy(true);
    setMessage('');
    try {
      const data = extract
        ? await api.request<Response>(key, { method: 'POST' })
        : await api.load<Response>(key);
      if (extract) await api.write(key, data);
      // Any new extraction / stale observation affects tailoring readiness.
      if (extract || data.status !== 'current')
        await api.invalidate(
          (k) => k === keys.tailoring(id) || isApplications(k)
        );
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
    <PersistentDetails stateKey={key}>
      <summary>Job requirements</summary>
      <button disabled={busy || !token} onClick={() => void load(false)}>
        {cached ? 'Refresh requirements' : 'Load requirements'}
      </button>{' '}
      <button disabled={busy || !token} onClick={() => void load(true)}>
        Extract requirements (AI)
      </button>
      <p>
        Extraction sends the job description to OpenAI and may incur API
        charges.
      </p>
      <p role="status">{busy ? 'Processing…' : message}</p>
      {cached?.stale && (
        <p role="status">
          Requirements may be outdated; refresh to verify current extraction.
        </p>
      )}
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
    </PersistentDetails>
  );
}
