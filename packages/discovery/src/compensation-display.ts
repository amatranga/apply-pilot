/** Presentation only: never use reported amounts as normalized salary inputs. */
import type { JobMetadata, Pay } from './job-metadata';

export type CompensationInput = {
  metadata?: Pick<JobMetadata, 'salary'> | null;
  salaryMinUsd?: number | null;
  salaryMaxUsd?: number | null;
};

export type CompensationDisplay = {
  text: string;
  note: string | null;
  /** True only for an existing comparable annual USD maximum. */
  filterable: boolean;
};

const valid = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

function range(min: unknown, max: unknown, code: string | null) {
  const low = valid(min) ? min : null;
  const high = valid(max) ? max : null;
  if (low !== null && high !== null && low > high) return null;
  const format = (amount: number) =>
    (code === 'USD' ? '$' : '') +
    amount.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return low !== null && high !== null
    ? low === high
      ? format(low)
      : `${format(low)}–${format(high)}`
    : low !== null
      ? `From ${format(low)}`
      : high !== null
        ? `Up to ${format(high)}`
        : null;
}

export function formatCompensation(
  input: CompensationInput
): CompensationDisplay {
  const pay: Pay | null | undefined = input.metadata?.salary;
  if (pay) {
    const code = pay.currency?.trim().toUpperCase() || null;
    const amount = range(pay.min, pay.max, code);
    // Never fall back to legacy values that could contradict current evidence.
    const filterable =
      amount !== null &&
      pay.comparable === true &&
      code === 'USD' &&
      pay.period === 'YEAR' &&
      valid(pay.max) &&
      valid(input.salaryMaxUsd) &&
      Math.round(pay.max) === input.salaryMaxUsd;
    const notes: string[] = [];
    if (pay.currencyInferred) notes.push('USD inferred from source evidence');
    if (!filterable)
      notes.push(
        'Reported compensation; no comparable annual USD maximum for filtering'
      );
    return {
      text: amount
        ? `${amount}${pay.period ? ' / ' + pay.period.toLowerCase() : ' (period unspecified)'} (${code ?? 'currency unverified'})`
        : 'Reported compensation amount unverified',
      note: notes.length ? notes.join(' · ') : null,
      filterable,
    };
  }
  // Legacy records may only contain the normalized columns.
  const amount = range(input.salaryMinUsd, input.salaryMaxUsd, 'USD');
  if (amount === null)
    return { text: 'Compensation unspecified', note: null, filterable: false };
  return {
    text: `${amount} / year (USD)`,
    note: valid(input.salaryMaxUsd)
      ? null
      : 'Annual USD maximum not available for filtering',
    filterable: valid(input.salaryMaxUsd),
  };
}
