'use client';
import { ConfirmButton } from '../ConfirmationDialog';
import Link from 'next/link';
import { useEffect } from 'react';
import useApiToken from '../../hooks/useApiToken';
import { useUiState, useSession } from '../../contexts/AppProviders';
import { useApiCache, useCached } from '../../hooks/useApiCache';
import { useJobPolling } from '../../hooks/useJobPolling';
import { keys, isApplications } from '../../lib/cache-keys';
import PersistentDetails from '../PersistentDetails';
import ApplicationFormInspection from './ApplicationFormInspection';
import CoverLetterEditor from './CoverLetterEditor';
import JobMetadata from '../discover/JobMetadata';
import CompensationSummary from '../discover/CompensationSummary';
import MatchBreakdown from '../discover/MatchBreakdown';
import JobRequirements from '../discover/JobRequirements';
import SkillGaps from '../discover/SkillGaps';
import ResumeTailoring from '../discover/ResumeTailoring';
import ApplicationAnswers from '../discover/ApplicationAnswers';
import type { FormWorkspace } from '@applypilot/discovery/form-inspection-service';
import { formReadiness } from '@applypilot/discovery/form-mapping';
import type { ApplicationDetail } from '@applypilot/discovery/application-service';
import type {
  ApplicationAction,
  PreparationStep,
} from '@applypilot/discovery/application-workspace';
import type { JobMetadata as Metadata } from '@applypilot/discovery';

const labels: Record<string, string> = {
  eligibility: 'Eligibility',
  requirements: 'Job requirements',
  'skill-gaps': 'Skill gaps',
  resume: 'Tailored resume',
  answers: 'Known application questions',
};
const order = [
  'eligibility',
  'requirements',
  'skill-gaps',
  'resume',
  'answers',
];
const label = (s: string) =>
  s
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());
const date = (s: unknown) => new Date(String(s)).toLocaleString();
const editable = (s: string) =>
  ['DRAFT', 'READY_FOR_REVIEW', 'APPROVED'].includes(s);
type Settings = { templateId: string | null; priority: number; notes: string };

