/** Conservative parsing of reported pay. No currency conversion or annualization. */
import type {
  Evidence,
  MetadataInput,
  Pay,
  PayPeriod,
  Source,
} from './job-metadata';

const evidence = (source: Source, text: string): Evidence => ({ source, text });
const unique = <T>(xs: T[]) => [...new Set(xs)];
const lines = (value: string) =>
  value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

const maxInt = 2_147_483_647;
function amount(value: number | null | undefined): number | null {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= maxInt
    ? value
    : null;
}
function period(value: string | null | undefined): PayPeriod | null {
  const v = value?.trim().toUpperCase();
  if (v && ['YEAR', 'ANNUAL', 'YEARLY', 'ANNUALLY', 'YR'].includes(v))
    return 'YEAR';
  if (v && ['HOUR', 'HOURLY', 'HR'].includes(v)) return 'HOUR';
  if (v && ['MONTH', 'MONTHLY', 'MO'].includes(v)) return 'MONTH';
  if (v && ['WEEK', 'WEEKLY', 'WK'].includes(v)) return 'WEEK';
  if (v && ['DAY', 'DAILY'].includes(v)) return 'DAY';
  return null;
}
function currency(value: string | null | undefined): string | null {
  const v = value?.trim().toUpperCase();
  return v && /^[A-Z]{3}$/.test(v) ? v : null;
}
export function annualUsdSalary(
  value: number | null | undefined,
  code: string | null | undefined,
  unit: string | null | undefined,
): number | null {
  const valid = amount(value);
  return valid !== null && currency(code) === 'USD' && period(unit) === 'YEAR'
    ? Math.round(valid)
    : null;
}

type ParsedPay = Omit<Pay, 'comparable'> & { nonBase: boolean };
const nonBase =
  /\b(?:ote|on[- ]target earnings|total (?:compensation|pay)|estimated|estimate|bonus|commission|equity|stock|stipend|sign[- ]on)\b/i;
const codePattern = 'USD|CAD|AUD|NZD|EUR|GBP|CHF|INR|JPY|CNY|SGD|HKD|MXN';
const amountPattern =
  '(?:(?:' +
  codePattern +
  ')\\s*)?(?:US\\$|CA\\$|AU\\$|C\\$|A\\$|\\$|€|£)?\\s*(\\d+(?:,\\d{3})*(?:\\.\\d+)?)\\s*(k)?(?:\\s*(?:' +
  codePattern +
  ')\\b)?';
const rangePattern = new RegExp(
  '(' +
    amountPattern +
    ')(?:\\s*(?:[-–—]|\\bto\\b)\\s*(' +
    amountPattern +
    '))?',
  'gi',
);

