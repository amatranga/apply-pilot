import type { EmploymentType, WorkplaceType } from './types';
import { annualUsdSalary, extractSalary } from './job-compensation';
export { annualUsdSalary } from './job-compensation';

export const METADATA_VERSION = '1';

export type Source =
  | 'provider'
  | 'salary_string'
  | 'description'
  | 'title'
  | 'highlights'
  | 'legacy'
  | 'manual'
  | 'page';
export type Evidence = { source: Source; text: string };
type Fact<T> = { value: T; evidence: Evidence[] };
export type PayPeriod = 'YEAR' | 'MONTH' | 'WEEK' | 'DAY' | 'HOUR';
export type Pay = {
  min: number | null;
  max: number | null;
  currency: string | null;
  currencyInferred: boolean;
  period: PayPeriod | null;
  comparable: boolean;
  evidence: Evidence[];
};
export type JobMetadata = {
  version: string;
  importOrigins?: Record<string, 'page' | 'description' | 'user' | 'unknown'>;
  employment: Fact<EmploymentType>;
  workplace: Fact<WorkplaceType>;
  salary: Pay | null;
  experience: Array<{
    minYears: number;
    maxYears: number | null;
    preference: 'preferred' | 'required' | 'unspecified';
    evidence: Evidence;
  }>;
  seniority: Fact<string> | null;
  industries: Array<Fact<string>>;
  skills: Array<Fact<string>>;
  warnings: string[];
};

/** Selected provider fields only; never store headers, request credentials or arbitrary responses. */
export type ProviderMetadata = {
  employmentTypes: string[];
  employmentType: string | null;
  minSalary: number | null;
  maxSalary: number | null;
  salaryCurrency: string | null;
  salaryPeriod: string | null;
  salaryString: string | null;
  country: string | null;
  remote: boolean | null;
  location: string | null;
  highlights: {
    qualifications: string[];
    responsibilities: string[];
    benefits: string[];
  };
};

export type MetadataInput = {
  title: string;
  description: string | null;
  provider?: ProviderMetadata;
};
const evidence = (source: Source, text: string): Evidence => ({ source, text });
const fact = <T>(value: T, items: Evidence[] = []): Fact<T> => ({
  value,
  evidence: items,
});
const lines = (value: string) =>
  value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
const unique = <T>(xs: T[]) => [...new Set(xs)];

function employmentValue(value: string): EmploymentType {
  switch (
    value
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, '_')
  ) {
    case 'FULLTIME':
    case 'FULL_TIME':
    case 'PERMANENT_FULL_TIME':
      return 'FULL_TIME';
    case 'PARTTIME':
    case 'PART_TIME':
      return 'PART_TIME';
    case 'CONTRACT':
    case 'CONTRACTOR':
    case 'INDEPENDENT_CONTRACTOR':
    case 'CONTRACT_TO_HIRE':
    case 'CONTRACTUAL':
    case '1099':
      return 'CONTRACT';
    default:
      return 'UNKNOWN';
  }
}

export function normalizeEmploymentType(values: string[]): EmploymentType {
  const known = unique(
    values.map(employmentValue).filter((v) => v !== 'UNKNOWN')
  );
  return known.length === 1 ? known[0] : 'UNKNOWN';
}

