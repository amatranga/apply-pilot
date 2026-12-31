'use client';

import { useUiState, useSession } from '../../contexts/AppProviders';
import { useApiCache, useCached } from '../../hooks/useApiCache';
import { useJobPolling } from '../../hooks/useJobPolling';
import { isJobPending } from '@applypilot/discovery/background-job-status';
import { keys } from '../../lib/cache-keys';
import type {
  FormWorkspace,
  QuestionLink,
} from '@applypilot/discovery/form-inspection-service';
import {
  questionLabel,
  isCoverLetterField,
  isApprovedAnswerAwaitingControl,
  preparationMappingStatus,
  summarizeMappingPreparation,
  type FieldMapping,
  type FieldOverride,
  type FormField,
  type Overrides,
} from '@applypilot/discovery/form-mapping';
import { ConfirmButton } from '../ConfirmationDialog';
import {
  classifyApplicationQuestion,
  isManualOnlyQuestion,
} from '@applypilot/discovery/application-question-policy';
import PersistentDetails from '../PersistentDetails';

type Draft = { runId: string; revision: number; overrides: Overrides };
const stateLabel = (value: string) =>
  value
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/^./, (s) => s.toUpperCase());
const statusClass = (value: string) =>
  value === 'MAPPED' || value === 'COMPLETED'
    ? 'chip-success'
    : value === 'FAILED'
      ? 'chip-danger'
      : value === 'SKIPPED'
        ? ''
        : 'chip-warning';
