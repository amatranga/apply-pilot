import type { JobMetadata as Metadata } from '@applypilot/discovery';

import PersistentDetails from '../PersistentDetails';

type Props = { id: string; metadata?: Metadata | null };

const sourceLabels = {
  provider: 'Provider field',
  salary_string: 'Provider salary text',
  description: 'Job description',
  title: 'Job title',
  highlights: 'Provider highlights',
  legacy: 'Previously stored value',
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

function payText(pay: NonNullable<Metadata['salary']>) {
  const format = (value: number) => value.toLocaleString('en-US');
  const range =
    pay.min !== null && pay.max !== null
      ? pay.min === pay.max
        ? format(pay.min)
        : `${format(pay.min)}–${format(pay.max)}`
      : pay.max !== null
        ? `up to ${format(pay.max)}`
        : pay.min !== null
          ? `from ${format(pay.min)}`
          : 'Amount unknown';
  return `${range} ${pay.currency ?? '(currency unspecified)'}${pay.period ? ` / ${pay.period.toLowerCase()}` : ' (period unspecified)'}`;
}

export default function JobMetadata({ id, metadata }: Props) {
  if (!metadata) {
    return <p>Metadata evidence unavailable for this older posting.</p>;
  }
  return (
    <PersistentDetails stateKey={`job:${id}:metadata`}>
      <summary>Job metadata and evidence</summary>
      <p>Employment: {metadata.employment.value.replaceAll('_', ' ')}</p>
      <Evidence items={metadata.employment.evidence} />
      <p>Workplace: {metadata.workplace.value}</p>
      <Evidence items={metadata.workplace.evidence} />
      <p>
        Reported compensation:{' '}
        {metadata.salary ? payText(metadata.salary) : 'Not found'}
        {metadata.salary &&
          (metadata.salary.comparable && metadata.salary.max !== null
            ? ' — annual USD maximum available for filtering'
            : ' — no comparable annual USD maximum for filtering')}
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
