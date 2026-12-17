import { describe, expect, it } from 'vitest';
import {
  enrichJobMetadata,
  enrichStoredJobMetadata,
  metadataColumns,
  type ProviderMetadata,
} from './job-metadata';

const provider = (
  overrides: Partial<ProviderMetadata> = {},
): ProviderMetadata => ({
  employmentTypes: [],
  employmentType: null,
  minSalary: null,
  maxSalary: null,
  salaryCurrency: null,
  salaryPeriod: null,
  salaryString: null,
  country: null,
  remote: null,
  location: null,
  highlights: { qualifications: [], responsibilities: [], benefits: [] },
  ...overrides,
});
const enrich = (
  description: string,
  overrides: Partial<ProviderMetadata> = {},
  title = 'Software Engineer',
) => enrichJobMetadata({ title, description, provider: provider(overrides) });

describe('deterministic job metadata', () => {
  it('uses singular employment when plural is empty or unrecognized', () => {
    expect(
      enrich('', {
        employmentTypes: ['UNSPECIFIED'],
        employmentType: 'Full-time',
      }).employment.value,
    ).toBe('FULL_TIME');
  });
  it('falls back to explicit employment labels', () => {
    expect(enrich('Job Type: Contractor').employment.value).toBe('CONTRACT');
    expect(enrich('Employment type: Part-time').employment.value).toBe(
      'PART_TIME',
    );
  });
  it('leaves conflicting employment claims unknown', () => {
    expect(
      enrich('Job Type: Full-time', { employmentType: 'Part-time' }).employment
        .value,
    ).toBe('UNKNOWN');
    expect(
      enrich('', { employmentTypes: ['FULL_TIME', 'PART_TIME'] }).employment
        .value,
    ).toBe('UNKNOWN');
    expect(
      enrich('', { employmentTypes: ['FULL_TIME', 'INTERNSHIP'] }).employment
        .value,
    ).toBe('UNKNOWN');
    expect(enrich('Job Type: not full-time').employment.value).toBe('UNKNOWN');
  });
  it('does not treat incidental words as job type', () => {
    expect(
      enrich('Manage contractor relationships and mentor full-time employees.')
        .employment.value,
    ).toBe('UNKNOWN');
  });
  it('does not assume false remote flag means on-site', () => {
    expect(enrich('', { remote: false }).workplace.value).toBe('UNKNOWN');
    expect(
      enrich('Work arrangement: Hybrid', { remote: false }).workplace.value,
    ).toBe('HYBRID');
  });
  it('withholds conflicting workplace evidence', () => {
    expect(enrich('Location: Hybrid', { remote: true }).workplace.value).toBe(
      'UNKNOWN',
    );
  });
  it('recognizes the observed hourly response without annualizing', () => {
    const result = enrich('', {
      minSalary: 80,
      maxSalary: 120,
      salaryPeriod: 'HOUR',
      salaryString: '80–120 an hour',
      employmentType: 'Contractor',
    });
    expect(result.salary?.min).toBe(80);
    expect(result.salary?.max).toBe(120);
    expect(result.salary?.period).toBe('HOUR');
    expect(result.salary?.currency).toBeNull();
    expect(metadataColumns(result).salaryMaxUsd).toBeNull();
    expect(result.employment.value).toBe('CONTRACT');
  });
  it('keeps the provider annual USD range', () => {
    const result = enrich('', {
      minSalary: 150000,
      maxSalary: 180000,
      salaryCurrency: 'USD',
      salaryPeriod: 'YEAR',
    });
    expect(metadataColumns(result).salaryMinUsd).toBe(150000);
    expect(metadataColumns(result).salaryMaxUsd).toBe(180000);
  });
  it('recovers currency and period from matching provider text', () => {
    const result = enrich('', {
      minSalary: 150000,
      maxSalary: 180000,
      salaryString: 'USD 150k–180k annually',
    });
    expect(metadataColumns(result).salaryMaxUsd).toBe(180000);
    expect(result.salary?.evidence.map((e) => e.source)).toContain(
      'salary_string',
    );
  });
  it('recovers an explicit description range', () => {
    const result = enrich('Base salary: USD 150,000 – 180,000 per year');
    expect(metadataColumns(result).salaryMaxUsd).toBe(180000);
    expect(result.salary?.evidence[0].source).toBe('description');
  });
  it('identifies contextually inferred USD, not a search country assumption', () => {
    const result = enrich('Base salary: $150k–$180k a year', { country: 'US' });
    expect(result.salary?.currencyInferred).toBe(true);
    expect(metadataColumns(result).salaryMaxUsd).toBe(180000);
    expect(
      metadataColumns(enrich('Base salary: $150k–$180k a year')).salaryMaxUsd,
    ).toBeNull();
  });
  it('leaves foreign currency and unspecified pay periods unfilterable', () => {
    expect(
      metadataColumns(
        enrich('Salary: CAD 150k–180k annually', { country: 'US' }),
      ).salaryMaxUsd,
    ).toBeNull();
    expect(
      metadataColumns(enrich('Salary: USD 150k–180k')).salaryMaxUsd,
    ).toBeNull();
  });
  it('does not make a maximum from a starting salary', () => {
    const result = enrich('Base salary: starting at USD 150k per year');
    expect(metadataColumns(result).salaryMinUsd).toBe(150000);
    expect(metadataColumns(result).salaryMaxUsd).toBeNull();
  });
  it('recognizes an explicitly capped salary', () => {
    const result = enrich('Salary: up to USD 180k annually');
    expect(metadataColumns(result).salaryMinUsd).toBeNull();
    expect(metadataColumns(result).salaryMaxUsd).toBe(180000);
  });
  it('does not reuse a provider maximum when description only asserts a floor', () => {
    const result = enrich('Salary: starting at USD 150k annually', {
      minSalary: 150000,
      maxSalary: 150000,
      salaryCurrency: 'USD',
      salaryPeriod: 'YEAR',
    });
    expect(metadataColumns(result).salaryMaxUsd).toBeNull();
  });
  it('withholds conflicting pay ranges and retains both sources', () => {
    const result = enrich('Base salary: USD 150k–180k annually', {
      minSalary: 90000,
      maxSalary: 120000,
      salaryCurrency: 'USD',
      salaryPeriod: 'YEAR',
    });
    expect(metadataColumns(result).salaryMaxUsd).toBeNull();
    expect(result.salary?.evidence.length).toBe(2);
  });
  it('does not compare OTE or estimated compensation', () => {
    expect(
      metadataColumns(enrich('Total compensation: USD 150k–180k annually'))
        .salaryMaxUsd,
    ).toBeNull();
    expect(
      metadataColumns(
        enrich('Estimated salary: USD 150k–180k annually', {
          minSalary: 150000,
          maxSalary: 180000,
          salaryCurrency: 'USD',
          salaryPeriod: 'YEAR',
        }),
      ).salaryMaxUsd,
    ).toBeNull();
    expect(
      metadataColumns(
        enrich('', {
          minSalary: 150000,
          maxSalary: 180000,
          salaryCurrency: 'USD',
          salaryPeriod: 'YEAR',
          salaryString: 'Estimated salary USD 150k–180k a year',
        }),
      ).salaryMaxUsd,
    ).toBeNull();
  });
  it('rejects invalid ranges and incidental monetary figures', () => {
    expect(
      metadataColumns(
        enrich('', {
          minSalary: 180000,
          maxSalary: 150000,
          salaryCurrency: 'USD',
          salaryPeriod: 'YEAR',
        }),
      ).salaryMaxUsd,
    ).toBeNull();
    expect(
      metadataColumns(enrich('Salary: USD 180k–150k annually')).salaryMaxUsd,
    ).toBeNull();
    expect(
      metadataColumns(enrich('Manage annual salary budgets of USD 150k.'))
        .salaryMaxUsd,
    ).toBeNull();
    expect(
      metadataColumns(enrich('Salary: USD 120–150k annually')).salaryMaxUsd,
    ).toBeNull();
  });
  it('extracts experience ranges, explicit industries, title seniority and skill mentions', () => {
    const result = enrich(
      '5–7 years of software engineering experience.\nIndustry: Financial Services\nReact, C#, C++, .NET, JavaScript, SQL and MongoDB.',
      {
        highlights: {
          qualifications: ['Experience with Node.js'],
          responsibilities: [],
          benefits: [],
        },
      },
      'Senior Engineer',
    );
    expect(result.experience[0]).toMatchObject({ minYears: 5, maxYears: 7 });
    expect(result.industries[0].value).toBe('Financial Services');
    expect(result.seniority?.value).toBe('Senior');
    expect(result.skills.map((x) => x.value)).toContain('Node.js');
    expect(result.skills.map((x) => x.value)).toContain('C#');
    expect(result.skills.map((x) => x.value)).toContain('C++');
    expect(result.skills.map((x) => x.value)).not.toContain('Java');
  });
  it('does not infer industry or experience from incidental terms', () => {
    const result = enrich(
      'We develop software for healthcare companies. Founded 10 years ago.',
    );
    expect(result.industries).toEqual([]);
    expect(result.experience).toEqual([]);
  });
  it('handles empty descriptions with unknowns and no fabricated values', () => {
    const result = enrich('');
    expect(result.salary).toBeNull();
    expect(result.employment.value).toBe('UNKNOWN');
    expect(result.skills).toEqual([]);
  });
  it('preserves known legacy fields and recovers missing data locally', () => {
    const result = enrichStoredJobMetadata({
      title: 'Senior Engineer',
      description: 'Job Type: Full-time\nBase salary: USD 150k–180k annually',
      employmentType: 'UNKNOWN',
      workplaceType: 'REMOTE',
      salaryMinUsd: null,
      salaryMaxUsd: null,
    });
    expect(metadataColumns(result).employmentType).toBe('FULL_TIME');
    expect(metadataColumns(result).salaryMaxUsd).toBe(180000);
    expect(result.workplace.evidence[0].source).toBe('legacy');
    const legacy = enrichStoredJobMetadata({
      title: 'Engineer',
      description: null,
      employmentType: 'CONTRACT',
      workplaceType: 'REMOTE',
      salaryMinUsd: 100000,
      salaryMaxUsd: 125000,
    });
    expect(metadataColumns(legacy).salaryMaxUsd).toBe(125000);
    expect(legacy.salary?.evidence[0].source).toBe('legacy');
  });
  it('recovers a provider salary string with separate currency and period hints', () => {
    const result = enrich('', {
      salaryString: '150k–180k',
      salaryCurrency: 'USD',
      salaryPeriod: 'YEAR',
    });
    expect(metadataColumns(result).salaryMaxUsd).toBe(180000);
    const conflict = enrich('', {
      salaryString: 'CAD 150k–180k',
      salaryCurrency: 'USD',
      salaryPeriod: 'YEAR',
    });
    expect(metadataColumns(conflict).salaryMaxUsd).toBeNull();
  });
});