function extractEmployment(
  input: MetadataInput,
  warnings: string[]
): Fact<EmploymentType> {
  const p = input.provider;
  const raw = [
    ...(p?.employmentTypes ?? []),
    ...(p?.employmentType ? [p.employmentType] : []),
  ];
  const known = unique(raw.map(employmentValue).filter((x) => x !== 'UNKNOWN'));
  const providerEvidence = [
    ...(p?.employmentTypes ?? []).map((x) =>
      evidence('provider', `job_employment_types: ${x}`)
    ),
    ...(p?.employmentType
      ? [evidence('provider', `job_employment_type: ${p.employmentType}`)]
      : []),
  ];
  // Unsupported explicit alternatives (e.g. internship) are not silently converted to full time.
  const unsupported = raw.some((x) =>
    /\b(intern(?:ship)?|temporary|temp|seasonal|volunteer|other)\b/i.test(
      x.replaceAll('_', ' ')
    )
  );
  const claims: Array<{ value: EmploymentType; evidence: Evidence }> = [];
  for (const line of lines(input.description ?? '')) {
    const match =
      line.match(
        /^(?:job\s+type|employment\s+type|employment|position\s+type|job\s+status|schedule)\s*:\s*(.+)$/i
      ) ??
      line.match(
        /^(full[- ]?time|part[- ]?time|contract(?:or|[- ]to[- ]hire)?)\s*[.!]?$/i
      );
    if (!match) continue;
    if (/\b(?:not|no|non|either|negotiable)\b/i.test(match[1])) {
      claims.push({
        value: 'UNKNOWN',
        evidence: evidence('description', line),
      });
      continue;
    }
    const values =
      match[1].match(
        /full[- ]?time|part[- ]?time|contract(?:or|[- ]to[- ]hire)?|intern(?:ship)?|temporary|seasonal/gi
      ) ?? [];
    for (const value of values)
      claims.push({
        value: employmentValue(value),
        evidence: evidence('description', line),
      });
  }
  // Do not use incidental words like "contract" appearing in responsibilities.
  const textKnown = unique(
    claims.map((x) => x.value).filter((x) => x !== 'UNKNOWN')
  );
  const textUnsupported = claims.some((x) => x.value === 'UNKNOWN');
  const all = unique([...known, ...textKnown]);
  const items = [...providerEvidence, ...claims.map((x) => x.evidence)];
  if (all.length > 1 || ((unsupported || textUnsupported) && all.length)) {
    warnings.push(
      'Conflicting or multiple employment types; left unspecified.'
    );
    return fact('UNKNOWN', items);
  }
  if (!all.length)
    warnings.push('Employment type not confirmed or not supported by the MVP.');
  return fact(all[0] ?? 'UNKNOWN', items);
}

function extractWorkplace(
  input: MetadataInput,
  warnings: string[]
): Fact<WorkplaceType> {
  const claims: Array<{ value: WorkplaceType; evidence: Evidence }> = [];
  if (input.provider?.remote === true)
    claims.push({
      value: 'REMOTE',
      evidence: evidence('provider', 'job_is_remote=true'),
    });
  // False does not establish on-site vs hybrid.
  const title = input.title;
  const suffix = title.match(
    /(?:\((fully remote|remote|hybrid|on[- ]?site)\)|[-–—|]\s*(fully remote|remote|hybrid|on[- ]?site))\s*$/i
  );
  const kind = (value: string): WorkplaceType =>
    /hybrid/i.test(value)
      ? 'HYBRID'
      : /on[- ]?site/i.test(value)
        ? 'ONSITE'
        : 'REMOTE';
  if (suffix)
    claims.push({
      value: kind(suffix[1] ?? suffix[2]),
      evidence: evidence('title', suffix[0].trim()),
    });
  for (const line of lines(input.description ?? '')) {
    const match = line.match(
      /^(?:workplace(?: type)?|work arrangement|work location|location|work model)\s*:\s*(fully remote|remote|hybrid|on[- ]?site)\s*[.!]?$/i
    );
    if (match)
      claims.push({
        value: kind(match[1]),
        evidence: evidence('description', line),
      });
  }
  const values = unique(claims.map((x) => x.value));
  if (
    values.length > 1 ||
    (input.provider?.remote === false && values.includes('REMOTE'))
  ) {
    warnings.push('Conflicting workplace evidence; left unspecified.');
    return fact('UNKNOWN', [
      ...claims.map((x) => x.evidence),
      ...(input.provider?.remote === false
        ? [evidence('provider', 'job_is_remote=false')]
        : []),
    ]);
  }
  return fact(
    values[0] ?? 'UNKNOWN',
    claims.map((x) => x.evidence)
  );
}

