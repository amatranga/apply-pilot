import JobRequirements from './JobRequirements';
import ResumeTailoring from './ResumeTailoring';
import JobMetadata from './JobMetadata';
import type { JobMetadata as Metadata } from '@applypilot/discovery';

type FilterEvaluation = {
  eligible: boolean;
  reasons: Array<{ code: string; message: string }>;
  unknowns: Array<{ code: string; message: string }>;
};

type MatchResult = {
  score: number;
  factors: Array<{
    code: string;
    points: number;
    maximum: number;
    explanation: string;
  }>;
  matchedSkills: string[];
  missingSkills: string[];
  warnings: string[];
};

type Job = {
  id: string;
  title: string;
  company: string;
  location: string | null;
  postedAt: string | null;
  canonicalApplyUrl: string | null;
  employmentType: string;
  salaryMinUsd: number | null;
  salaryMaxUsd: number | null;
  metadata?: Metadata | null;
  evaluation: FilterEvaluation | null;
  match: MatchResult | null;
  evidenceCoverage: number | null;
};

interface DiscoveredJobsProps {
  token: string;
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

export default function DiscoveredJobs({
  token,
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
  return (
    <>
      <h2>Discovered jobs</h2>
      {pendingCount > 0 && (
        <p role="status">
          {pendingCount} jobs awaiting current evaluations. Refresh jobs after
          the worker finishes.
        </p>
      )}
      <p>
        {total} available jobs — page {page} of{' '}
        {Math.max(1, Math.ceil(total / 100))}
      </p>
      <button disabled={page <= 1} onClick={onPreviousPage}>
        Previous
      </button>{' '}
      <button disabled={page * 100 >= total} onClick={onNextPage}>
        Next
      </button>
      {!profileConfigured && (
        <p>
          Load and save a candidate profile to enable eligibility filtering.
        </p>
      )}
      <p>
        {jobs.filter((job) => job.evaluation?.eligible === false).length}{' '}
        excluded of {jobs.length} loaded jobs.
      </p>
      <label>
        <input
          type="checkbox"
          checked={showExcluded}
          onChange={(e) => onShowExcludedChange(e.target.checked)}
        />
        Show excluded jobs
      </label>
      <ul>
        {jobs
          .filter((job) => showExcluded || job.evaluation?.eligible !== false)
          .map((job) => (
            <li key={job.id}>
              <strong>{job.title}</strong>— {job.company}(
              {job.location ?? 'Location unspecified'})
              {job.postedAt && `— ${new Date(job.postedAt).toLocaleString()}`}
              {job.match && job.evaluation?.eligible !== false && (
                <span>
                  {' '}
                  — <strong>Match: {job.match.score}/100</strong>
                </span>
              )}
              {' — '}
              {job.employmentType === 'UNKNOWN'
                ? 'Employment unspecified'
                : job.employmentType}
              {job.salaryMaxUsd != null &&
                ` — up to $${job.salaryMaxUsd.toLocaleString('en-US')} annual USD`}
              {job.evaluation && (
                <div>
                  <strong>
                    {job.evaluation.eligible ? 'Eligible' : 'Excluded'}
                  </strong>
                  {job.evaluation.reasons.map((reason) => (
                    <p key={reason.code}>Excluded: {reason.message}</p>
                  ))}
                  {job.evaluation.unknowns.map((unknown) => (
                    <p key={unknown.code}>Unverified: {unknown.message}</p>
                  ))}
                </div>
              )}
              {job.match && (
                <details>
                  <summary>Match breakdown ({job.match.score}/100)</summary>
                  {job.evidenceCoverage != null && (
                    <p>Applicable scoring weight: {job.evidenceCoverage}%</p>
                  )}
                  <ul>
                    {job.match.factors.map((factor) => (
                      <li key={factor.code}>
                        {factor.code.replaceAll('_', ' ')}: {factor.points}/
                        {factor.maximum} — {factor.explanation}
                      </li>
                    ))}
                  </ul>
                  {job.match.matchedSkills.length > 0 && (
                    <p>
                      Skills mentioned: {job.match.matchedSkills.join(', ')}
                    </p>
                  )}
                  {job.match.missingSkills.length > 0 && (
                    <p>
                      Skills not mentioned: {job.match.missingSkills.join(', ')}
                    </p>
                  )}
                  {job.match.warnings.map((warning) => (
                    <p key={warning}>Unverified: {warning}</p>
                  ))}
                </details>
              )}
              <JobMetadata metadata={job.metadata} />
              <JobRequirements
                key={`${job.id}:${token}`}
                id={job.id}
                token={token}
              />
              <ResumeTailoring
                key={`tailoring:${job.id}:${token}`}
                id={job.id}
                token={token}
              />
              {job.canonicalApplyUrl && (
                <a
                  href={job.canonicalApplyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Apply
                </a>
              )}
            </li>
          ))}
      </ul>
    </>
  );
}
