export type CompensationSuggestion = {
  status: 'REVIEW' | 'CONFLICT' | 'UNKNOWN';
  amount: number | null;
  minimum: number | null;
  maximum: number | null;
  candidateMinimum: number | null;
  message: string;
};
const valid = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n > 0;
export const roundSalary = (n: number) => Math.round(n / 5000) * 5000;
/** Use only the existing comparable base salary evidence, never guess currency or period. */
export function suggestCompensation(
  metadata: unknown,
  candidateMinimum: number | null
): CompensationSuggestion {
  const pay = (
    metadata as {
      salary?: {
        comparable?: unknown;
        currency?: unknown;
        currencyInferred?: unknown;
        period?: unknown;
        min?: unknown;
        max?: unknown;
      };
    } | null
  )?.salary;
  const minimum = valid(pay?.min) ? pay.min : null;
  const maximum = valid(pay?.max) ? pay.max : null;
  const base = { minimum, maximum, candidateMinimum, amount: null };
  if (
    !pay ||
    pay.comparable !== true ||
    pay.currency !== 'USD' ||
    pay.currencyInferred !== false ||
    pay.period !== 'YEAR' ||
    minimum === null ||
    maximum === null ||
    minimum > maximum
  )
    return {
      ...base,
      status: 'UNKNOWN',
      message:
        'No verified comparable annual USD base salary range. Review manually.',
    };
  if (candidateMinimum !== null && candidateMinimum > maximum)
    return {
      ...base,
      status: 'CONFLICT',
      message:
        'Your minimum base salary exceeds the reported maximum. Review manually.',
    };
  const rounded = roundSalary((minimum + maximum) / 2);
  return {
    ...base,
    amount: Math.min(
      maximum,
      Math.max(minimum, candidateMinimum ?? 0, rounded)
    ),
    status: 'REVIEW',
    message:
      'Suggested annual base salary: rounded midpoint, bounded by your minimum and the reported range. Review and approve for this job.',
  };
}

/** Don't suggest a target base salary in response to salary history, total pay or hourly questions. */
export function salarySuggestionForQuestion(
  suggestion: CompensationSuggestion,
  question: string
): CompensationSuggestion {
  if (
    /(?:\b(?:current|previous|prior|historical|last|past) (?:base )?(?:salary|compensation|pay)|\b(?:salary history|hourly|total compensation|total pay|bonus|commission|equity)\b)/i.test(
      question
    )
  )
    return {
      ...suggestion,
      status: 'UNKNOWN',
      amount: null,
      message:
        'This question is not a straightforward annual base salary expectation. Review manually.',
    };
  return suggestion;
}
