'use client';
import Link from 'next/link';
import useApiToken from '../hooks/useApiToken';
import { useUiState } from '../contexts/AppProviders';
import { useApiCache, useCached } from '../hooks/useApiCache';
import { keys } from '../lib/cache-keys';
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
            disabled={!token || busy}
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
              <Link
                className="button-link"
                href={'/applications/' + encodeURIComponent(a.id)}
              >
                Open workspace
              </Link>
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
    </main>
  );
}
