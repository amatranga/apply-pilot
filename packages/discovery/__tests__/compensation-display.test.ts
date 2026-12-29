import { describe, expect, it } from 'vitest';
import { formatCompensation } from '../src/compensation-display';
import {
  enrichJobMetadata,
  metadataColumns,
  type Pay,
  type ProviderMetadata,
} from '../src/job-metadata';
import { filterJob } from '../src/filtering';

const pay = (overrides: Partial<Pay> = {}): Pay => ({
  min: 150000,
  max: 190000,
  currency: null,
  currencyInferred: false,
  period: 'YEAR',
  comparable: false,
  evidence: [],
  ...overrides,
});

describe('compensation display (independent of eligibility)', () => {
  it('shows the IPSY-style provider range without assuming USD or enabling salary exclusion', () => {
    const provider: ProviderMetadata = {
      employmentTypes: ['FULLTIME'],
      employmentType: 'Full-time',
      minSalary: 150000,
      maxSalary: 190000,
      salaryCurrency: null,
      salaryPeriod: 'YEAR',
      salaryString: '150K–190K a year',
      country: null,
      remote: true,
      location: 'Anywhere',
      highlights: { qualifications: [], responsibilities: [], benefits: [] },
    };
    const metadata = enrichJobMetadata({
      title: 'Engineer',
      description: null,
      provider,
    });
    const columns = metadataColumns(metadata);
    expect(columns.salaryMaxUsd).toBeNull();
    const result = formatCompensation({ metadata, ...columns });
    expect(result.text).toBe('150,000–190,000 / year (currency unverified)');
    expect(result.filterable).toBe(false);
    expect(result.note).toContain('no comparable annual USD maximum');
    const filtered = filterJob(
      { company: 'Example', ...columns },
      {
        excludedCompanies: [],
        workplaceTypes: ['REMOTE'],
        employmentTypes: ['FULL_TIME'],
        minimumBaseSalary: 200000,
      }
    );
    expect(filtered.eligible).toBe(true);
    expect(filtered.unknowns).toContainEqual(
      expect.objectContaining({ code: 'SALARY_UNKNOWN' })
    );
  });
  it('shows comparable USD salary and leaves minimum salary filtering unchanged', () => {
    const metadata = { salary: pay({ currency: 'USD', comparable: true }) };
    const result = formatCompensation({
      metadata,
      salaryMinUsd: 150000,
      salaryMaxUsd: 190000,
    });
    expect(result).toEqual({
      text: '$150,000–$190,000 / year (USD)',
      note: null,
      filterable: true,
    });
    expect(
      filterJob(
        {
          company: 'Example',
          workplaceType: 'REMOTE',
          employmentType: 'FULL_TIME',
          salaryMaxUsd: 190000,
        },
        {
          excludedCompanies: [],
          workplaceTypes: ['REMOTE'],
          employmentTypes: ['FULL_TIME'],
          minimumBaseSalary: 200000,
        }
      ).eligible
    ).toBe(false);
  });
  it.each([
    [
      pay({ min: 75, max: 95, currency: 'USD', period: 'HOUR' }),
      '$75–$95 / hour (USD)',
    ],
    [pay({ currency: 'CAD' }), '150,000–190,000 / year (CAD)'],
    [
      pay({ min: 2000, max: 3000, currency: 'EUR', period: 'MONTH' }),
      '2,000–3,000 / month (EUR)',
    ],
    [pay({ max: null, currency: 'USD' }), 'From $150,000 / year (USD)'],
    [pay({ min: null, currency: 'USD' }), 'Up to $190,000 / year (USD)'],
    [
      pay({ min: 95, max: 95, currency: 'USD', period: 'HOUR' }),
      '$95 / hour (USD)',
    ],
    [
      pay({ min: 72.5, max: 98.75, currency: 'USD', period: 'HOUR' }),
      '$72.5–$98.75 / hour (USD)',
    ],
    [
      pay({ currency: 'USD', period: null }),
      '$150,000–$190,000 (period unspecified) (USD)',
    ],
  ] as const)(
    'preserves bounds, units and currency: %j',
    (salary, expected) => {
      expect(formatCompensation({ metadata: { salary } })).toMatchObject({
        text: expected,
        filterable: false,
      });
    }
  );
  it('prefers current reported data rather than contradicting it with legacy columns', () => {
    const result = formatCompensation({
      metadata: { salary: pay({ currency: 'CAD' }) },
      salaryMinUsd: 140000,
      salaryMaxUsd: 160000,
    });
    expect(result.text).toBe('150,000–190,000 / year (CAD)');
    expect(result.filterable).toBe(false);
  });
  it('does not present conflicting or invalid values as usable base compensation', () => {
    expect(
      formatCompensation({
        metadata: { salary: pay({ currency: 'USD', comparable: false }) },
        salaryMaxUsd: 190000,
      }).filterable
    ).toBe(false);
    expect(
      formatCompensation({
        metadata: { salary: pay({ currency: 'USD', comparable: true }) },
        salaryMaxUsd: 200000,
      }).filterable
    ).toBe(false);
    expect(
      formatCompensation({
        metadata: { salary: pay({ min: 200000, max: 150000 }) },
      }).text
    ).toBe('Reported compensation amount unverified');
  });
  it('labels inferred currency rather than silently treating it as an explicit source field', () => {
    const result = formatCompensation({
      metadata: {
        salary: pay({
          currency: 'USD',
          currencyInferred: true,
          comparable: true,
        }),
      },
      salaryMaxUsd: 190000,
    });
    expect(result.note).toContain('USD inferred');
    expect(result.filterable).toBe(true);
  });
  it('falls back to existing normalized columns for legacy postings', () => {
    expect(
      formatCompensation({ salaryMinUsd: 100000, salaryMaxUsd: 120000 }).text
    ).toBe('$100,000–$120,000 / year (USD)');
    expect(
      formatCompensation({ metadata: { salary: null }, salaryMaxUsd: 120000 })
        .text
    ).toBe('Up to $120,000 / year (USD)');
    expect(formatCompensation({ salaryMinUsd: 100000 }).filterable).toBe(false);
    expect(formatCompensation({})).toEqual({
      text: 'Compensation unspecified',
      note: null,
      filterable: false,
    });
  });
});