export default function ApplicationWorkspace({ id }: { id: string }) {
  const [token] = useApiToken();
  const api = useApiCache();
  const { ui } = useSession();
  const key = keys.application(id);
  const cached = useCached<ApplicationDetail>(key);
  const formCache = useCached<FormWorkspace>(keys.formInspection(id));
  const data = cached?.value;
  const app = data?.application;
  const active = app?.activeRunId;
  const [busy, setBusy] = useUiState(key + ':busy', false);
  const [letterBusy] = useUiState(key + ':cover-letter:busy', false);
  const [error, setError] = useUiState(key + ':error', '');
  const [draft, setDraft] = useUiState<Settings | null>(
    key + ':settings',
    null
  );
  const [consent, setConsent] = useUiState(key + ':consent', false);
  const [ackHash, setAckHash] = useUiState(key + ':ack', '');
  const [transition, setTransition] = useUiState(key + ':transition', '');
  const settings =
    draft ??
    (app
      ? { templateId: app.templateId, notes: app.notes, priority: app.priority }
      : null);
  const dirty =
    !!draft &&
    !!app &&
    (draft.notes !== app.notes ||
      draft.priority !== app.priority ||
      draft.templateId !== app.templateId);
  async function refresh(refreshForm = false) {
    // Strict Mode and quick navigation can rerun the initial effect before React
    // rerenders. The session store is synchronous and shared across remounts.
    if (ui.read(key + ':busy', false)) return;
    setBusy(true);
    setError('');
    try {
      await api.load<ApplicationDetail>(key);
      if (refreshForm || formCache)
        await api.load<FormWorkspace>(keys.formInspection(id));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  // First visit loads saved data. Returning to a loaded, idle workspace never
  // repeats the API or any AI request. Only an explicitly started active run polls.
  useEffect(() => {
    if (!token || cached || busy) return;
    void refresh();
    // request identity is token + application, not render-time callback identity
  }, [id, token, !!cached]);
  const preparationPolling = useJobPolling({
    enabled: !!active && !busy,
    runId: active,
    statusUrl: keys.backgroundStatus(id, 'preparation'),
    onSettled: async (_status, signal) => {
      const next = await api.load<ApplicationDetail>(key, () =>
        api.request(key, { signal })
      );
      if (next.application.activeRunId === active) return false;
      await api.invalidate(
        (k) =>
          k === keys.applications ||
          k === keys.formInspection(id) ||
          k === keys.requirements(next.application.jobPostingId) ||
          k === keys.tailoring(next.application.jobPostingId) ||
          k === keys.answers(next.application.jobPostingId) ||
          k === keys.skillGaps(next.application.jobPostingId)
      );
      return true;
    },
  });

  async function act(action: ApplicationAction) {
    setBusy(true);
    setError('');
    try {
      const next = await api.request<ApplicationDetail>(key, {
        method: 'PATCH',
        body: JSON.stringify(action),
      });
      await api.write(key, next);
      await api.invalidate(
        (k) =>
          k === keys.applications ||
          k === keys.formInspection(id) ||
          (action.action === 'prepare' &&
            (k === keys.requirements(next.application.jobPostingId) ||
              k === keys.tailoring(next.application.jobPostingId) ||
              k === keys.answers(next.application.jobPostingId)))
      );
      setAckHash('');
      setConsent(false);
      setTransition('');
      if (action.action === 'update') setDraft(null);
    } catch (e) {
      setError(String(e));
      await api.invalidate(isApplications).catch(() => {});
      // Conflicts are server authoritative, including invalidated approvals.
      try {
        await api.load<ApplicationDetail>(key);
      } catch {
        /* explicit refresh remains available */
      }
    } finally {
      setBusy(false);
    }
  }
  async function download(version?: number) {
    setBusy(true);
    setError('');
    try {
      const result = await api.request<{
        record: { version: number; snapshot: unknown };
        current: boolean;
        historical: boolean;
      }>(key + '/package' + (version ? '?version=' + version : ''));
      api.signal.throwIfAborted();
      const blob = new Blob(
        [
          JSON.stringify(
            {
              version: result.record.version,
              historical: result.historical,
              package: result.record.snapshot,
            },
            null,
            2
          ),
        ],
        { type: 'application/json' }
      );
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download =
        'application-' +
        id +
        '-v' +
        result.record.version +
        (result.historical ? '-historical' : '') +
        '.json';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(String(e));
      await api.invalidate(isApplications).catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  if (!data || !app || !settings)
    return (
      <main>
        <div className="page-heading">
          <Link href="/applications">← Applications</Link>
          <h1>Application workspace</h1>
        </div>
        <section className="panel">
          {error && <p role="alert">{error}</p>}
          <button disabled={!token || busy} onClick={() => void refresh()}>
            {busy ? 'Loading…' : 'Load workspace'}
          </button>
          {!token && <p>Enter your API token to load the application.</p>}
        </section>
      </main>
    );

  const review = data.review;
  const job = app.jobPosting;
  const canEdit = editable(app.status) && !active;
  const canPrepare =
    ['DRAFT', 'READY_FOR_REVIEW'].includes(app.status) && !active;
  const canApprove =
    canPrepare &&
    !dirty &&
    !cached?.stale &&
    !busy &&
    !letterBusy &&
    !!review.inputHash &&
    !review.blockers.length &&
    ackHash === review.inputHash;
  const form = formCache?.value;
  const currentForm =
    form?.inspection?.status === 'COMPLETED' &&
    !form.inspection.stale &&
    !formCache?.stale &&
    !!form.inspection.inspectedAt &&
    Date.now() - Date.parse(form.inspection.inspectedAt) <= 24 * 60 * 60 * 1000;
  const external =
    currentForm && form.inspection?.result
      ? formReadiness(form.inspection.result, form.mappings)
      : null;
  const checks = [
    { name: 'Job eligibility', done: review.evaluation.eligible },
    { name: 'Current job requirements', done: review.requirementsCurrent },
    {
      name: 'Master resume selected',
      done: review.templateOptions.some((m) => m.id === app.templateId),
    },
    { name: 'Current tailored resume approved', done: review.resumeApproved },
    {
      name: review.questionStates.length
        ? 'Recorded answers approved'
        : 'No recorded answers (not assessed)',
      done:
        review.questionStates.length > 0 &&
        review.questionStates.every((q) => q.approved),
    },
    ...(review.coverLetter?.draft
      ? [
          {
            name: 'Current cover letter approved',
            done: review.coverLetter.approved,
          },
        ]
      : []),
    {
      name: 'Application package approved',
      done:
        app.status === 'APPROVED' && !!app.approvedVersion && !cached?.stale,
    },
  ];
  const count = checks.filter((c) => c.done).length;
  return (
    <main>
      <div className="page-heading">
        <Link href="/applications">← Applications</Link>
        <div className="section-heading">
          <div>
            <h1>{job.title}</h1>
            <p>
              {job.company} · {job.location ?? 'Location unspecified'} ·{' '}
              {job.workplaceType} · {job.employmentType.replaceAll('_', ' ')}
            </p>
            <CompensationSummary
              job={{ ...job, metadata: job.metadata as unknown as Metadata }}
            />
          </div>
          <div className="actions">
            <span className="chip chip-success">
              Match {review.match.score}/100
            </span>
            <span className="chip">
              {review.match.evidenceCoverage ?? 0}% assessed
            </span>
            <span className="chip">{label(app.status)}</span>
            <button
              disabled={busy || !token}
              onClick={() => void refresh(true)}
            >
              {busy ? 'Working…' : 'Refresh workspace'}
            </button>
          </div>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      {cached?.stale && (
        <p role="status">
          Application inputs may have changed. Refresh workspace before
          approving or filing.
        </p>
      )}
      <div className="application-workspace-layout">
        <aside className="application-sidebar">
          <section className="panel">
            <h2>Application details</h2>
            <div className="stacked-field">
              <label htmlFor="app-priority">Priority</label>
              <select
                id="app-priority"
                disabled={busy || !!active}
                value={settings.priority}
                onChange={(e) =>
                  setDraft({ ...settings, priority: Number(e.target.value) })
                }
              >
                <option value={0}>Normal</option>
                <option value={1}>High</option>
                <option value={2}>Urgent</option>
              </select>
            </div>
            <label className="stacked-field">
              Selected master resume
              <select
                disabled={!canEdit || busy}
                value={settings.templateId ?? ''}
                onChange={(e) =>
                  setDraft({ ...settings, templateId: e.target.value || null })
                }
              >
                <option value="">Select a master</option>
                {settings.templateId &&
                  !review.templateOptions.some(
                    (m) => m.id === settings.templateId
                  ) && (
                    <option value={settings.templateId}>Deleted master</option>
                  )}
                {review.templateOptions.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} — {m.targetRole}
                  </option>
                ))}
              </select>
            </label>
            <label className="stacked-field">
              Notes
              <textarea
                rows={5}
                disabled={busy || !!active}
                value={settings.notes}
                maxLength={10000}
                onChange={(e) =>
                  setDraft({ ...settings, notes: e.target.value })
                }
              />
            </label>
            <div className="actions">
              <button
                disabled={!dirty || busy || !!active}
                onClick={() => void act({ action: 'update', ...settings })}
              >
                Save application details
              </button>
              {dirty && (
                <button disabled={busy} onClick={() => setDraft(null)}>
                  Discard edits
                </button>
              )}
            </div>
            {job.canonicalApplyUrl && (
              <p>
                <a
                  href={job.canonicalApplyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open employer application
                </a>
              </p>
            )}
            {app.submittedAt && (
              <p className="muted small">Submitted {date(app.submittedAt)}</p>
            )}
          </section>
          <section className="panel">
            <h2>Readiness</h2>
            <h3>Preparation package</h3>
            <p>
              {count} of {checks.length} checks complete
            </p>
            <progress
              className="application-progress"
              value={count}
              max={checks.length}
            />
            <ul className="readiness-list">
              {checks.map((c) => (
                <li key={c.name}>
                  <span
                    className={c.done ? 'readiness-ok' : 'readiness-pending'}
                    aria-hidden="true"
                  >
                    {c.done ? '✓' : '○'}
                  </span>
                  <span>{c.name}</span>
                  <span className="sr-only">
                    {c.done ? 'Complete' : 'Pending'}
                  </span>
                </li>
              ))}
            </ul>
            <h3>External application form</h3>
            {external ? (
              <>
                <p
                  className={
                    external.unresolved || external.partial
                      ? 'notice notice-warning'
                      : 'notice'
                  }
                >
                  {external.unresolved - external.approvedUnverified} of{' '}
                  {external.required} detected required fields need attention.
                  {external.partial
                    ? ' Inspection is partial; verify the employer form manually.'
                    : ' No fields have been filled.'}
                </p>
                {external.approvedUnverified > 0 && (
                  <p className="small muted">
                    {external.approvedUnverified} required field(s) have
                    approved answers; verify their controls before filling.
                  </p>
                )}
                <p className="small muted">
                  External form readiness is separate from package approval.
                </p>
              </>
            ) : (
              <p className="notice">
                External form not assessed — load or refresh inspection.
              </p>
            )}
            {review.warnings.map((w) => (
              <p key={w} className="notice">
                {w}
              </p>
            ))}
          </section>
          <section className="panel">
            <h2>Application status</h2>
            {app.status === 'APPROVED' && (
              <button
                disabled={busy || !!cached?.stale}
                onClick={() => void act({ action: 'reopen' })}
              >
                Reopen approval
              </button>
            )}
            {data.transitions.length ? (
              <>
                <label className="stacked-field">
                  Update status
                  <select
                    value={transition}
                    onChange={(e) => setTransition(e.target.value)}
                  >
                    <option value="">Select status</option>
                    {data.transitions.map((s) => (
                      <option key={s} value={s}>
                        {label(s)}
                      </option>
                    ))}
                  </select>
                </label>
                <ConfirmButton
                  triggerLabel="Confirm status change"
                  title="Confirm status change?"
                  confirmLabel="Confirm change"
                  pendingLabel="Updating…"
                  variant="default"
                  disabled={busy || !transition || !!cached?.stale || !!active}
                  action={() =>
                    act({
                      action: 'transition',
                      status: transition as Extract<
                        ApplicationAction,
                        { action: 'transition' }
                      >['status'],
                      acknowledge: true,
                    })
                  }
                >
                  <p>
                    {transition === 'SUBMITTED'
                      ? 'Confirm you have already submitted this application manually. ApplyPilot will not submit anything.'
                      : 'Confirm status change to ' + label(transition) + '?'}
                  </p>
                </ConfirmButton>
              </>
            ) : (
              <p className="muted">No manual transitions available.</p>
            )}
            <p className="small muted">
              Status changes are manual. Nothing is sent to an employer.
            </p>
          </section>
        </aside>
        <div className="application-main">
          <section className="panel">
            <div className="section-heading">
              <div>
                <h2>Prepare application materials</h2>
                <p className="muted">
                  Reuses current saved materials. AI generation may incur API
                  charges.
                </p>
              </div>
              {active && (
                <span className="chip chip-warning" role="status">
                  Worker processing
                </span>
              )}
            </div>
            {preparationPolling.error && (
              <p role="alert">
                Unable to refresh preparation: {preparationPolling.error}
              </p>
            )}
            <ul className="application-task-list">
              {order.map((step) => {
                const task =
                  preparationPolling.progress?.tasks?.find(
                    (t) => t.key === step
                  ) ?? data.tasks.find((t) => t.key === step);
                return (
                  <li key={step}>
                    <div>
                      <strong>{labels[step]}</strong>
                      {task?.message && (
                        <p className="muted small">{task.message}</p>
                      )}
                    </div>
                    <span
                      className={
                        'chip ' +
                        (task?.status === 'COMPLETED'
                          ? 'chip-success'
                          : task?.status === 'FAILED'
                            ? 'chip-danger'
                            : task?.status === 'RUNNING'
                              ? 'chip-warning'
                              : '')
                      }
                    >
                      {label(task?.status ?? 'PENDING')}
                    </span>
                  </li>
                );
              })}
            </ul>
            {canPrepare && (
              <>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                  />
                  Generate missing evidence-grounded drafts using AI
                </label>
                <div className="actions">
                  <button
                    className="button-primary"
                    disabled={
                      busy ||
                      dirty ||
                      !!cached?.stale ||
                      !consent ||
                      !app.templateId ||
                      !review.evaluation.eligible
                    }
                    onClick={() =>
                      void act({ action: 'prepare', acknowledge: true })
                    }
                  >
                    {data.tasks.some((t) => t.status === 'FAILED')
                      ? 'Retry preparation'
                      : 'Prepare application materials'}
                  </button>
                  {data.tasks
                    .filter(
                      (t) => t.status === 'FAILED' && order.includes(t.key)
                    )
                    .map((t) => (
                      <button
                        key={t.id}
                        disabled={
                          busy ||
                          dirty ||
                          !!cached?.stale ||
                          !consent ||
                          !app.templateId ||
                          !review.evaluation.eligible
                        }
                        onClick={() =>
                          void act({
                            action: 'prepare',
                            acknowledge: true,
                            retryFrom: t.key as PreparationStep,
                          })
                        }
                      >
                        Retry {labels[t.key]}
                      </button>
                    ))}
                </div>
              </>
            )}
            {active && (
              <button
                disabled={busy}
                onClick={() => void act({ action: 'recover' })}
              >
                Recover interrupted preparation
              </button>
            )}
            {dirty && (
              <p className="notice">
                Save your application details before preparing.
              </p>
            )}
            {review.evaluation.reasons.map((r) => (
              <p className="notice notice-danger" key={r.code}>
                {r.message}
              </p>
            ))}
          </section>
          <section className="panel">
            <h2>Application materials</h2>
            <MatchBreakdown id={job.id} match={review.match} />
            <PersistentDetails stateKey={key + ':description'}>
              <summary>Job description</summary>
              <div className="document-preview" tabIndex={0}>
                {job.description ?? 'No description available.'}
              </div>
            </PersistentDetails>
            <JobMetadata
              id={job.id}
              metadata={job.metadata as unknown as Metadata}
              salaryMinUsd={job.salaryMinUsd}
              salaryMaxUsd={job.salaryMaxUsd}
            />
            <SkillGaps id={job.id} token={token} />
            {canEdit ? (
              <>
                <JobRequirements id={job.id} token={token} />
                {app.templateId ? (
                  <ResumeTailoring
                    id={job.id}
                    token={token}
                    fixedTemplateId={app.templateId}
                  />
                ) : (
                  <p className="notice">
                    Select and save a master resume to open the tailoring
                    workspace.
                  </p>
                )}
                <ApplicationAnswers
                  id={job.id}
                  token={token}
                  applicationId={id}
                />
              </>
            ) : (
              <p className="muted">
                Material editing is available before filing and while the worker
                is idle. Previously approved packages remain in version history.
              </p>
            )}
            <CoverLetterEditor
              id={id}
              state={review.coverLetter}
              editable={canEdit && !busy && !dirty}
              resumeApproved={review.resumeApproved}
              stale={!!cached?.stale}
            />
          </section>
          <ApplicationFormInspection
            id={id}
            token={token}
            jobUrl={job.canonicalApplyUrl}
            jobPostingId={job.id}
            editable={canEdit && !busy && !dirty && !cached?.stale}
          />
          <section className="panel">
            <h2>Review and approve</h2>
            {review.blockers.length > 0 ? (
              <>
                <p className="notice">Resolve these items before approving:</p>
                <ul>
                  {review.blockers.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              </>
            ) : (
              review.snapshot && (
                <>
                  <p>
                    Review the exact saved package below. No application will be
                    submitted.
                  </p>
                  <PersistentDetails
                    stateKey={key + ':package-preview'}
                    initiallyOpen
                  >
                    <summary>Application package preview</summary>
                    <p>
                      <strong>{review.snapshot.candidate.name}</strong> ·{' '}
                      {review.snapshot.candidate.headline ?? ''}
                    </p>
                    <p>
                      <strong>Target:</strong> {job.title} — {job.company}
                    </p>
                    <h3>Approved resume</h3>
                    <div className="document-preview" tabIndex={0}>
                      {review.snapshot.resume.text}
                    </div>
                    {review.snapshot.coverLetter && (
                      <>
                        <h3>Approved cover letter</h3>
                        <div className="document-preview" tabIndex={0}>
                          {review.snapshot.coverLetter.text}
                        </div>
                      </>
                    )}
                    <h3>Approved answers ({review.snapshot.answers.length})</h3>
                    {review.snapshot.answers.map((a) => (
                      <div className="record-item" key={a.questionId}>
                        <strong>{a.question}</strong>
                        <p className="document-preview">{a.text}</p>
                      </div>
                    ))}
                    {!review.snapshot.answers.length && (
                      <p className="notice">
                        No questions recorded. Check the actual form.
                      </p>
                    )}
                  </PersistentDetails>
                  <PersistentDetails stateKey={key + ':package-evidence'}>
                    <summary>Full package and supporting evidence</summary>
                    <pre className="document-preview" tabIndex={0}>
                      {JSON.stringify(review.snapshot, null, 2)}
                    </pre>
                  </PersistentDetails>
                  {canPrepare && (
                    <>
                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={ackHash === review.inputHash}
                          disabled={!!cached?.stale}
                          onChange={(e) =>
                            setAckHash(
                              e.target.checked ? (review.inputHash ?? '') : ''
                            )
                          }
                        />
                        {review.snapshot.coverLetter
                          ? 'I reviewed the current resume, cover letter, answers, job details and warnings and approve this exact package.'
                          : 'I reviewed the current resume, answers, job details and warnings and approve this exact package.'}
                      </label>
                      <button
                        className="button-primary"
                        disabled={!canApprove}
                        onClick={() =>
                          void act({
                            action: 'approve',
                            inputHash: review.inputHash!,
                            acknowledge: true,
                          })
                        }
                      >
                        Approve application package
                      </button>
                    </>
                  )}
                </>
              )
            )}
            {app.status === 'APPROVED' && app.approvedVersion && (
              <div className="actions">
                <span className="chip chip-success">
                  Approved package v{app.approvedVersion}
                </span>
                <button
                  disabled={busy || !!cached?.stale}
                  onClick={() => void download()}
                >
                  Export approved package
                </button>
              </div>
            )}
            {!!data.packages.length && (
              <PersistentDetails stateKey={key + ':history'}>
                <summary>
                  Package version history ({data.packages.length})
                </summary>
                <ul className="application-task-list">
                  {data.packages.map((p) => (
                    <li key={p.id}>
                      <div>
                        <strong>Version {p.version}</strong>
                        <p className="muted small">{date(p.approvedAt)}</p>
                      </div>
                      <button
                        disabled={busy}
                        onClick={() => void download(p.version)}
                      >
                        Export saved version
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="muted small">
                  Older or filed versions are historical snapshots, not fresh
                  approvals. Package JSON is for your private use; it includes
                  supporting career evidence.
                </p>
              </PersistentDetails>
            )}
          </section>
          <section className="panel">
            <h2>Activity history</h2>
            <ol className="activity-list">
              {data.events.map((e) => (
                <li key={e.id}>
                  <div>
                    <strong>{e.message}</strong>
                    <p className="muted small">
                      {label(e.actor)} · {date(e.createdAt)}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </main>
  );
}
