'use client';
import { useRouter } from 'next/navigation';
import { useUiState } from '../../contexts/AppProviders';
import { useApiCache } from '../../hooks/useApiCache';
import { keys, isApplications } from '../../lib/cache-keys';

export default function PrepareApplication({
  id,
  token,
}: {
  id: string;
  token: string;
}) {
  const router = useRouter();
  const api = useApiCache();
  const [busy, setBusy] = useUiState('prepare:' + id + ':busy', false);
  const [error, setError] = useUiState('prepare:' + id + ':error', '');
  async function create() {
    setBusy(true);
    setError('');
    try {
      const result = await api.request<{ application: { id: string } }>(
        keys.applications,
        { method: 'POST', body: JSON.stringify({ jobPostingId: id }) }
      );
      await api.invalidate(isApplications);
      api.signal.throwIfAborted();
      router.push('/applications/' + encodeURIComponent(result.application.id));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="application-create">
      <button
        className="button-primary"
        disabled={!token || busy}
        onClick={() => void create()}
      >
        {busy ? 'Opening…' : 'Prepare application'}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
