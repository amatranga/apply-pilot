import ApplicationAnswers from './ApplicationAnswers';
import JobRequirements from './JobRequirements';
import ResumeTailoring from './ResumeTailoring';
import PrepareApplication from '../applications/PrepareApplication';
import JobMetadata from './JobMetadata';
import CompensationSummary from './CompensationSummary';
import MatchBreakdown from './MatchBreakdown';
import SkillGaps from './SkillGaps';
import type { JobSourceFilter } from '../../lib/cache-keys';
import type { Job } from '../../lib/discovery-types';
import PersistentDetails from '../PersistentDetails';

interface DiscoveredJobsProps {
  token: string;
  busy?: boolean;
  loaded?: boolean;
  jobs: Job[];
  page: number;
  total: number;
  pendingCount: number;
  profileConfigured: boolean;
  showExcluded: boolean;
  source: JobSourceFilter;
  onSourceChange: (source: JobSourceFilter) => void;
  onShowExcludedChange: (show: boolean) => void;
  onPreviousPage: () => void;
  onNextPage: () => void;
}

export default function DiscoveredJobs({
  token,
  busy,
  loaded,
  jobs,
  page,
  total,
  pendingCount,
  profileConfigured,
  showExcluded,
  source,
  onSourceChange,
  onShowExcludedChange,
  onPreviousPage,
  onNextPage,
}: DiscoveredJobsProps) {
  const excludedCount = jobs.filter(
    (job) => job.evaluation?.eligible === false
  ).length;
  const visible = jobs.filter(
    (job) => showExcluded || job.evaluation?.eligible !== false
  );
  return (
    <>
      <div className="panel result-toolbar">
        <div className="section-heading">
          <div>
            <h2>Discovered jobs</h2>
            <p className="muted">
              {total} available jobs — page {page} of{' '}
              {Math.max(1, Math.ceil(total / 100))}
            </p>
          </div>
          <div className="actions pagination">
            <button disabled={busy || page <= 1} onClick={onPreviousPage}>
              Previous
            </button>
            <button disabled={busy || page * 100 >= total} onClick={onNextPage}>
              Next
            </button>
          </div>
        </div>
        {pendingCount > 0 && (
          <p role="status">
            {pendingCount} jobs awaiting current evaluations. Refresh jobs after
            the worker finishes.
          </p>
        )}
        {loaded && !profileConfigured && (
          <p className="notice">
            Load and save a candidate profile to enable eligibility filtering.
          </p>
        )}
        <div className="result-filter">
          <label className="source-filter">
            Discovery source
            <select
              aria-label="Discovery source"
              value={source}
              disabled={busy || !token}
              onChange={(e) =>
                onSourceChange(e.target.value as JobSourceFilter)
              }
            >
              <option value="all">All jobs</option>
              <option value="automated">Automated</option>
              <option value="manual">Manually added</option>
            </select>
          </label>
          <span className="muted">
            {excludedCount} excluded of {jobs.length} loaded jobs.
          </span>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={showExcluded}
              onChange={(e) => onShowExcludedChange(e.target.checked)}
            />
            Show excluded jobs
          </label>
        </div>
      </div>
      {!visible.length && (
        <p className="empty-state panel">
          {!loaded
            ? 'Refresh jobs to load discovered opportunities.'
            : jobs.length
              ? 'All loaded jobs are excluded. Enable Show excluded jobs to review them.'
              : 'No evaluated jobs are available for this page yet.'}
        </p>
      )}
      <ul className="job-list">
        {visible.map((job) => (
          <li key={job.id} className="job-card">
            <div className="job-header">
              <div className="job-heading">
                <h3>
                  <strong>{job.title}</strong>
                </h3>
                <p className="company">{job.company}</p>
                <div className="job-meta">
                  {job.providers?.includes('manual') && (
                    <span className="chip chip-success">Manually added</span>
                  )}
                  {job.providers?.includes('jsearch') && <span>JSearch</span>}
                  <span>{job.location ?? 'Location unspecified'}</span>
                  <span>
                    {job.employmentType === 'UNKNOWN'
                      ? 'Employment unspecified'
                      : job.employmentType.replaceAll('_', ' ')}
                  </span>
                  {(job.metadata?.workplace.value ?? job.workplaceType) &&
                    (job.metadata?.workplace.value ?? job.workplaceType) !==
                      'UNKNOWN' &&
                    (
                      job.metadata?.workplace.value ?? job.workplaceType
                    )?.toLowerCase() !== job.location?.toLowerCase() && (
                      <span>
                        {job.metadata?.workplace.value ?? job.workplaceType}
                      </span>
                    )}
                </div>
                <CompensationSummary job={job} />
                {job.manualAddedAt && (
                  <p className="muted small">
                    Added {new Date(job.manualAddedAt).toLocaleString()}
                    {!job.postedAt ? ' · Posting date unknown' : ''}
                  </p>
                )}
                {job.postedAt && (
                  <p className="muted small">
                    Posted {new Date(job.postedAt).toLocaleString()}
                  </p>
                )}
              </div>
              <div className="job-score">
                {job.match && job.evaluation?.eligible !== false && (
                  <span className="score-pill">
                    <span>Match</span>
                    <strong>
                      {job.match.score}
                      <small>/100</small>
                    </strong>
                    <small>
                      {job.match.evidenceCoverage ?? job.evidenceCoverage ?? 0}%
                      assessed
                    </small>
                  </span>
                )}
                {job.evaluation && (
                  <span
                    className={`chip ${job.evaluation.eligible ? 'chip-success' : 'chip-danger'}`}
                  >
                    {job.evaluation.eligible ? 'Eligible' : 'Excluded'}
                  </span>
                )}
                {job.canonicalApplyUrl && (
                  <a
                    className="button-link button-primary"
                    href={job.canonicalApplyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Apply
                  </a>
                )}
              </div>
            </div>
            {job.evaluation &&
              (job.evaluation.reasons.length > 0 ||
                job.evaluation.unknowns.length > 0) && (
                <div className="job-notes">
                  {job.evaluation.reasons.map((reason) => (
                    <p key={reason.code} className="notice notice-danger">
                      Excluded: {reason.message}
                    </p>
                  ))}
                  {job.evaluation.unknowns.map((unknown) => (
                    <p key={unknown.code} className="notice">
                      Unverified: {unknown.message}
                    </p>
                  ))}
                </div>
              )}
            <PrepareApplication id={job.id} token={token} />
            <div className="job-sections">
              {job.match && (
                <MatchBreakdown
                  id={job.id}
                  match={job.match}
                  evidenceCoverage={job.evidenceCoverage}
                />
              )}
              {job.description && (
                <PersistentDetails stateKey={`job:${job.id}:description`}>
                  <summary>Job description</summary>
                  <div
                    className="document-preview"
                    tabIndex={0}
                    aria-label="Full job description"
                  >
                    {job.description}
                  </div>
                </PersistentDetails>
              )}
              <SkillGaps id={job.id} token={token} />
              <JobMetadata
                id={job.id}
                metadata={job.metadata}
                salaryMinUsd={job.salaryMinUsd}
                salaryMaxUsd={job.salaryMaxUsd}
              />
              <JobRequirements key={job.id} id={job.id} token={token} />
              <ResumeTailoring
                key={`tailoring:${job.id}`}
                id={job.id}
                token={token}
              />
              <ApplicationAnswers
                key={`answers:${job.id}`}
                id={job.id}
                token={token}
              />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