function displayValues(field: FormField, values: string[]) {
  return values
    .map(
      (value) => field.options.find((o) => o.value === value)?.label ?? value
    )
    .join(', ');
}
function MappingRow({
  field,
  mapping,
  override,
  change,
  disabled,
  link,
  importQuestion,
  reviewQuestion,
}: {
  field: FormField;
  mapping?: FieldMapping;
  override?: FieldOverride;
  change: (next?: FieldOverride) => void;
  disabled: boolean;
  link?: QuestionLink;
  importQuestion: (narrative?: boolean) => void;
  reviewQuestion: (questionId: string) => void;
}) {
  const manualOnly =
    field.manualOnly ||
    isManualOnlyQuestion(field.label) ||
    mapping?.status === 'MANUAL_ONLY';
  const approvedUnverified = isApprovedAnswerAwaitingControl(mapping);
  const displayStatus = mapping ? preparationMappingStatus(mapping) : undefined;
  const approvedAnswer =
    displayStatus === 'MAPPED' && mapping?.source === 'ANSWER';
  const compensation =
    classifyApplicationQuestion(field.label) === 'COMPENSATION';
  const coverLetter = isCoverLetterField(field);
  const manual =
    !manualOnly && !compensation && !coverLetter && override?.mode === 'manual';
  const values = manual ? override.values : [''];
  const choices = [
    'SELECT',
    'MULTI_SELECT',
    'RADIO',
    'CHECKBOX_GROUP',
  ].includes(field.kind);
  const multi = ['MULTI_SELECT', 'CHECKBOX_GROUP'].includes(field.kind);
  const supported =
    !manualOnly &&
    !compensation &&
    !coverLetter &&
    !['FILE', 'UNSUPPORTED'].includes(field.kind) &&
    !field.optionsTruncated &&
    !field.optionsUnknown;
  return (
    <article className="form-mapping-row">
      <div>
        <div className="section-heading">
          <strong>
            {questionLabel(field.label)}
            {field.required ? ' *' : ''}
          </strong>
          {manualOnly ? (
            <span className="chip">Manual only</span>
          ) : (
            displayStatus && (
              <span className={'chip ' + statusClass(displayStatus)}>
                {stateLabel(displayStatus)}
              </span>
            )
          )}
        </div>
        <p className="muted small">
          {stateLabel(field.kind)} · {field.required ? 'Required' : 'Optional'}
          {field.existing ? ' · Existing/default value present' : ''}
        </p>
        {!manualOnly &&
          field.selected.length > 0 &&
          field.kind !== 'CHECKBOX' && (
            <p className="small">
              Observed default: {displayValues(field, field.selected)}
            </p>
          )}
        {!manualOnly && !!field.optionsUnknown && (
          <p className="small muted">
            Options unknown — inspect on employer site.
          </p>
        )}
        {!manualOnly && !!field.options.length && (
          <details className="form-options">
            <summary>
              {field.options.length} available option(s)
              {field.optionsTruncated ? ' (partial)' : ''}
            </summary>
            <ul>
              {field.options.map((o, i) => (
                <li key={i}>{o.label || '(unnamed option)'}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
      <div className="form-mapping-source">
        {manualOnly ? (
          <p className="small muted">
            {field.required
              ? 'Required. Complete directly on the employer site.'
              : 'Optional. Left untouched; no answer collected.'}
          </p>
        ) : (
          mapping && (
            <>
              {mapping.answerSuggestion && (
                <div
                  className={
                    approvedUnverified
                      ? 'approved-mapping-answer'
                      : 'notice notice-warning'
                  }
                >
                  <strong>
                    {mapping.answerSuggestion.source === 'ANSWER'
                      ? 'Approved answer'
                      : 'Suggested answer'}
                    : {mapping.answerSuggestion.text}
                  </strong>
                  <p>
                    Source: {stateLabel(mapping.answerSuggestion.source)}.{' '}
                    {approvedUnverified
                      ? 'Control unverified — verify before filling.'
                      : mapping.values.length
                        ? 'Review before filling.'
                        : 'Not a verified field mapping.'}
                  </p>
                </div>
              )}
              {mapping.values.length > 0 && !mapping.answerSuggestion && (
                <p className="mapping-value">
                  {mapping.source === 'COVER_LETTER' && field.kind !== 'FILE'
                    ? 'Approved cover letter (' +
                      mapping.values[0].length.toLocaleString() +
                      ' characters)'
                    : displayValues(field, mapping.values)}
                </p>
              )}
              {mapping.suggestion && (
                <div className="notice notice-warning">
                  <strong>
                    {mapping.suggestion.amount !== null
                      ? `Suggested: ${mapping.suggestion.amount.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })}/year`
                      : 'Compensation needs review'}
                  </strong>
                  <p>{mapping.suggestion.message}</p>
                </div>
              )}
              <p className="small muted">
                {mapping.source ? stateLabel(mapping.source) + ' · ' : ''}
                {mapping.message}
              </p>
            </>
          )
        )}
      </div>
      <div className="form-mapping-edit">
        {!manualOnly && link && (
          <div className="actions">
            {link.ambiguous ? (
              <p className="notice notice-warning">
                Multiple recorded questions match. Review duplicates in
                Application answers.
              </p>
            ) : link.questionId ? (
              <button
                disabled={disabled}
                onClick={() => reviewQuestion(link.questionId!)}
              >
                {approvedAnswer ? 'View approved answer' : 'Review answer'}
              </button>
            ) : (
              <>
                <button disabled={disabled} onClick={() => importQuestion()}>
                  Import question
                </button>
                {link.canUseAI && (
                  <button
                    disabled={disabled}
                    onClick={() => importQuestion(true)}
                  >
                    Import as career narrative
                  </button>
                )}
              </>
            )}
          </div>
        )}
        {manualOnly ? null : compensation ? (
          <p className="small muted">
            {approvedAnswer
              ? 'Approved in Application answers.'
              : 'Review and approve in Application answers.'}
          </p>
        ) : (
          <>
            <label className="stacked-field">
              Mapping for {field.label}
              <select
                disabled={disabled}
                value={
                  coverLetter && override?.mode === 'manual'
                    ? 'auto'
                    : (override?.mode ?? 'auto')
                }
                onChange={(e) => {
                  if (e.target.value === 'auto') change();
                  else if (e.target.value === 'skip') change({ mode: 'skip' });
                  else
                    change({
                      mode: 'manual',
                      values: mapping?.values.length
                        ? [...mapping.values]
                        : multi
                          ? []
                          : [''],
                    });
                }}
              >
                <option value="auto">Use suggested mapping</option>
                {supported && <option value="manual">Enter manually</option>}
                <option value="skip">Skip field</option>
              </select>
            </label>
            {manual && supported && (
              <label className="stacked-field">
                Value for {field.label}
                {choices ? (
                  <select
                    disabled={disabled}
                    multiple={multi}
                    value={multi ? values : (values[0] ?? '')}
                    onChange={(e) =>
                      change({
                        mode: 'manual',
                        values: multi
                          ? Array.from(e.currentTarget.selectedOptions).map(
                              (o) => o.value
                            )
                          : [e.currentTarget.value],
                      })
                    }
                  >
                    {!multi && <option value="">Select an option</option>}
                    {field.options
                      .filter((o) => o.value)
                      .map((o, i) => (
                        <option key={i} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                  </select>
                ) : field.kind === 'CHECKBOX' ? (
                  <select
                    disabled={disabled}
                    value={values[0] ?? ''}
                    onChange={(e) =>
                      change({ mode: 'manual', values: [e.target.value] })
                    }
                  >
                    <option value="">Select a value</option>
                    <option value="true">Checked</option>
                    <option value="false">Unchecked</option>
                  </select>
                ) : field.kind === 'TEXTAREA' ? (
                  <textarea
                    disabled={disabled}
                    rows={3}
                    maxLength={Math.min(10000, field.maxLength ?? 10000)}
                    value={values[0] ?? ''}
                    onChange={(e) =>
                      change({ mode: 'manual', values: [e.target.value] })
                    }
                  />
                ) : (
                  <input
                    disabled={disabled}
                    maxLength={Math.min(10000, field.maxLength ?? 10000)}
                    value={values[0] ?? ''}
                    onChange={(e) =>
                      change({ mode: 'manual', values: [e.target.value] })
                    }
                  />
                )}
              </label>
            )}
          </>
        )}
      </div>
    </article>
  );
}

export default function ApplicationFormInspection({
  id,
  token,
  jobUrl,
  jobPostingId,
  editable,
}: {
  id: string;
  token: string;
  jobUrl: string | null;
  jobPostingId: string;
  editable: boolean;
}) {
  const key = keys.formInspection(id);
  const api = useApiCache();
  const { ui } = useSession();
  const cached = useCached<FormWorkspace>(key);
  const data = cached?.value;
  const inspection = data?.inspection;
  const [urlDraft, setUrlDraft] = useUiState<string | null>(key + ':url', null);
  const [draft, setDraft] = useUiState<Draft | null>(key + ':draft', null);
  const [busy, setBusy] = useUiState(key + ':busy', false);
  const [message, setMessage] = useUiState(key + ':message', '');
  const [error, setError] = useUiState(key + ':error', '');
  const url = urlDraft ?? inspection?.requestedUrl ?? jobUrl ?? '';
  const pending =
    inspection?.status === 'QUEUED' || inspection?.status === 'RUNNING';
  const result = inspection?.result;
  const links = data?.questionLinks ?? [];
  const available = links.filter(
    (l) => !l.questionId && !l.ambiguous && overridesNotSkipped(l.fieldId)
  );
  function overridesNotSkipped(fieldId: string) {
    return (
      data?.overrides[fieldId]?.mode !== 'skip' ||
      result?.fields.find((f) => f.id === fieldId)?.required === true
    );
  }
  const requiredImports = available.filter(
    (l) => result?.fields.find((f) => f.id === l.fieldId)?.required
  );
  const stale =
    !!cached?.stale ||
    !!inspection?.stale ||
    (!!inspection?.inspectedAt &&
      Date.now() - Date.parse(inspection.inspectedAt) > 24 * 60 * 60 * 1000);
  const draftConflict =
    !!draft &&
    (draft.runId !== inspection?.runId ||
      draft.revision !== inspection?.revision);
  const overrides = draft?.overrides ?? data?.overrides ?? {};
  const canEdit = editable && (data?.canEdit ?? true) && !!token;
  const disableMappings =
    !canEdit || busy || !!pending || !result || !!stale || draftConflict;
  const counts = summarizeMappingPreparation(
    result?.fields ?? [],
    data?.mappings ?? []
  );

  async function load() {
    if (ui.read(key + ':busy', false)) return;
    setBusy(true);
    setError('');
    try {
      const next = await api.load<FormWorkspace>(key);
      if (!['QUEUED', 'RUNNING'].includes(next.inspection?.status ?? ''))
        setMessage('Inspection refreshed.');
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function action(body: unknown, success: string, clearDraft = false) {
    if (ui.read(key + ':busy', false)) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const value = await api.request<
        FormWorkspace & { imported?: { created: number; reused: number } }
      >(key, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      await api.write(key, value);
      if (clearDraft) setDraft(null);
      if (value.imported) {
        setMessage(
          `${value.imported.created} question(s) imported; ${value.imported.reused} already recorded. No AI request was made.`
        );
        await api.invalidate(
          (k) =>
            k === keys.answers(jobPostingId) ||
            k === keys.application(id) ||
            k === keys.applications
        );
        // These are local DB reads, triggered only by the explicit mutation.
        const refreshed = await Promise.allSettled([
          api.load(keys.answers(jobPostingId)),
          api.load(keys.application(id)),
        ]);
        ui.write('details:' + keys.answers(jobPostingId), false, true);
        if (refreshed.some((r) => r.status === 'rejected'))
          setError(
            'Questions saved. Refresh Application answers or workspace to see current data.'
          );
      } else if (
        (body as { action?: string }).action === 'inspect' &&
        value.inspection?.status === 'COMPLETED'
      ) {
        setMessage('Inspection completed.');
      } else setMessage(success);
    } catch (e) {
      setError(String(e));
      await api.invalidate((k) => k === key).catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  const polling = useJobPolling({
    enabled: !!pending && !busy,
    runId: inspection?.runId,
    statusUrl: keys.backgroundStatus(id, 'form'),
    onSettled: async (_status, signal) => {
      const next = await api.load<FormWorkspace>(key, () =>
        api.request(key, { signal })
      );
      if (
        next.inspection?.runId === inspection?.runId &&
        isJobPending(next.inspection?.status)
      )
        return false;
      setMessage(
        next.inspection?.status === 'COMPLETED' ? 'Inspection completed.' : ''
      );
      return true;
    },
  });
  const displayStatus = polling.progress?.status ?? inspection?.status;
  function importQuestions(fieldIds: string[], narrative = false) {
    if (!inspection || !fieldIds.length || disableMappings) return;
    return action(
      {
        action: 'import-questions',
        runId: inspection.runId,
        revision: inspection.revision,
        fieldIds,
        narrative,
      },
      ''
    );
  }
  async function reviewQuestion(questionId: string) {
    if (ui.read(key + ':busy', false)) return;
    setBusy(true);
    setError('');
    try {
      await api.load(keys.answers(jobPostingId));
      ui.write('details:' + keys.answers(jobPostingId), false, true);
      ui.write(
        'details:' + keys.answers(jobPostingId) + ':question:' + questionId,
        true,
        true
      );
      setTimeout(
        () =>
          document
            .getElementById('application-answer-' + questionId)
            ?.scrollIntoView({ block: 'center', behavior: 'smooth' }),
        50
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  function update(fieldId: string, next?: FieldOverride) {
    if (
      !inspection ||
      result?.fields.some(
        (f) =>
          f.id === fieldId && (f.manualOnly || isManualOnlyQuestion(f.label))
      )
    )
      return;
    const updated = { ...overrides };
    if (next) updated[fieldId] = next;
    else delete updated[fieldId];
    setDraft({
      runId: inspection.runId,
      revision: inspection.revision,
      overrides: updated,
    });
  }
  return (
    <section
      className="panel form-inspection"
      aria-label="Application form inspection"
    >
      <div className="section-heading">
        <h2>Application form inspection</h2>
        <button disabled={!token || busy} onClick={() => void load()}>
          {cached ? 'Refresh inspection' : 'Load inspection'}
        </button>
      </div>
      <p className="muted">
        Read the public application form and review candidate field mappings.
        Nothing is filled, uploaded, or submitted.
      </p>
      {editable && (
        <div className="form-inspection-input">
          <label className="stacked-field">
            Application form URL
            <input
              type="url"
              value={url}
              disabled={busy || !!pending}
              placeholder="https://…"
              onChange={(e) => setUrlDraft(e.target.value)}
            />
          </label>
          <ConfirmButton
            triggerLabel={
              inspection ? 'Inspect form again' : 'Inspect application form'
            }
            title="Inspect application form?"
            confirmLabel="Inspect form"
            pendingLabel="Queueing…"
            variant="default"
            disabled={!canEdit || busy || !!pending || !url.trim()}
            action={() =>
              action(
                { action: 'inspect', url, acknowledge: true },
                'Inspection requested. Waiting for the worker.',
                true
              )
            }
          >
            <p>
              Open the public application URL in an isolated, read-only browser.
              No candidate information will be sent to it.
            </p>
            {inspection && (
              <p className="muted small">
                If the form changes, previously saved overrides will be cleared.
                Unsaved changes will be discarded when a new inspection is
                queued.
              </p>
            )}
          </ConfirmButton>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {polling.error && (
        <p role="alert">Unable to refresh inspection: {polling.error}</p>
      )}
      {pending ? (
        <p role="status">
          {displayStatus === 'QUEUED'
            ? 'Inspection requested. Waiting for the worker.'
            : 'Inspection running.'}
        </p>
      ) : (
        message &&
        message !== 'Inspection requested. Waiting for the worker.' && (
          <p role="status">{message}</p>
        )
      )}
      {inspection && (
        <>
          <div className="form-inspection-status">
            <span
              className={
                'chip ' + statusClass(displayStatus ?? inspection.status)
              }
            >
              {stateLabel(displayStatus ?? inspection.status)}
            </span>
            {result && (
              <span className="chip">{stateLabel(result.provider)}</span>
            )}
            {inspection.inspectedAt && (
              <span className="small muted">
                Inspected {new Date(inspection.inspectedAt).toLocaleString()}
              </span>
            )}
            {pending && (
              <button
                disabled={busy}
                onClick={() =>
                  void action(
                    { action: 'recover' },
                    'Interrupted inspection recovered.'
                  )
                }
              >
                Recover interrupted inspection
              </button>
            )}
          </div>
          {inspection.error && (
            <p className="notice notice-danger">{inspection.error}</p>
          )}
          {stale && result && (
            <p className="notice notice-warning">
              Inspection or candidate data may be outdated. Refresh saved
              mappings first; inspect again if the form has changed or expired.
            </p>
          )}
          {result && (
            <>
              <p className="small muted form-final-url">
                Form: {result.finalUrl}
              </p>
              <div className="form-inspection-metrics">
                <div>
                  <span>Fields detected</span>
                  <strong>{result.fields.length}</strong>
                </div>
                <div>
                  <span>Mapped (saved)</span>
                  <strong>{counts.mapped}</strong>
                </div>
                <div>
                  <span>Needs attention</span>
                  <strong>{counts.attention}</strong>
                </div>
              </div>
              {counts.approvedUnverified > 0 && (
                <p className="small muted">
                  {counts.approvedUnverified} of the mapped fields have approved
                  answers but unverified controls. Verify the controls before
                  filling; no further answer review is needed.
                </p>
              )}
              {result.partial && (
                <p className="notice notice-warning">
                  Partial inspection. Verify the original form before relying on
                  these mappings.
                </p>
              )}
              {!!result.warnings.length && (
                <ul className="small">
                  {result.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              )}
              {!!result.controls.length && (
                <PersistentDetails stateKey={key + ':controls'}>
                  <summary>Detected form controls</summary>
                  <ul>
                    {result.controls.map((c, i) => (
                      <li key={i}>
                        {c.label} · {stateLabel(c.kind)} (not activated)
                      </li>
                    ))}
                  </ul>
                </PersistentDetails>
              )}
              {!!result.fields.length && (
                <PersistentDetails stateKey={key + ':mappings'} initiallyOpen>
                  <summary>Field mappings ({result.fields.length})</summary>
                  {draftConflict && (
                    <p className="notice notice-warning">
                      Saved inspection changed since you started editing.
                      Discard the old draft before editing this revision.
                    </p>
                  )}
                  {draft && (
                    <p className="notice">
                      Unsaved mapping changes. Counts and suggested values show
                      the last saved mapping.
                    </p>
                  )}
                  {!!available.length && (
                    <div className="notice">
                      <strong>
                        {available.length} importable application question(s)
                      </strong>
                      <p>
                        Import questions to prepare and approve answers.
                        Existing records are reused; no AI request is made.
                      </p>
                      <div className="actions">
                        {!!requiredImports.length && (
                          <button
                            disabled={disableMappings}
                            onClick={() =>
                              void importQuestions(
                                requiredImports.map((l) => l.fieldId)
                              )
                            }
                          >
                            Import required questions ({requiredImports.length})
                          </button>
                        )}
                        <button
                          disabled={disableMappings}
                          onClick={() =>
                            void importQuestions(
                              available.map((l) => l.fieldId)
                            )
                          }
                        >
                          Import all questions ({available.length})
                        </button>
                      </div>
                    </div>
                  )}
                  {result.fields.map((field) => (
                    <MappingRow
                      key={field.id}
                      field={field}
                      mapping={data?.mappings.find(
                        (m) => m.fieldId === field.id
                      )}
                      override={overrides[field.id]}
                      change={(next) => update(field.id, next)}
                      disabled={disableMappings}
                      link={links.find((l) => l.fieldId === field.id)}
                      importQuestion={(narrative) =>
                        void importQuestions([field.id], narrative)
                      }
                      reviewQuestion={(q) => void reviewQuestion(q)}
                    />
                  ))}
                  <div className="actions form-mapping-actions">
                    <button
                      className="button-primary"
                      disabled={disableMappings || !draft}
                      onClick={() =>
                        draft &&
                        void action(
                          { action: 'save', ...draft },
                          'Field mappings saved.',
                          true
                        )
                      }
                    >
                      Save mappings
                    </button>
                    {!!draft && (
                      <button disabled={busy} onClick={() => setDraft(null)}>
                        Discard mapping edits
                      </button>
                    )}
                  </div>
                </PersistentDetails>
              )}
            </>
          )}
        </>
      )}
      {cached && !inspection && (
        <p className="muted">No saved inspection yet.</p>
      )}
    </section>
  );
}