function parsePay(
  text: string,
  source: Source,
  country: string | null,
): ParsedPay | null {
  // Salary strings may be unit-only rates; descriptions must be explicitly compensation-related.
  if (
    source === 'description' &&
    !/^(?:[-•*]\s*)?(?:(?:the|our|this role's|expected|estimated|target|annual|yearly|hourly|monthly|weekly|daily|base|starting|total|U\.S\.)\s+)*(?:salary|base pay|base compensation|pay range|compensation(?: range)?|total compensation|on[- ]target earnings|ote|hourly rate|annual pay|hourly pay)\b/i.test(
      text,
    )
  )
    return null;
  const units: PayPeriod[] = [];
  if (
    /\b(?:annual(?:ly)?|yearly|per year|per annum|a year)\b|\/\s*(?:yr|year)\b/i.test(
      text,
    )
  )
    units.push('YEAR');
  if (/\b(?:hourly|per hour|an hour)\b|\/\s*(?:hr|hour)\b/i.test(text))
    units.push('HOUR');
  if (/\b(?:monthly|per month|a month)\b|\/\s*(?:mo|month)\b/i.test(text))
    units.push('MONTH');
  if (/\b(?:weekly|per week|a week)\b|\/\s*(?:wk|week)\b/i.test(text))
    units.push('WEEK');
  if (/\b(?:daily|per day|a day)\b|\/\s*day\b/i.test(text)) units.push('DAY');
  const matches = [...text.matchAll(rangePattern)].filter((m) => m[0].trim());
  if (matches.length !== 1 || units.length > 1) return null;
  if (
    /(?:-|−)\s*$/.test(text.slice(0, matches[0].index ?? 0)) ||
    /\b(?:million|billion)\b/i.test(text)
  )
    return null;
  const m = matches[0];
  // With no currency marker, accept only a provider salary string or a labeled amount with a period.
  const codes = unique(
    [...text.matchAll(new RegExp('\\b(' + codePattern + ')\\b', 'gi'))].map(
      (x) => x[1].toUpperCase(),
    ),
  );
  if (/US\$/i.test(text)) codes.push('USD');
  if (/\b(?:CA|C)\$/i.test(text)) codes.push('CAD');
  if (/\b(?:AU|A)\$/i.test(text)) codes.push('AUD');
  if (/NZ\$/i.test(text)) codes.push('NZD');
  if (/HK\$/i.test(text)) codes.push('HKD');
  if (/SG\$/i.test(text)) codes.push('SGD');
  if (text.includes('€')) codes.push('EUR');
  if (text.includes('£')) codes.push('GBP');
  const distinctCodes = unique(codes);
  if (distinctCodes.length > 1) return null;
  const unrecognizedCode =
    /\b[A-Z]{3}\s+\$?\d|\d\s*[kK]?\s+[A-Z]{3}\b|\b[A-Z]{1,3}\$/.test(text) &&
    !distinctCodes.length;
  const inferred =
    !unrecognizedCode &&
    !distinctCodes.length &&
    /\$/.test(text) &&
    ['US', 'USA', 'UNITED STATES'].includes(
      country?.trim().toUpperCase() ?? '',
    );
  const curr = distinctCodes[0] ?? (inferred ? 'USD' : null);
  if (
    source === 'description' &&
    !curr &&
    !/[\$€£]/.test(text) &&
    !units.length
  )
    return null;
  if (/%|\b(?:percent|percentage)\b/i.test(text)) return null;
  const a = amount(Number(m[2].replaceAll(',', '')) * (m[3] ? 1000 : 1));
  const b = m[4]
    ? amount(Number(m[5].replaceAll(',', '')) * (m[6] ? 1000 : 1))
    : null;
  if (a === null || (m[4] && (b === null || b < a))) return null;
  // Reject ambiguous shorthand such as $120-150k rather than interpret as $120.
  if (b !== null && Boolean(m[3]) !== Boolean(m[6]) && Math.min(a, b) < 1000)
    return null;
  const upTo = /\b(?:up to|maximum|max)\b/i.test(text);
  const from =
    /\b(?:starting at|from|minimum|min|at least)\b/i.test(text) ||
    /\d\s*k?\s*\+/i.test(text);
  if ((upTo && from) || (b !== null && (upTo || from))) return null;
  return {
    min: upTo ? null : a,
    max: b ?? (from ? null : a),
    currency: curr,
    currencyInferred: inferred,
    period: units[0] ?? null,
    nonBase: nonBase.test(text),
    evidence: [evidence(source, text)],
  };
}

function reportedPay(pay: ParsedPay): Omit<Pay, 'comparable'> {
  return {
    min: pay.min,
    max: pay.max,
    currency: pay.currency,
    currencyInferred: pay.currencyInferred,
    period: pay.period,
    evidence: pay.evidence,
  };
}

function sameBounds(a: ParsedPay, b: ParsedPay) {
  return (
    (a.min == null || b.min == null || a.min === b.min) &&
    (a.max == null || b.max == null || a.max === b.max) &&
    (a.period == null || b.period == null || a.period === b.period) &&
    (a.currency == null || b.currency == null || a.currency === b.currency)
  );
}

export function extractSalary(
  input: MetadataInput,
  warnings: string[],
): Pay | null {
  const p = input.provider;
  const descriptionClaims = lines(input.description ?? '')
    .map((line) => parsePay(line, 'description', p?.country ?? null))
    .filter((x): x is ParsedPay => x !== null);
  let salaryString = p?.salaryString
    ? parsePay(p.salaryString, 'salary_string', p.country)
    : null;
  const min = amount(p?.minSalary);
  const max = amount(p?.maxSalary);
  if (salaryString && min === null && max === null && p) {
    // Text and unit fields describe the same provider salary. A source may
    // return the display string and units but omit the numeric columns.
    const code = currency(p.salaryCurrency);
    const unit = period(p.salaryPeriod);
    const disagreement =
      (code && salaryString.currency && code !== salaryString.currency) ||
      (unit && salaryString.period && unit !== salaryString.period);
    if (disagreement) {
      warnings.push(
        'Conflicting provider salary currency or period; annual USD salary withheld.',
      );
      const pay = reportedPay(salaryString);
      return {
        ...pay,
        comparable: false,
        evidence: [
          ...salaryString.evidence,
          evidence(
            'provider',
            JSON.stringify({
              currency: p.salaryCurrency,
              period: p.salaryPeriod,
            }),
          ),
        ],
      };
    }
    if (code || unit)
      salaryString = {
        ...salaryString,
        currency: code ?? salaryString.currency,
        currencyInferred: !code && salaryString.currencyInferred,
        period: unit ?? salaryString.period,
        evidence: [
          ...salaryString.evidence,
          evidence(
            'provider',
            JSON.stringify({
              currency: p.salaryCurrency,
              period: p.salaryPeriod,
            }),
          ),
        ],
      };
  }
  let structured: ParsedPay | null =
    min !== null || max !== null
      ? {
          min,
          max,
          currency: currency(p?.salaryCurrency),
          currencyInferred: false,
          period: period(p?.salaryPeriod),
          nonBase: Boolean(p?.salaryString && nonBase.test(p.salaryString)),
          evidence: [
            evidence(
              'provider',
              JSON.stringify({
                min: p?.minSalary,
                max: p?.maxSalary,
                currency: p?.salaryCurrency,
                period: p?.salaryPeriod,
              }),
            ),
          ],
        }
      : null;
  if (
    structured &&
    ((min !== null && max !== null && min > max) ||
      (p?.minSalary != null && min === null) ||
      (p?.maxSalary != null && max === null))
  ) {
    warnings.push('Invalid provider salary bounds; not comparable.');
    const pay = reportedPay(structured);
    return { ...pay, comparable: false };
  }
  if (structured && salaryString && sameBounds(structured, salaryString)) {
    // Fill missing units only when the string actually supplies matching monetary bounds.
    const overlaps =
      (structured.min != null && structured.min === salaryString.min) ||
      (structured.max != null && structured.max === salaryString.max);
    if (overlaps)
      structured = {
        ...structured,
        min:
          salaryString.min === null
            ? null
            : (structured.min ?? salaryString.min),
        max:
          salaryString.max === null
            ? null
            : (structured.max ?? salaryString.max),
        currency: structured.currency ?? salaryString.currency,
        currencyInferred: !structured.currency && salaryString.currencyInferred,
        period: structured.period ?? salaryString.period,
        nonBase: structured.nonBase || salaryString.nonBase,
        evidence: [...structured.evidence, ...salaryString.evidence],
      };
  }
  const candidates = [
    ...(structured ? [structured] : []),
    ...(salaryString ? [salaryString] : []),
    ...descriptionClaims,
  ];
  if (!candidates.length) {
    warnings.push('Salary not found in a supported format.');
    return null;
  }
  const comparable = (x: ParsedPay) =>
    x.currency === 'USD' && x.period === 'YEAR' && !x.nonBase;
  // A conflicting source should not silently create an annual salary exclusion.
  const relevant = candidates.filter((x) => !x.nonBase);
  const conflict = relevant.some((a, i) =>
    relevant.slice(i + 1).some((b) => !sameBounds(a, b)),
  );
  const preferred = candidates.find(comparable) ?? candidates[0];
  const chosen = {
    ...preferred,
    min: relevant.some(
      (x) => x.min === null && x.max !== null && x.max === preferred.max,
    )
      ? null
      : preferred.min,
    max: relevant.some(
      (x) => x.max === null && x.min !== null && x.min === preferred.min,
    )
      ? null
      : preferred.max,
  };
  const isNonBase = chosen.nonBase;
  const pay = reportedPay(chosen);
  if (conflict) {
    warnings.push('Conflicting salary evidence; annual USD salary withheld.');
    return {
      ...pay,
      comparable: false,
      evidence: candidates.flatMap((x) => x.evidence),
    };
  }
  // If the JD describes this same amount as estimated/total/variable compensation,
  // a provider's unqualified salary must not become a hard base-salary exclusion.
  const ambiguousBase = candidates.some(
    (x) => x.nonBase && sameBounds(x, chosen),
  );
  const isComparable = comparable(chosen) && !ambiguousBase;
  if (ambiguousBase)
    warnings.push(
      'Reported compensation may not be base salary; annual base salary withheld.',
    );
  if (!isComparable && !ambiguousBase)
    warnings.push(
      isNonBase
        ? 'Reported compensation may not be base salary.'
        : 'Salary found but currency or pay period is not comparable annual USD.',
    );
  if (chosen.currencyInferred)
    warnings.push(
      'USD inferred from the dollar symbol and explicit US job country (not the search country).',
    );
  return {
    ...pay,
    comparable: isComparable,
    evidence: ambiguousBase
      ? candidates.flatMap((x) => x.evidence)
      : pay.evidence,
  };
}
