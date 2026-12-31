'use client';

import { useUiState, useSession } from '../../contexts/AppProviders';
import { ApiError, useApiCache, useCached } from '../../hooks/useApiCache';
import { useJobPolling } from '../../hooks/useJobPolling';
import { isJobPending } from '@applypilot/discovery/background-job-status';
import type { FormWorkspace } from '@applypilot/discovery/form-inspection-service';
import { keys } from '../../lib/cache-keys';
import PersistentDetails from '../PersistentDetails';
import { ConfirmButton } from '../ConfirmationDialog';
import type { ApplicationDetail } from '@applypilot/discovery/application-service';
import type {
  CoverLetterAction,
  CoverLetterProposal,
  CoverLetterSnapshot,
} from '@applypilot/discovery/cover-letter';

type State = ApplicationDetail['review']['coverLetter'];
type Edit = { id: string; revision: number; text: string };
const MAX = 6000;

export default function CoverLetterEditor({
  id,
  state,
  editable,
  resumeApproved,
  stale,
}: {
  id: string;
  state?: State;
  editable: boolean;
  resumeApproved: boolean;
  stale: boolean;
}) {
  const api = useApiCache();
  const { ui, token } = useSession();
  const key = keys.application(id);
  const formKey = keys.formInspection(id);
  const form = useCached<FormWorkspace>(formKey);
  const prefix = key + ':cover-letter';
  const [busy, setBusy] = useUiState(prefix + ':busy', false);
  const [message, setMessage] = useUiState(prefix + ':message', '');
  const [edit, setEdit] = useUiState<Edit | null>(prefix + ':edit', null);
  const [ack, setAck] = useUiState(prefix + ':ack', '');
  const draft = state?.draft;
  const current = !!state?.current;
  const pending =
    draft?.generationStatus === 'QUEUED' ||
    draft?.generationStatus === 'RUNNING';
  const retryable =
    !!draft?.model && !draft.approvedAt && !draft.text.trim() && !pending;
  const failed = draft?.generationStatus === 'FAILED' || retryable;
  const generationRunId = draft?.generationRunId;
  const approved = !!state?.approved;
  const conflict =
    !!edit &&
    !!draft &&
    (edit.id !== draft.id || edit.revision !== draft.revision);
  const text = edit?.text ?? draft?.text ?? '';
  const acknowledgement = draft
    ? JSON.stringify([draft.id, draft.revision, text])
    : '';
  const disabled = !token || busy || !editable || stale;
  const canEdit =
    !disabled && !pending && current && !draft?.approvedAt && !conflict;
  const proposal = draft?.proposal as CoverLetterProposal | null | undefined;
  const evidence = draft?.snapshot as CoverLetterSnapshot | undefined;

  const polling = useJobPolling({
    enabled: !!pending && !busy,
    runId: generationRunId,
    statusUrl: keys.backgroundStatus(id, 'cover-letter'),
    onSettled: async (_status, signal) => {
      const next = await api.load<ApplicationDetail>(key, () =>
        api.request(key, { signal })
      );
      const saved = next.review.coverLetter?.draft;
      if (
        saved?.generationRunId === generationRunId &&
        isJobPending(saved?.generationStatus)
      )
        return false;
      setMessage(
        saved?.generationStatus === 'COMPLETED'
          ? 'Draft prepared. Review the text and supporting evidence.'
          : ''
      );
      await api.invalidate((k) => k === keys.applications || k === formKey);
      // The terminal workspace is already saved. A secondary mapping refresh
      // failure must not repeat the full application read.
      if (form && !isJobPending(form.value.inspection?.status)) {
        try {
          await api.load(formKey);
        } catch {
          setMessage(
            'Draft status refreshed. Refresh inspection to update mappings.'
          );
        }
      }
      return true;
    },
  });
  const displayStatus = polling.progress?.status ?? draft?.generationStatus;

  async function act(action: CoverLetterAction) {
    if (ui.read(prefix + ':busy', false)) return;
    setBusy(true);
    setMessage('');
    try {
      const next = await api.request<ApplicationDetail>(key + '/cover-letter', {
        method: 'POST',
        body: JSON.stringify(action),
      });
      await api.write(key, next);
      await api.invalidate((k) => k === keys.applications || k === formKey);
      setEdit(null);
      setAck('');
      if (
        form &&
        !isJobPending(next.review.coverLetter?.draft?.generationStatus) &&
        !isJobPending(form.value.inspection?.status)
      ) {
        try {
          await api.load(formKey);
        } catch {
          setMessage('Saved. Refresh inspection to update mappings.');
          return;
        }
      }
      setMessage(
        action.action === 'generate' || action.action === 'retry'
          ? 'Generation requested. The worker will prepare the draft.'
          : 'Saved.'
      );
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409)
        await api.invalidate(
          (k) => k === key || k === formKey || k === keys.applications
        );
      if (
        action.action === 'generate' ||
        action.action === 'retry' ||
        action.action === 'recover'
      ) {
        try {
          await api.load<ApplicationDetail>(key);
        } catch {
          /* explicit refresh remains available */
        }
      }
      setMessage(String(cause));
      throw cause;
    } finally {
      setBusy(false);
    }
  }
  const run = (action: CoverLetterAction) => void act(action).catch(() => {});
  const identity = draft
    ? { draftId: draft.id, revision: draft.revision }
    : null;
  async function exportLetter(copy = false) {
    if (!approved || !draft || stale || ui.read(prefix + ':busy', false))
      return;
    setBusy(true);
    setMessage('');
    try {
      const next = await api.load<ApplicationDetail>(key);
      api.signal.throwIfAborted();
      const saved = next.review.coverLetter;
      if (
        !saved.approved ||
        !saved.draft ||
        saved.draft.id !== draft.id ||
        saved.draft.revision !== draft.revision
      )
        throw new Error(
          'Cover letter changed. Review the current saved letter before exporting.'
        );
      if (copy) {
        await navigator.clipboard.writeText(saved.draft.text);
        setMessage('Copied.');
        return;
      }
      const url = URL.createObjectURL(
        new Blob([saved.draft.text], { type: 'text/plain;charset=utf-8' })
      );
      const anchor = document.createElement('a');
      anchor.href = url;
      const job = next.application.jobPosting;
      const baseFilename =
        `cover-letter-${job.company}-${job.title}.txt`.replace(
          /[<>:"/\\|?*]/g,
          '-'
        );
      anchor.download = Array.from(baseFilename, (char) =>
        char.charCodeAt(0) < 32 ? '-' : char
      ).join('');
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage('Approved cover letter exported.');
    } catch (cause) {
      setMessage(String(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PersistentDetails stateKey={prefix}>
      <summary>
        Cover letter{' '}
        {draft && (
          <span
            className={'chip ' + (approved ? 'chip-success' : 'chip-warning')}
          >
            {pending
              ? displayStatus === 'QUEUED'
                ? 'Queued'
                : 'Generating'
              : !current
                ? 'Stale'
                : approved
                  ? 'Approved'
                  : failed
                    ? 'Generation failed'
                    : 'Draft'}
          </span>
        )}
      </summary>
      <p className="muted">
        Optional. Prepare a job-specific cover letter using your current
        approved tailored resume and saved career evidence, or write your own.
        Nothing is sent to the employer.
      </p>
      {stale && (
        <p className="notice notice-warning">
          Workspace inputs may be outdated. Refresh the workspace before editing
          or exporting.
        </p>
      )}
      {busy ? (
        <p role="status">Working on cover letter…</p>
      ) : (
        message && <p role="status">{message}</p>
      )}
      {polling.error && (
        <p role="alert">
          Could not refresh cover letter progress: {polling.error}
        </p>
      )}
      {pending && (
        <div className="notice" role="status">
          <strong>
            {displayStatus === 'QUEUED'
              ? 'Waiting for the worker…'
              : 'Generating cover letter…'}
          </strong>
          <p>
            AI generation runs in the background. You can navigate away and
            return to this workspace.
          </p>
          <button
            disabled={disabled}
            onClick={() => run({ action: 'recover', ...identity! })}
          >
            Recover interrupted generation
          </button>
        </div>
      )}
      {!pending && failed && (
        <div className="notice notice-warning" role="alert">
          <strong>No cover letter was generated.</strong>
          <p>
            {draft?.generationError ??
              'The previous generation did not produce usable text. Retry generation or write your letter manually.'}
          </p>
          {proposal?.warnings.map((warning, i) => (
            <p className="small" key={i}>
              {warning}
            </p>
          ))}
          {retryable && (
            <ConfirmButton
              triggerLabel="Retry generation (AI)"
              title="Retry cover letter generation?"
              confirmLabel="Generate draft"
              pendingLabel="Queueing…"
              variant="default"
              disabled={disabled || !resumeApproved || !!edit}
              action={() =>
                act({ action: 'retry', ...identity!, acknowledge: true })
              }
            >
              <p>
                Send the current job, resume body and career evidence to OpenAI
                again. This may incur additional API charges. Your empty failed
                draft will be replaced.
              </p>
            </ConfirmButton>
          )}
        </div>
      )}
      {!pending && !failed && !!proposal?.warnings.length && (
        <p className="notice notice-warning">
          Some generated paragraphs were omitted because they did not pass
          evidence validation. Review the remaining draft and supporting
          evidence; edit it as needed before approving.
        </p>
      )}
      {!draft ? (
        <>
          {edit && (
            <div className="notice notice-warning">
              <p>
                The saved letter was removed elsewhere. Your unsaved text is
                preserved; copy it before starting another draft.
              </p>
              <textarea
                aria-label="Recovered unsaved cover letter"
                rows={6}
                readOnly
                value={edit.text}
              />
              <button
                onClick={() => {
                  setEdit(null);
                  setAck('');
                }}
              >
                Discard recovered text
              </button>
            </div>
          )}
          {!resumeApproved && (
            <p className="notice">Approve the current tailored resume first.</p>
          )}
          <div className="actions">
            <ConfirmButton
              triggerLabel="Generate cover letter (AI)"
              triggerClassName="button-primary"
              title="Generate cover letter?"
              confirmLabel="Generate draft"
              pendingLabel="Queueing…"
              variant="default"
              disabled={disabled || !resumeApproved || !!edit}
              action={() => act({ action: 'generate', acknowledge: true })}
            >
              <p>
                The job description, approved resume body and saved career
                evidence will be sent to OpenAI. This may incur API charges.
                Contact header fields are omitted, but information in your
                free-text records may be included. The generated letter must be
                reviewed before use.
              </p>
            </ConfirmButton>
            <button
              disabled={disabled || !resumeApproved || !!edit}
              onClick={() => run({ action: 'manual' })}
            >
              Write manually
            </button>
          </div>
        </>
      ) : (
        <>
          {!current && (
            <p className="notice notice-warning">
              The job, selected resume or career evidence changed. Copy any text
              you want to keep, then remove this stale letter and prepare a new
              one. It cannot be approved or mapped in its current state.
            </p>
          )}
          {conflict && (
            <p className="notice notice-warning">
              The saved letter changed while you were editing. Your unsaved text
              is preserved below. Copy anything you need, then{' '}
              <button
                onClick={() => {
                  setEdit(null);
                  setAck('');
                }}
              >
                Use saved letter
              </button>
              .
            </p>
          )}
          {!pending && (
            <>
              <label className="stacked-field">
                Cover letter text
                <textarea
                  className="cover-letter-editor"
                  rows={14}
                  value={text}
                  maxLength={MAX}
                  readOnly={!canEdit}
                  onChange={(e) => {
                    setEdit({
                      id: draft.id,
                      revision: draft.revision,
                      text: e.target.value,
                    });
                    setAck('');
                  }}
                />
              </label>
              <p className="muted small">
                {text.length.toLocaleString()} / {MAX.toLocaleString()}{' '}
                characters ·{' '}
                {draft.model ? 'AI-generated starting draft' : 'Manual draft'}
                {edit && !conflict && text !== draft.text
                  ? ' · Unsaved changes'
                  : ''}
              </p>
              {proposal && (
                <PersistentDetails stateKey={prefix + ':evidence'}>
                  <summary>Generation evidence and warnings</summary>
                  <p className="muted small">
                    Evidence supports the original AI proposal, not your
                    subsequent edits. Verify each claim yourself.
                  </p>
                  {proposal.warnings.map((warning, i) => (
                    <p key={i} className="notice notice-warning">
                      {warning}
                    </p>
                  ))}
                  {proposal.gaps.map((gap, i) => (
                    <p key={i} className="small">
                      Evidence gap: {gap}
                    </p>
                  ))}
                  {proposal.segments.map((paragraph, i) => (
                    <div className="record-item" key={i}>
                      <p>{paragraph.text}</p>
                      <ul>
                        {paragraph.citations.map((citation, j) => {
                          const fact = evidence?.facts.find(
                            (f) => f.id === citation.factId
                          );
                          return (
                            <li key={j}>
                              <strong>{fact?.label ?? citation.factId}</strong>{' '}
                              — {citation.quote}{' '}
                              <span className="muted small">
                                ({fact?.source ?? 'Saved fact'})
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </PersistentDetails>
              )}
              {current && !draft.approvedAt && (
                <>
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={ack === acknowledgement}
                      disabled={!canEdit || !text.trim()}
                      onChange={(e) =>
                        setAck(e.target.checked ? acknowledgement : '')
                      }
                    />
                    I reviewed this exact letter and confirm all claims are
                    accurate.
                  </label>
                  <div className="actions">
                    <button
                      disabled={!canEdit || text === draft.text}
                      onClick={() =>
                        run({ action: 'save', ...identity!, text })
                      }
                    >
                      Save cover letter
                    </button>
                    <button
                      className="button-primary"
                      disabled={
                        !canEdit || !text.trim() || ack !== acknowledgement
                      }
                      onClick={() =>
                        run({
                          action: 'approve',
                          ...identity!,
                          text,
                          acknowledge: true,
                        })
                      }
                    >
                      Approve cover letter
                    </button>
                  </div>
                </>
              )}
              <div className="actions">
                {approved && (
                  <>
                    <button
                      disabled={stale || busy}
                      onClick={() => void exportLetter(true)}
                    >
                      Copy approved cover letter
                    </button>
                    <button
                      disabled={stale || busy}
                      onClick={() => void exportLetter()}
                    >
                      Download .txt
                    </button>
                    <button
                      disabled={disabled}
                      onClick={() => run({ action: 'reopen', ...identity! })}
                    >
                      Reopen cover letter
                    </button>
                  </>
                )}
                <ConfirmButton
                  triggerLabel="Remove cover letter"
                  title="Remove cover letter?"
                  confirmLabel="Remove letter"
                  disabled={disabled}
                  action={() =>
                    act({ action: 'discard', ...identity!, acknowledge: true })
                  }
                >
                  <p>
                    This removes the current draft, including unsaved edits.
                    Previously approved application package versions remain
                    intact. You can start a new letter or leave it out.
                  </p>
                </ConfirmButton>
              </div>
            </>
          )}
        </>
      )}
    </PersistentDetails>
  );
}