// Deliberately finite vocabulary; skills are mentions, not verified requirements.
export const skillPatterns: ReadonlyArray<readonly [string, RegExp]> = [
  ['JavaScript', /\b(?:javascript|ecmascript)\b/i],
  ['TypeScript', /\btypescript\b/i],
  ['React', /\breact(?:\.js|js)?\b/i],
  ['Next.js', /\bnext\.?js\b/i],
  ['Node.js', /\bnode\.?js\b/i],
  ['Angular', /\bangular(?:js)?\b/i],
  ['Vue.js', /\bvue(?:\.js|js)\b/i],
  ['Python', /\bpython\b/i],
  ['Java', /\bjava\b/i],
  ['C#', /(?:^|[^\w])c#(?![#\w])/i],
  ['C++', /(?:^|[^\w])c\+\+(?![+\w])/i],
  ['.NET', /(?:^|[^\w])\.net\b/i],
  ['Rust', /\brust\b/i],
  ['SQL', /\bsql\b/i],
  ['NoSQL', /\bnosql\b/i],
  ['MongoDB', /\bmongodb\b/i],
  ['PostgreSQL', /\b(?:postgresql|postgres)\b/i],
  ['HTML', /\bhtml(?:5)?\b/i],
  ['CSS', /\bcss(?:3)?\b/i],
  ['REST APIs', /\brest(?:ful)?\s+apis?\b/i],
  ['GraphQL', /\bgraphql\b/i],
  ['AWS', /\b(?:aws|amazon web services)\b/i],
  ['Azure', /\bazure\b/i],
  ['Docker', /\bdocker\b/i],
  ['Kubernetes', /\bkubernetes\b/i],
  ['CI/CD', /\bci\s*\/\s*cd\b/i],
  ['Jest', /\bjest\b/i],
  ['Redux', /\bredux\b/i],
  ['Playwright', /\bplaywright\b/i],
  ['Git', /\bgit\b/i],
  ['Redis', /\bredis\b/i],
  ['Accessibility', /\baccessibility\b/i],
  ['Webpack', /\bwebpack\b/i],
];

export function extractExperienceMentions(
  corpus: Evidence[]
): JobMetadata['experience'] {
  const experience: JobMetadata['experience'] = [];
  for (const item of corpus) {
    for (const m of item.text.matchAll(
      /\b(\d{1,2})\s*(?:\+|(?:[-–—]|\bto\b)\s*(\d{1,2}))?\s*years?\s+(?:of\s+)?(?:(?:professional|relevant|industry|software engineering|software development|hands-on|work)\s+)?experience\b/gi
    )) {
      const minYears = Number(m[1]);
      const maxYears = m[2] ? Number(m[2]) : null;
      if (
        minYears > 40 ||
        (maxYears !== null && (maxYears < minYears || maxYears > 40))
      )
        continue;
      const start = m.index ?? 0;
      const text = item.text.slice(
        Math.max(0, start - 45),
        Math.min(item.text.length, start + m[0].length + 70)
      );
      // Keep qualifiers visible; only recognize clear preferred/required wording
      // in the same clause. Other mentions are not hard requirements.
      const clause = item.text.slice(
        Math.max(0, item.text.lastIndexOf('.', start) + 1),
        item.text.indexOf('.', start) < 0
          ? item.text.length
          : item.text.indexOf('.', start)
      );
      const preference =
        /\b(?:preferred|nice to have|bonus|desirable|a plus)\b/i.test(clause)
          ? 'preferred'
          : /\b(?:required|minimum|must have|at least)\b/i.test(clause)
            ? 'required'
            : 'unspecified';
      if (
        !experience.some(
          (x) =>
            x.minYears === minYears &&
            x.maxYears === maxYears &&
            x.evidence.text === text
        )
      )
        experience.push({
          minYears,
          maxYears,
          preference,
          evidence: evidence(item.source, text),
        });
    }
  }
  return experience;
}

/** Explicit labels only; an incidental industry word does not establish employer sector. */
export function extractIndustryLabels(
  description: string | null
): JobMetadata['industries'] {
  return lines(description ?? '').flatMap((line) => {
    const match = line.match(
      /^(?:company industry|industry|industries|sector)\s*:\s*(.{2,120})$/i
    );
    return match
      ? [fact(match[1].trim(), [evidence('description', line)])]
      : [];
  });
}

export function enrichJobMetadata(input: MetadataInput): JobMetadata {
  const warnings: string[] = [];
  const p = input.provider;
  const description = lines(input.description ?? '');
  const corpus: Evidence[] = [
    evidence('title', input.title),
    ...description.map((x) => evidence('description', x)),
    ...(p?.highlights.qualifications ?? []).map((x) =>
      evidence('highlights', x)
    ),
    ...(p?.highlights.responsibilities ?? []).map((x) =>
      evidence('highlights', x)
    ),
  ];
  const skills = skillPatterns.flatMap(([name, pattern]) => {
    const found = corpus.find((x) => pattern.test(x.text));
    // Store the exact matching span to avoid duplicating entire descriptions.
    return found
      ? [
          fact(name, [
            evidence(found.source, found.text.match(pattern)![0].trim()),
          ]),
        ]
      : [];
  });
  const experience = extractExperienceMentions(
    corpus.filter((x) => x.source !== 'title')
  );
  const senior = input.title.match(
    /\b(intern(?:ship)?|entry[- ]level|junior|jr\.?|senior|sr\.?|staff|principal|lead|director|manager)\b/i
  );
  const seniority = senior
    ? fact(senior[0], [evidence('title', senior[0])])
    : null;
  const industries = extractIndustryLabels(input.description);
  return {
    version: METADATA_VERSION,
    employment: extractEmployment(input, warnings),
    workplace: extractWorkplace(input, warnings),
    salary: extractSalary(input, warnings),
    experience: experience.slice(0, 20),
    seniority,
    industries: industries.slice(0, 10),
    skills,
    warnings,
  };
}

export function metadataColumns(metadata: JobMetadata) {
  const salary = metadata.salary;
  return {
    workplaceType: metadata.workplace.value,
    employmentType: metadata.employment.value,
    salaryMinUsd: salary?.comparable
      ? annualUsdSalary(salary.min, salary.currency, salary.period)
      : null,
    salaryMaxUsd: salary?.comparable
      ? annualUsdSalary(salary.max, salary.currency, salary.period)
      : null,
  };
}

/** Local-only, additive backfill: old normalized values cannot be reconstructed
 * from a provider payload that was never stored. Preserve those values and
 * identify their legacy origin; new discoveries replace the complete snapshot.
 */
export function enrichStoredJobMetadata(
  input: MetadataInput & {
    employmentType: EmploymentType;
    workplaceType: WorkplaceType;
    salaryMinUsd: number | null;
    salaryMaxUsd: number | null;
  }
): JobMetadata {
  const metadata = enrichJobMetadata(input);
  if (input.employmentType !== 'UNKNOWN') {
    metadata.employment = fact(input.employmentType, [
      evidence('legacy', input.employmentType),
      ...metadata.employment.evidence,
    ]);
    metadata.warnings.push(
      'Previously stored employment type retained during local backfill; original provider evidence is unavailable.'
    );
  }
  if (input.workplaceType !== 'UNKNOWN') {
    metadata.workplace = fact(input.workplaceType, [
      evidence('legacy', input.workplaceType),
      ...metadata.workplace.evidence,
    ]);
    metadata.warnings.push(
      'Previously stored workplace type retained during local backfill; original provider evidence is unavailable.'
    );
  }
  if (input.salaryMinUsd !== null || input.salaryMaxUsd !== null) {
    metadata.salary = {
      min: input.salaryMinUsd,
      max: input.salaryMaxUsd,
      currency: 'USD',
      currencyInferred: false,
      period: 'YEAR',
      comparable: true,
      evidence: [
        evidence(
          'legacy',
          JSON.stringify({ min: input.salaryMinUsd, max: input.salaryMaxUsd })
        ),
        ...(metadata.salary?.evidence ?? []),
      ],
    };
    metadata.warnings.push(
      'Previously stored annual USD salary retained during local backfill; original provider evidence is unavailable.'
    );
  }
  return metadata;
}
