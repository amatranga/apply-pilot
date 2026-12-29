'use client';
import type { ImportPreview } from '@applypilot/discovery/imports/import-service';
import type {
  ReviewedJobImport,
  Origin,
} from '@applypilot/discovery/imports/import-schema';
import type { JobMetadata as Metadata } from '@applypilot/discovery';
import CompensationSummary from './CompensationSummary';
import JobMetadata from './JobMetadata';
import MatchBreakdown from './MatchBreakdown';
import PersistentDetails from '../PersistentDetails';

type Resolution =
  { action: 'create' } | { action: 'link' | 'update'; jobId: string };
const emptyPay = {
  min: null,
  max: null,
  currency: null,
  period: null,
  baseSalaryConfirmed: false,
} as const;
const originLabel: Record<Origin, string> = {
  page: 'Structured job page',
  description: 'Job description',
  user: 'User-provided / reviewed',
  unknown: 'Unknown',
};

export default function JobImportPreview({
  preview,
  draft,
  onChange,
  dirty,
  disabled,
  resolution,
  onResolution,
  onRevalidate,
  onConfirm,
  onCancel,
  onBack,
}: {
  preview: ImportPreview;
  draft: ReviewedJobImport;
  onChange: (d: ReviewedJobImport) => void;
  dirty: boolean;
  disabled: boolean;
  resolution: Resolution | null;
  onResolution: (r: Resolution | null) => void;
  onRevalidate: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  onBack: () => void;
}) {
  const patch = <K extends keyof ReviewedJobImport>(
    key: K,
    value: ReviewedJobImport[K]
  ) => {
    onChange({
      ...draft,
      ...(key === 'description' || key === 'sourceUrl'
        ? {
            compensation: draft.compensation && {
              ...draft.compensation,
              baseSalaryConfirmed: false,
            },
          }
        : {}),
      [key]: value,
    });
    onResolution(null);
  };
  const pay = draft.compensation ?? emptyPay;
  const patchPay = (
    value: Partial<NonNullable<ReviewedJobImport['compensation']>>
  ) => patch('compensation', { ...pay, ...value });
  const origin = (key: keyof ReviewedJobImport) => (
    <small className="muted">
      {JSON.stringify(draft[key]) === JSON.stringify(preview.draft[key])
        ? originLabel[preview.origins[key]]
        : 'Edited — review again'}
    </small>
  );
  const exact = preview.duplicates.some((d) => d.exact);
  const canConfirm = !disabled && !dirty && preview.valid && !!resolution;
  return (
    <>
      <p className="muted">
        Review the posting before saving. Unknown values are allowed; title,
        company and description are required.
      </p>
      {preview.original.snapshot.warnings.map((warning, index) => (
        <p className="notice" role="status" key={index}>
          {warning}
        </p>
      ))}
      <fieldset className="import-fields" disabled={disabled}>
        <div className="import-grid">
          <label>
            Job title{' '}
            <input
              required
              value={draft.title}
              maxLength={250}
              onChange={(e) => patch('title', e.target.value)}
            />
            {origin('title')}
          </label>
          <label>
            Company{' '}
            <input
              required
              value={draft.company}
              maxLength={250}
              onChange={(e) => patch('company', e.target.value)}
            />
            {origin('company')}
          </label>
          <label>
            Source URL
            <input
              type="url"
              value={draft.sourceUrl ?? ''}
              maxLength={8000}
              onChange={(e) => patch('sourceUrl', e.target.value || null)}
            />
            {origin('sourceUrl')}
          </label>
          <label>
            Application URL
            <input
              type="url"
              value={draft.applyUrl ?? ''}
              maxLength={8000}
              onChange={(e) => patch('applyUrl', e.target.value || null)}
            />
            {origin('applyUrl')}
          </label>
          <label>
            Location
            <input
              value={draft.location ?? ''}
              maxLength={250}
              onChange={(e) => patch('location', e.target.value || null)}
            />
            {origin('location')}
          </label>
          <label>
            Posted date
            <input
              type="date"
              value={draft.postedAt ?? ''}
              onChange={(e) => patch('postedAt', e.target.value || null)}
            />
            {origin('postedAt')}
          </label>
          <label>
            Workplace type
            <select
              value={draft.workplaceType}
              onChange={(e) =>
                patch(
                  'workplaceType',
                  e.target.value as ReviewedJobImport['workplaceType']
                )
              }
            >
              {['UNKNOWN', 'REMOTE', 'HYBRID', 'ONSITE'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            {origin('workplaceType')}
          </label>
          <label>
            Employment type
            <select
              value={draft.employmentType}
              onChange={(e) =>
                patch(
                  'employmentType',
                  e.target.value as ReviewedJobImport['employmentType']
                )
              }
            >
              {['UNKNOWN', 'FULL_TIME', 'PART_TIME', 'CONTRACT'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            {origin('employmentType')}
          </label>
        </div>
        <label>
          Job description
          <textarea
            required
            value={draft.description}
            rows={8}
            maxLength={100000}
            onChange={(e) => patch('description', e.target.value)}
          />
          {origin('description')}
        </label>
        <h4>Compensation</h4>
        <div className="import-grid">
          <label>
            Minimum
            <input
              type="number"
              min="0.01"
              max="2147483647"
              step="any"
              value={pay.min ?? ''}
              onChange={(e) =>
                patchPay({
                  min: e.target.value === '' ? null : Number(e.target.value),
                  baseSalaryConfirmed: false,
                })
              }
            />
          </label>
          <label>
            Maximum
            <input
              type="number"
              min="0.01"
              max="2147483647"
              step="any"
              value={pay.max ?? ''}
              onChange={(e) =>
                patchPay({
                  max: e.target.value === '' ? null : Number(e.target.value),
                  baseSalaryConfirmed: false,
                })
              }
            />
          </label>
          <label>
            Currency (ISO code)
            <input
              value={pay.currency ?? ''}
              placeholder="Unknown"
              maxLength={3}
              onChange={(e) =>
                patchPay({
                  currency: e.target.value.toUpperCase() || null,
                  baseSalaryConfirmed: false,
                })
              }
            />
          </label>
          <label>
            Pay period
            <select
              value={pay.period ?? ''}
              onChange={(e) =>
                patchPay({
                  period: (e.target.value || null) as typeof pay.period,
                  baseSalaryConfirmed: false,
                })
              }
            >
              <option value="">Unknown</option>
              {['YEAR', 'MONTH', 'WEEK', 'DAY', 'HOUR'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
        </div>
        {origin('compensation')}
        <label className="checkbox-label">
          <input
            type="checkbox"
            disabled={pay.min === null && pay.max === null}
            checked={pay.baseSalaryConfirmed}
            onChange={(e) =>
              patchPay({ baseSalaryConfirmed: e.target.checked })
            }
          />{' '}
          Confirmed base salary (not estimated or total compensation)
        </label>
        <button
          type="button"
          disabled={disabled || !draft.compensation}
          onClick={() => patch('compensation', null)}
        >
          Clear compensation
        </button>
      </fieldset>
      {dirty ? (
        <p className="notice" role="status">
          Fields changed. Review changes to refresh validation, duplicate checks
          and scores.
        </p>
      ) : (
        <>
          <div className="import-review-summary">
            <h4>Validation</h4>
            {!preview.issues.some((i) => i.severity === 'error') && (
              <p className="chip chip-success">Required fields valid</p>
            )}
            {preview.issues.map((i, index) => (
              <p
                key={index}
                className={
                  i.severity === 'error' ? 'notice notice-danger' : 'notice'
                }
              >
                {i.message}
              </p>
            ))}
            <CompensationSummary job={preview} />
            {preview.evaluation && (
              <>
                <span
                  className={
                    'chip ' +
                    (preview.evaluation.eligible
                      ? 'chip-success'
                      : 'chip-danger')
                  }
                >
                  {preview.evaluation.eligible
                    ? 'Eligible'
                    : 'Excluded — import allowed'}
                </span>
                {preview.evaluation.reasons.map((r) => (
                  <p key={r.code} className="notice notice-danger">
                    {r.message}
                  </p>
                ))}
                {preview.evaluation.unknowns.map((r) => (
                  <p key={r.code} className="notice">
                    {r.message}
                  </p>
                ))}
              </>
            )}
            {!preview.profileConfigured && (
              <p className="muted">
                Save a candidate profile to assess eligibility and matching.
              </p>
            )}
            {preview.match && (
              <MatchBreakdown
                id="manual-import-preview"
                match={preview.match}
              />
            )}
            <JobMetadata
              id="manual-import-preview"
              metadata={preview.metadata}
              salaryMinUsd={preview.salaryMinUsd}
              salaryMaxUsd={preview.salaryMaxUsd}
            />
          </div>
          {!!preview.duplicates.length && (
            <fieldset className="import-duplicates" disabled={disabled}>
              <legend>Resolve duplicate candidates</legend>
              {preview.duplicates.map((duplicate) => (
                <article className="import-duplicate" key={duplicate.id}>
                  <strong>
                    {duplicate.title} — {duplicate.company}
                  </strong>
                  <p className="muted small">
                    {duplicate.reason}.{' '}
                    {duplicate.providers.join(', ') || 'Existing posting'} ·{' '}
                    {duplicate.applicationCount} application(s)
                  </p>
                  <PersistentDetails
                    stateKey={'import-duplicate:' + duplicate.id}
                  >
                    <summary>Compare existing details</summary>
                    <div className="import-grid">
                      <div>
                        <h4>Existing</h4>
                        <p>
                          {duplicate.title} — {duplicate.company}
                        </p>
                        <p>
                          {duplicate.location ?? 'Location unknown'} ·{' '}
                          {duplicate.workplaceType} · {duplicate.employmentType}
                        </p>
                        <p>
                          {duplicate.postedAt?.slice(0, 10) ?? 'Date unknown'}
                        </p>
                        <p className="import-url">
                          {duplicate.canonicalApplyUrl ?? 'No application URL'}
                        </p>
                        <CompensationSummary
                          job={{
                            metadata: duplicate.metadata as unknown as Metadata,
                            salaryMinUsd: duplicate.salaryMinUsd,
                            salaryMaxUsd: duplicate.salaryMaxUsd,
                          }}
                        />
                        <div className="document-preview">
                          {duplicate.description ?? 'No description'}
                        </div>
                      </div>
                      <div>
                        <h4>Incoming</h4>
                        <p>
                          {draft.title} — {draft.company}
                        </p>
                        <p>
                          {draft.location ?? 'Location unknown'} ·{' '}
                          {draft.workplaceType} · {draft.employmentType}
                        </p>
                        <p>{draft.postedAt ?? 'Date unknown'}</p>
                        <p className="import-url">
                          {draft.applyUrl ?? 'No application URL'}
                        </p>
                        <CompensationSummary job={preview} />
                        <div className="document-preview">
                          {draft.description}
                        </div>
                      </div>
                    </div>
                  </PersistentDetails>
                  <label className="checkbox-label">
                    <input
                      type="radio"
                      name="import-resolution"
                      disabled={exact && !duplicate.exact}
                      checked={
                        resolution?.action === 'link' &&
                        resolution.jobId === duplicate.id
                      }
                      onChange={() =>
                        onResolution({ action: 'link', jobId: duplicate.id })
                      }
                    />{' '}
                    Link to existing job (keep current details)
                  </label>
                  <label className="checkbox-label">
                    <input
                      type="radio"
                      name="import-resolution"
                      disabled={
                        (exact && !duplicate.exact) ||
                        duplicate.activePreparation
                      }
                      checked={
                        resolution?.action === 'update' &&
                        resolution.jobId === duplicate.id
                      }
                      onChange={() =>
                        onResolution({ action: 'update', jobId: duplicate.id })
                      }
                    />{' '}
                    Update existing job with the reviewed details
                  </label>
                  {duplicate.activePreparation && (
                    <p className="muted small">
                      An application preparation run is active. Updates are
                      disabled until it finishes.
                    </p>
                  )}
                  <p className="muted small">
                    Updating replaces the reviewed job snapshot. Existing
                    preparation records remain; changed inputs may require new
                    review.
                  </p>
                </article>
              ))}
              {!exact && (
                <label className="checkbox-label">
                  <input
                    type="radio"
                    name="import-resolution"
                    checked={resolution?.action === 'create'}
                    onChange={() => onResolution({ action: 'create' })}
                  />{' '}
                  This is a separate opening — create a new job
                </label>
              )}
            </fieldset>
          )}
        </>
      )}
      <div className="actions import-footer">
        <button disabled={disabled} onClick={onCancel}>
          Cancel import
        </button>
        <button disabled={disabled} onClick={onBack}>
          Back to input
        </button>
        <button disabled={disabled} onClick={onRevalidate}>
          Review changes
        </button>
        <button
          className="button-primary"
          disabled={!canConfirm}
          onClick={onConfirm}
        >
          {disabled ? 'Working…' : 'Confirm import'}
        </button>
      </div>
    </>
  );
}
