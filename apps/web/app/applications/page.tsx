'use client';
import Link from 'next/link';
import { useState } from 'react';
import ConfirmationDialog from '../components/ConfirmationDialog';
import useApiToken from '../hooks/useApiToken';
import { useSession, useUiState } from '../contexts/AppProviders';
import { useApiCache, useCached } from '../hooks/useApiCache';
import { keys, isJobs } from '../lib/cache-keys';
import type { JobsResponse } from '../lib/discovery-types';
import type { ApplicationList } from '@applypilot/discovery/application-service';

const statusLabel = (s: string) =>
  s
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());
const date = (s: unknown) => new Date(String(s)).toLocaleString();
const priorityLabel = (n: number) =>
  ['Normal', 'High', 'Urgent'][n] ?? 'Normal';
export default function Applications() {
  const [token] = useApiToken();
  const api = useApiCache();
  const { ui } = useSession();
  const [target, setTarget] = useState<ApplicationList[number] | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useUiState(
    'applications:list:deleting',
    false
  );
  const [message, setMessage] = useUiState('applications:list:message', '');
  const cached = useCached<{ applications: ApplicationList }>(
    keys.applications
  );
  const [busy, setBusy] = useUiState('applications:list:busy', false);
  const [error, setError] = useUiState('applications:list:error', '');
  const [query, setQuery] = useUiState('applications:list:query', '');
  const [status, setStatus] = useUiState('applications:list:status', 'ALL');
  const [sort, setSort] = useUiState('applications:list:sort', 'priority');
  const [since, setSince] = useUiState('applications:list:since', '');
  const rows = cached?.value.applications ?? [];
  const visible = rows
    .filter(
      (a) =>
        (status === 'ALL' || a.status === status) &&
        (!since || new Date(a.createdAt) >= new Date(since + 'T00:00:00')) &&
        (a.job.title + ' ' + a.job.company)
          .toLowerCase()
          .includes(query.toLowerCase())
    )
    .sort((a, b) =>
      sort === 'score'
        ? (b.score ?? -1) - (a.score ?? -1)
        : sort === 'activity'
          ? +new Date(b.updatedAt) - +new Date(a.updatedAt)
          : b.priority - a.priority ||
            +new Date(b.updatedAt) - +new Date(a.updatedAt)
    );
  async function load() {
    setBusy(true);
    setError('');
    try {
      await api.load(keys.applications);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  function openDelete(application: ApplicationList[number]) {
    setDeleteError('');
    setMessage('');
    setTarget(application);
  }

  async function confirmDelete() {
    if (!target || deleting || !token) return;
    const { id, jobPostingId } = target;
    const workspace = keys.application(id);
    const endpoints = [
      keys.requirements(jobPostingId),
      keys.tailoring(jobPostingId),
      keys.answers(jobPostingId),
      keys.skillGaps(jobPostingId),
      keys.formInspection(id),
    ];
    // An in-flight direct preparation action from this session could otherwise
    // race with destruction. Server-side checks also cover other sessions.
    if (
      [workspace, ...endpoints, 'prepare:' + jobPostingId].some((key) =>
        ui.read(key + ':busy', false)
      )
    ) {
      setDeleteError(
        'An operation for this job is still in progress. Wait for it to finish, then retry.'
      );
      return;
    }
    setDeleting(true);
    setDeleteError('');
    try {
      await api.request<{
        deleted: true;
        applicationId: string;
        jobPostingId: string;
      }>(workspace, { method: 'DELETE' });
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : String(error));
      setDeleting(false);
      return;
    }
    try {
      await api.update<{ applications: ApplicationList }>(
        (key) => key === keys.applications,
        (value) => ({
          ...value,
          applications: value.applications.filter((a) => a.id !== id),
        })
      );
      await api.remove((key) => key === workspace || endpoints.includes(key));
      // Clear only the deleted job's prepared content and workspace UI state.
      const prefixes = [
        workspace,
        ...endpoints,
        'prepare:' + jobPostingId,
        'job:' + jobPostingId,
      ];
      ui.clear((key) =>
        prefixes.some((prefix) => {
          const bare = key.startsWith('details:') ? key.slice(8) : key;
          return bare === prefix || bare.startsWith(prefix + ':');
        })
      );
      // Preserve loaded discovery pages/filters and the posting. Remove the
      // deleted evaluation from them until the worker rebuilds it.
      await api.update<JobsResponse>(
        isJobs,
        (value) => ({
          ...value,
          jobs: value.jobs.map((job) =>
            job.id === jobPostingId
              ? {
                  ...job,
                  evaluation: null,
                  match: null,
                  evidenceCoverage: null,
                }
              : job
          ),
        }),
        true
      );
      setMessage('Application and its prepared records deleted.');
    } catch {
      setMessage(
        'Application deleted. Refresh applications and jobs to see current data.'
      );
    } finally {
      setTarget(null);
      setDeleting(false);
    }
  }

  return (
    <main>
      <div className="page-heading">
        <h1>ApplyPilot — Applications</h1>
        <p>Prepare, review and track your applications.</p>
      </div>
      <section className="panel application-list-toolbar">
        <div className="section-heading">
          <div>
            <h2>Application pipeline</h2>
            <p className="muted">{rows.length} tracked applications</p>
          </div>
          <button
            className="button-primary"
            disabled={!token || busy || deleting}
            onClick={() => void load()}
          >
            {busy
              ? 'Loading…'
              : cached
                ? 'Refresh applications'
                : 'Load applications'}
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        <p role="status">{message}</p>
        {cached?.stale && (
          <p role="status">
            Application records may be outdated. Refresh to see current
            approvals and progress.
          </p>
        )}
        <div className="application-metrics">
          {[
            [
              'Preparing',
              rows.filter(
                (a) => a.status === 'DRAFT' || a.status === 'PREPARING'
              ).length,
            ],
            [
              'Ready for review',
              rows.filter((a) => a.status === 'READY_FOR_REVIEW').length,
            ],
            ['Approved', rows.filter((a) => a.status === 'APPROVED').length],
            [
              'Submitted / interviewing',
              rows.filter(
                (a) => a.status === 'SUBMITTED' || a.status === 'INTERVIEWING'
              ).length,
            ],
          ].map(([label, count]) => (
            <div key={label}>
              <span>{label}</span>
              <strong>{count}</strong>
            </div>
          ))}
        </div>
        <div className="application-filters">
          <label>
            Search
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Company or job title"
            />
          </label>
          <label>
            Status
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="ALL">All statuses</option>
              {[
                'DRAFT',
                'PREPARING',
                'READY_FOR_REVIEW',
                'APPROVED',
                'SUBMITTED',
                'INTERVIEWING',
                'REJECTED',
                'OFFER',
                'ACCEPTED',
                'DECLINED',
                'WITHDRAWN',
                'ARCHIVED',
              ].map((s) => (
                <option key={s} value={s}>
                  {statusLabel(s)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Created since
            <input
              type="date"
              value={since}
              onChange={(e) => setSince(e.target.value)}
            />
          </label>
          <label>
            Sort by
            <select value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="priority">Priority</option>
              <option value="activity">Last activity</option>
              <option value="score">Match score</option>
            </select>
          </label>
        </div>
      </section>
      {visible.length ? (
        <ul className="job-list application-list">
          {visible.map((a) => (
            <li className="job-card application-list-row" key={a.id}>
              <div>
                <Link
                  className="application-title"
                  href={'/applications/' + encodeURIComponent(a.id)}
                >
                  {a.job.title}
                </Link>
                <p className="company">
                  {a.job.company} · {a.job.location ?? 'Location unspecified'}
                </p>
                <div className="chips">
                  <span className="chip">{statusLabel(a.status)}</span>
                  <span className={a.priority ? 'chip chip-warning' : 'chip'}>
                    {priorityLabel(a.priority)} priority
                  </span>
                  {a.score !== null && (
                    <span className="chip">
                      Match {a.score}/100 · {a.evidenceCoverage ?? 0}% assessed
                    </span>
                  )}
                </div>
                <p className="muted small">Updated {date(a.updatedAt)}</p>
              </div>
              <div className="actions application-row-actions">
                <Link
                  className="button-link"
                  href={'/applications/' + encodeURIComponent(a.id)}
                >
                  Open workspace
                </Link>
                <button
                  className="button-outline-danger"
                  disabled={!token || busy || deleting}
                  aria-haspopup="dialog"
                  aria-label={`Delete ${a.job.title} at ${a.job.company}`}
                  onClick={() => openDelete(a)}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="panel empty-state">
          {!cached
            ? 'Load your applications or prepare a job from Discovery.'
            : 'No applications match these filters.'}{' '}
          <Link href="/discover">Go to Discovery</Link>
        </p>
      )}
      <ConfirmationDialog
        open={target !== null}
        title="Delete application?"
        confirmLabel="Delete permanently"
        pendingLabel="Deleting…"
        busy={deleting}
        confirmDisabled={!token}
        error={deleteError}
        onCancel={() => setTarget(null)}
        onConfirm={confirmDelete}
      >
        {target && (
          <>
            <p>
              <strong>{target.job.title}</strong> · {target.job.company}
            </p>
            <p>
              This permanently deletes the workspace, preparation history,
              approval packages, form inspections and mappings, tailored
              resumes, cover letters, questions and answers, and saved
              evaluation and requirements for this job. Unsaved drafts will also
              be cleared.
            </p>
            <p className="muted small">
              The original job, master resumes and career history stay intact.
              Discovery may recalculate the job’s eligibility and match. This
              cannot be undone.
            </p>
            {['SUBMITTED', 'INTERVIEWING', 'OFFER', 'ACCEPTED'].includes(
              target.status
            ) && (
              <p className="notice notice-warning">
                This removes local tracking only. It does not withdraw an
                application from the employer.
              </p>
            )}
          </>
        )}
      </ConfirmationDialog>
    </main>
  );
}
