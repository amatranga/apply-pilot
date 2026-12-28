import ApplicationAnswers from './ApplicationAnswers';
import JobRequirements from './JobRequirements';
import ResumeTailoring from './ResumeTailoring';
import PrepareApplication from '../applications/PrepareApplication';
import JobMetadata from './JobMetadata';
import SkillGaps from './SkillGaps';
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
  onShowExcludedChange: (show: boolean) => void;
  onPreviousPage: () => void;
  onNextPage: () => void;
}

const money = (amount: number) => '$' + amount.toLocaleString('en-US');
function salary(job: Job) {
  const { salaryMinUsd: min, salaryMaxUsd: max } = job;
  if (min != null && max != null)
    return min === max
      ? `${money(min)} annual USD`
      : `${money(min)}–${money(max)} annual USD`;
  if (max != null) return `Up to ${money(max)} annual USD`;
  if (min != null) return `From ${money(min)} annual USD`;
  return 'Compensation unspecified';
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
                <p className="job-salary">{salary(job)}</p>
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
                <PersistentDetails stateKey={`job:${job.id}:match`}>
                  <summary>Match breakdown ({job.match.score}/100)</summary>
                  {job.evidenceCoverage != null && (
                    <p className="muted">
                      Applicable scoring weight: {job.evidenceCoverage}%
                    </p>
                  )}
                  <ul className="factor-list">
                    {job.match.factors.map((factor) => (
                      <li key={factor.code}>
                        <div className="factor-heading">
                          <strong>{factor.code.replaceAll('_', ' ')}</strong>
                          <span>
                            {factor.points}/{factor.maximum}
                          </span>
                        </div>
                        <div className="factor-track" aria-hidden="true">
                          <div
                            style={{
                              width: `${factor.maximum > 0 ? Math.max(0, Math.min(100, (factor.points / factor.maximum) * 100)) : 0}%`,
                            }}
                          />
                        </div>
                        <p>{factor.explanation}</p>
                      </li>
                    ))}
                  </ul>
                  {job.match.matchedSkills.length > 0 && (
                    <div className="skill-group">
                      <h4>Profile skills mentioned in the JD</h4>
                      <div className="chips">
                        {job.match.matchedSkills.map((skill) => (
                          <span className="chip chip-success" key={skill}>
                            {skill}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {job.match.missingSkills.length > 0 && (
                    <div className="skill-group">
                      <h4>Profile skills not mentioned in the JD</h4>
                      <div className="chips">
                        {job.match.missingSkills.map((skill) => (
                          <span className="chip" key={skill}>
                            {skill}
                          </span>
                        ))}
                      </div>
                      <p className="muted small">
                        This is not a list of skills missing from your profile.
                        See Skill gaps for the reverse comparison.
                      </p>
                    </div>
                  )}
                  {job.match.warnings.map((warning) => (
                    <p key={warning} className="notice">
                      Unverified: {warning}
                    </p>
                  ))}
                </PersistentDetails>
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
              <JobMetadata id={job.id} metadata={job.metadata} />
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
