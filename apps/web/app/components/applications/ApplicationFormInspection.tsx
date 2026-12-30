'use client';

import { useEffect } from 'react';
import { useUiState, useSession } from '../../contexts/AppProviders';
import { useApiCache, useCached } from '../../hooks/useApiCache';
import { keys } from '../../lib/cache-keys';
import type { FormWorkspace } from '@applypilot/discovery/form-inspection-service';
import type {
  FieldMapping,
  FieldOverride,
  FormField,
  Overrides,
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
}: {
  field: FormField;
  mapping?: FieldMapping;
  override?: FieldOverride;
  change: (next?: FieldOverride) => void;
  disabled: boolean;
}) {
  const manualOnly =
    field.manualOnly ||
    isManualOnlyQuestion(field.label) ||
    mapping?.status === 'MANUAL_ONLY';
  const compensation =
    classifyApplicationQuestion(field.label) === 'COMPENSATION';
  const manual = !manualOnly && !compensation && override?.mode === 'manual';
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
    !['FILE', 'UNSUPPORTED'].includes(field.kind) &&
    !field.optionsTruncated &&
    !field.optionsUnknown;
  return (
    <article className="form-mapping-row">
      <div>
        <div className="section-heading">
          <strong>
            {field.label}
            {field.required ? ' *' : ''}
          </strong>
          {manualOnly ? (
            <span className="chip">Manual only</span>
          ) : (
            mapping && (
              <span className={'chip ' + statusClass(mapping.status)}>
                {stateLabel(mapping.status)}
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
              {mapping.values.length > 0 && (
                <p className="mapping-value">
                  {displayValues(field, mapping.values)}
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
        {manualOnly ? null : compensation ? (
          <p className="small muted">
            Review and approve in Application answers.
          </p>
        ) : (
          <>
            <label className="stacked-field">
              Mapping for {field.label}
              <select
                disabled={disabled}
                value={override?.mode ?? 'auto'}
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
  editable,
}: {
  id: string;
  token: string;
  jobUrl: string | null;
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
  const counts = (data?.mappings ?? []).reduce(
    (acc, m) => ({
      mapped: acc.mapped + (m.status === 'MAPPED' ? 1 : 0),
      attention:
        acc.attention +
        (['REVIEW', 'MISSING'].includes(m.status) ||
        (m.status === 'MANUAL_ONLY' &&
          result?.fields.find((f) => f.id === m.fieldId)?.required)
          ? 1
          : 0),
    }),
    { mapped: 0, attention: 0 }
  );

  async function load() {
    if (ui.read(key + ':busy', false)) return;
    setBusy(true);
    setError('');
    try {
      await api.load<FormWorkspace>(key);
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
      const value = await api.request<FormWorkspace>(key, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      await api.write(key, value);
      if (clearDraft) setDraft(null);
      setMessage(success);
    } catch (e) {
      setError(String(e));
      await api.invalidate((k) => k === key).catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!token || !pending) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await api.load<FormWorkspace>(key);
        if (
          stopped ||
          !['QUEUED', 'RUNNING'].includes(next.inspection?.status ?? '')
        )
          return;
      } catch (e) {
        if (!stopped) setError('Unable to refresh inspection: ' + String(e));
      }
      if (!stopped) timer = setTimeout(() => void poll(), 2500);
    };
    timer = setTimeout(() => void poll(), 2500);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [key, token, pending, inspection?.runId]);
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
      {message && <p role="status">{message}</p>}
      {inspection && (
        <>
          <div className="form-inspection-status">
            <span className={'chip ' + statusClass(inspection.status)}>
              {stateLabel(inspection.status)}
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
