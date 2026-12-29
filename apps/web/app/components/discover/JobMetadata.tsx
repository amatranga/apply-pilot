import type { JobMetadata as Metadata } from '@applypilot/discovery';
import {
  formatCompensation,
  type CompensationInput,
} from '@applypilot/discovery/compensation-display';

import PersistentDetails from '../PersistentDetails';

type Props = CompensationInput & { id: string; metadata?: Metadata | null };

const sourceLabels = {
  provider: 'Provider field',
  salary_string: 'Provider salary text',
  description: 'Job description',
  title: 'Job title',
  highlights: 'Provider highlights',
  legacy: 'Previously stored value',
  manual: 'User-reviewed field',
  page: 'Structured job page',
};

function Evidence({
  items,
}: {
  items: Array<{ source: keyof typeof sourceLabels; text: string }>;
}) {
  return (
    <ul>
      {items.map((item, index) => (
        <li key={index}>
          {sourceLabels[item.source]}: {item.text}
        </li>
      ))}
    </ul>
  );
}

export default function JobMetadata({
  id,
  metadata,
  salaryMinUsd,
  salaryMaxUsd,
}: Props) {
  const pay = formatCompensation({ metadata, salaryMinUsd, salaryMaxUsd });
  if (!metadata) {
    return <p>Metadata evidence unavailable for this older posting.</p>;
  }
  return (
    <PersistentDetails stateKey={`job:${id}:metadata`}>
      <summary>Job metadata and evidence</summary>
      {metadata.importOrigins && (
        <div className="import-provenance">
          <h4>Manual import field sources</h4>
          <ul>
            {Object.entries(metadata.importOrigins).map(([field, origin]) => (
              <li key={field}>
                {field.replace(/([A-Z])/g, ' $1')}:{' '}
                {origin === 'page'
                  ? 'Structured job page'
                  : origin === 'user'
                    ? 'User-provided / reviewed'
                    : origin === 'description'
                      ? 'Job description'
                      : 'Unknown'}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p>Employment: {metadata.employment.value.replaceAll('_', ' ')}</p>
      <Evidence items={metadata.employment.evidence} />
      <p>Workplace: {metadata.workplace.value}</p>
      <Evidence items={metadata.workplace.evidence} />
      <p>
        Reported compensation: {pay.text}
        {pay.filterable
          ? ' — annual USD maximum available for filtering'
          : pay.note
            ? ' — ' + pay.note
            : ''}
      </p>
      {metadata.salary && <Evidence items={metadata.salary.evidence} />}
      <p>Seniority (title): {metadata.seniority?.value ?? 'Unspecified'}</p>
      <p>Experience mentions (not necessarily requirements):</p>
      {metadata.experience.length ? (
        <ul>
          {metadata.experience.map((item, index) => (
            <li key={index}>
              {item.minYears}
              {item.maxYears !== null ? `–${item.maxYears}` : ''} years (
              {item.preference}) — {sourceLabels[item.evidence.source]}:{' '}
              {item.evidence.text}
            </li>
          ))}
        </ul>
      ) : (
        <p>No explicit numerical experience mention detected.</p>
      )}
      <p>
        Explicit industry labels:{' '}
        {metadata.industries.map((item) => item.value).join(', ') ||
          'Unspecified'}
      </p>
      {metadata.industries.flatMap((item, index) => (
        <Evidence key={index} items={item.evidence} />
      ))}
      <p>
        Recognized skill mentions:{' '}
        {metadata.skills.map((item) => item.value).join(', ') ||
          'None found in supported vocabulary'}
      </p>
      {metadata.skills.length > 0 && (
        <PersistentDetails stateKey={`job:${id}:skills`}>
          <summary>Skill evidence</summary>
          <Evidence items={metadata.skills.flatMap((item) => item.evidence)} />
        </PersistentDetails>
      )}
      {metadata.warnings.map((warning) => (
        <p key={warning}>Note: {warning}</p>
      ))}
    </PersistentDetails>
  );
}
