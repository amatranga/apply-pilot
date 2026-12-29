'use client';

import type { ImportPreview } from '@applypilot/discovery/imports/import-service';
import type { ReviewedJobImport } from '@applypilot/discovery/imports/import-schema';
import { useUiState } from '../../contexts/AppProviders';
import { ApiError, useApiCache } from '../../hooks/useApiCache';
import JobImportPreview from './JobImportPreview';

export type ImportedJob = {
  jobId: string;
  created: boolean;
  updated: boolean;
  evaluationQueued: boolean;
};
type Resolution =
  { action: 'create' } | { action: 'link' | 'update'; jobId: string };

export default function JobImportForm({
  token,
  onImported,
}: {
  token: string;
  onImported: (result: ImportedJob) => Promise<void>;
}) {
  const [open, setOpen] = useUiState('import:open', false);
  const [url, setUrl] = useUiState('import:url', '');
  const [description, setDescription] = useUiState('import:description', '');
  const [retrieve, setRetrieve] = useUiState('import:retrieve', false);
  const [preview, setPreview] = useUiState<ImportPreview | null>(
    'import:preview',
    null
  );
  const [draft, setDraft] = useUiState<ReviewedJobImport | null>(
    'import:draft',
    null
  );
  const [resolution, setResolution] = useUiState<Resolution | null>(
    'import:resolution',
    null
  );
  const [busy, setBusy] = useUiState('import:busy', false);
  const [message, setMessage] = useUiState('import:message', '');
  const [error, setError] = useUiState('import:error', '');
  const api = useApiCache();
  const dirty =
    !!draft &&
    !!preview &&
    JSON.stringify(draft) !== JSON.stringify(preview.draft);

  function accept(value: ImportPreview) {
    setPreview(value);
    setDraft(value.draft);
    setResolution(value.duplicates.length ? null : { action: 'create' });
  }
  function reset() {
    setUrl('');
    setDescription('');
    setRetrieve(false);
    setPreview(null);
    setDraft(null);
    setResolution(null);
    setError('');
    setOpen(false);
  }
  async function requestPreview(initial: boolean) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const value = await api.request<ImportPreview>(
        '/api/jobs/import/preview',
        {
          method: 'POST',
          body: JSON.stringify(
            initial
              ? {
                  mode: 'initial',
                  input: {
                    sourceUrl: url.trim() || null,
                    description,
                    retrieveUrl:
                      retrieve || (!!url.trim() && !description.trim()),
                  },
                }
              : {
                  mode: 'review',
                  review: { draft, original: preview?.original },
                }
          ),
        }
      );
      accept(value);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function confirm() {
    if (!preview || !draft || dirty || !preview.valid || !resolution) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await api.request<ImportedJob>(
        '/api/jobs/import/confirm',
        {
          method: 'POST',
          body: JSON.stringify({
            draft,
            original: preview.original,
            fingerprint: preview.fingerprint,
            resolution,
          }),
        }
      );
      reset();
      setMessage(
        (result.created
          ? 'Job imported.'
          : result.updated
            ? 'Existing job updated.'
            : 'Manual source linked to existing job.') +
          (result.evaluationQueued
            ? ' Evaluation queued.'
            : ' Evaluation will reconcile when the worker is available.')
      );
      try {
        await onImported(result);
      } catch {
        setMessage((m) => m + ' Refresh jobs to see the saved posting.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      if (e instanceof ApiError && e.status === 409) {
        try {
          const value = await api.request<ImportPreview>(
            '/api/jobs/import/preview',
            {
              method: 'POST',
              body: JSON.stringify({
                mode: 'review',
                review: { draft, original: preview.original },
              }),
            }
          );
          accept(value);
        } catch {
          /* Keep reviewed draft for manual retry. */
        }
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="import-workflow">
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      {open && (
        <section className="import-panel" aria-label="Job import">
          <div className="section-heading">
            <h3>{preview ? 'Review job import' : 'Add a job'}</h3>
            <span className="muted small">
              {preview ? 'Step 2 of 2' : 'Step 1 of 2'}
            </span>
          </div>
          {error && (
            <p className="notice notice-danger" role="alert">
              {error}
            </p>
          )}
          {!preview ? (
            <>
              <p className="muted">
                Paste a job description, a posting link, or both. No AI requests
                are made during import.
              </p>
              <fieldset disabled={busy || !token} className="import-fields">
                <label>
                  Job posting URL
                  <input
                    type="url"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://company.com/careers/jobs/123"
                    maxLength={8000}
                  />
                </label>
                <label>
                  Job description
                  <textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    rows={7}
                    placeholder="Paste the complete description here…"
                    maxLength={100000}
                  />
                </label>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={retrieve || (!!url.trim() && !description.trim())}
                    disabled={!url.trim() || !description.trim()}
                    onChange={(e) => setRetrieve(e.target.checked)}
                  />{' '}
                  Retrieve job details from the URL
                </label>
                <p className="muted small">
                  When a description is provided, retrieval is optional.
                  Login-protected and unsupported pages require pasted text.
                </p>
              </fieldset>
              <div className="actions">
                <button disabled={busy} onClick={reset}>
                  Cancel import
                </button>
                <button
                  className="button-primary"
                  disabled={
                    busy || !token || (!url.trim() && !description.trim())
                  }
                  onClick={() => void requestPreview(true)}
                >
                  {busy ? 'Preparing preview…' : 'Preview import'}
                </button>
              </div>
            </>
          ) : (
            draft && (
              <JobImportPreview
                preview={preview}
                draft={draft}
                onChange={setDraft}
                dirty={dirty}
                disabled={busy || !token}
                resolution={resolution}
                onResolution={setResolution}
                onRevalidate={() => void requestPreview(false)}
                onConfirm={() => void confirm()}
                onCancel={reset}
                onBack={() => {
                  setUrl(draft.sourceUrl ?? '');
                  setDescription(draft.description);
                  setPreview(null);
                  setDraft(null);
                  setResolution(null);
                  setError('');
                }}
              />
            )
          )}
        </section>
      )}
    </div>
  );
}
