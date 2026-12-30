import { describe, it, expect } from 'vitest';
import {
  classifyApplicationQuestion,
  isManualOnlyQuestion,
} from '../src/application-question-policy';
import { countryByCode, countries } from '../src/countries';
import {
  WorkAuthorizationsSchema,
  CandidateProfileInputSchema,
} from '../src/candidate-profile';
import {
  suggestCompensation,
  roundSalary,
} from '../src/compensation-suggestion';
import {
  mapFields,
  validateOverrides,
  type FormField,
  type MappingSources,
} from '../src/form-mapping';
import { redactManualFields } from '../src/form-inspection-service';

const field = (label: string, patch: Partial<FormField> = {}): FormField => ({
  id: 'a'.repeat(64),
  label,
  kind: 'SELECT',
  required: true,
  options: [
    { label: 'Yes', value: 'y' },
    { label: 'No', value: 'n' },
  ],
  optionsTruncated: false,
  existing: false,
  selected: [],
  maxLength: null,
  locator: {
    frame: 'https://job-boards.greenhouse.io/test/jobs/1',
    ordinal: 0,
    name: '',
    elementId: '',
    autocomplete: '',
  },
  ...patch,
});
const sources: MappingSources = {
  profile: {
    name: 'Example',
    phoneCountryCode: 'US',
    residenceCountryCode: 'CA',
    minimumBaseSalary: 150000,
    yearsOfExperience: 8,
    workAuthorizations: [
      {
        countryCode: 'US',
        authorizedToWork: true,
        requiresSponsorshipNow: false,
        requiresSponsorshipInFuture: null,
      },
    ],
  },
  currentWork: null,
  education: null,
  resume: null,
  answers: [],
};
const salary = (min: number, max: number, patch = {}) => ({
  salary: {
    min,
    max,
    currency: 'USD',
    currencyInferred: false,
    period: 'YEAR',
    comparable: true,
    ...patch,
  },
});
describe('application field intelligence', () => {
  it.each([
    [182000, 180000],
    [182500, 185000],
    [187499, 185000],
    [187500, 190000],
  ])('rounds %s to %s', (n, r) => expect(roundSalary(n)).toBe(r));
  it('offers bounded suggestions and never guesses unsupported pay', () => {
    expect(suggestCompensation(salary(170000, 200000), 150000)).toMatchObject({
      status: 'REVIEW',
      amount: 185000,
    });
    expect(suggestCompensation(salary(175000, 200000), 150000).amount).toBe(
      190000
    );
    expect(suggestCompensation(salary(125000, 150000), 150000).amount).toBe(
      150000
    );
    expect(suggestCompensation(salary(181000, 183000), 150000).amount).toBe(
      181000
    );
    expect(suggestCompensation(salary(100000, 140000), 150000)).toMatchObject({
      status: 'CONFLICT',
      amount: null,
    });
    for (const m of [
      null,
      salary(170000, 200000, { currencyInferred: true }),
      salary(170000, 200000, { currency: 'CAD' }),
      salary(170000, 200000, { period: 'HOUR' }),
      salary(170000, 200000, { comparable: false }),
    ])
      expect(suggestCompensation(m, 150000)).toMatchObject({
        status: 'UNKNOWN',
        amount: null,
      });
  });
  it('stores explicit distinct work authorization countries and rejects unknown IDs', () => {
    expect(
      WorkAuthorizationsSchema.safeParse(sources.profile.workAuthorizations)
        .success
    ).toBe(true);
    expect(
      WorkAuthorizationsSchema.safeParse([
        ...sources.profile.workAuthorizations!,
        ...sources.profile.workAuthorizations!,
      ]).success
    ).toBe(false);
    expect(
      CandidateProfileInputSchema.shape.phoneCountryCode.safeParse(
        'not-country'
      ).success
    ).toBe(false);
    expect(countryByCode('US')?.aliases).toContain('USA');
    expect(
      countries.filter((c) => c.phoneCode === '+1').length
    ).toBeGreaterThan(1);
  });
  it('maps precise custom choice labels from approved answers only', () => {
    const q = field('How did you hear about us?', {
      custom: true,
      options: [
        { label: 'LinkedIn', value: 'li' },
        { label: 'Other Job Board (Please Specify Below)', value: 'other' },
      ],
    });
    const s = {
      ...sources,
      answers: [
        {
          id: 'a',
          question: q.label,
          text: 'Other Job Board (Please Specify Below)',
        },
      ],
    };
    expect(mapFields([q], s)[0]).toMatchObject({
      status: 'MAPPED',
      values: ['other'],
      source: 'ANSWER',
      referenceId: 'a',
    });
    expect(mapFields([{ ...q, optionsUnknown: true }], s)[0].status).toBe(
      'REVIEW'
    );
    expect(
      mapFields(
        [
          {
            ...q,
            options: [
              ...q.options,
              { label: q.options[1].label, value: 'duplicate' },
            ],
          },
        ],
        s
      )[0].status
    ).toBe('REVIEW');
  });
  it('uses exact country and calling-code context, never generic or ambiguous +1', () => {
    const f = field('Country', {
      phoneCountry: true,
      options: [
        { label: '🇺🇸 United States +1', value: 'us' },
        { label: 'Canada +1', value: 'ca' },
      ],
    });
    expect(mapFields([f], sources)[0]).toMatchObject({
      status: 'MAPPED',
      values: ['us'],
    });
    expect(mapFields([{ ...f, phoneCountry: false }], sources)[0].status).toBe(
      'MISSING'
    );
    expect(
      mapFields(
        [{ ...f, options: [{ label: '+1', value: 'one' }] }],
        sources
      )[0].status
    ).toBe('REVIEW');
    expect(
      mapFields(
        [
          {
            ...f,
            label: 'Country of residence',
            phoneCountry: false,
            options: [
              { label: 'United States', value: 'us' },
              { label: 'Canada', value: 'ca' },
            ],
          },
        ],
        sources
      )[0].values
    ).toEqual(['ca']);
  });
  it('proposes explicit country-specific work authorization for review and preserves unknown future sponsorship', () => {
    const auth = field(
      'Are you currently eligible to work in the United States?'
    );
    expect(mapFields([auth], sources)[0]).toMatchObject({
      status: 'REVIEW',
      source: 'PROFILE',
      values: ['y'],
    });
    const visa = field(
      'Do you now, or in the future, require visa sponsorship to work in the United States?'
    );
    expect(mapFields([visa], sources)[0].values).toEqual([]);
    expect(
      mapFields([visa], {
        ...sources,
        profile: {
          ...sources.profile,
          workAuthorizations: [
            {
              countryCode: 'US',
              authorizedToWork: true,
              requiresSponsorshipNow: false,
              requiresSponsorshipInFuture: false,
            },
          ],
        },
      })[0]
    ).toMatchObject({ status: 'REVIEW', values: ['n'] });
    expect(
      mapFields([field('Are you eligible to work?')], sources)[0].values
    ).toEqual([]);
  });
  it.each([
    'Gender identity',
    'Racial/ethnic background',
    'Do you identify as transgender?',
    'Sexual orientation',
    'Disability or chronic condition',
    'Veteran status',
    'I agree to the terms',
  ])('rejects manual and approved values for %s', (label) => {
    const f = field(label, { required: false });
    expect(isManualOnlyQuestion(label)).toBe(true);
    const overrides = { [f.id]: { mode: 'manual' as const, values: ['y'] } };
    expect(validateOverrides([f], overrides)).toContain('Manual only');
    expect(
      mapFields(
        [f],
        { ...sources, answers: [{ id: 'x', question: label, text: 'Yes' }] },
        overrides
      )[0]
    ).toMatchObject({ status: 'MANUAL_ONLY', values: [] });
    expect(
      redactManualFields({
        version: '2',
        provider: 'GREENHOUSE',
        finalUrl: f.locator.frame,
        fields: [{ ...f, selected: ['y'], existing: true }],
        controls: [],
        warnings: [],
        partial: false,
      }).fields[0]
    ).toMatchObject({
      manualOnly: true,
      selected: [],
      options: [],
      existing: false,
    });
  });
  it('requires explicit approved compensation answer rather than mapping override', () => {
    const f = field('What are your compensation expectations?', {
      kind: 'TEXT',
    });
    const compensation = suggestCompensation(salary(170000, 200000), 150000);
    const overrides = {
      [f.id]: { mode: 'manual' as const, values: ['150000'] },
    };
    expect(classifyApplicationQuestion(f.label)).toBe('COMPENSATION');
    expect(validateOverrides([f], overrides)).toContain(
      'Review and approve compensation'
    );
    expect(
      mapFields([f], { ...sources, compensation }, overrides)[0]
    ).toMatchObject({
      status: 'REVIEW',
      values: [],
      suggestion: { amount: 185000 },
    });
    expect(
      mapFields([f], {
        ...sources,
        compensation,
        answers: [{ id: 'approved', question: f.label, text: '185000' }],
      })[0]
    ).toMatchObject({ status: 'MAPPED', source: 'ANSWER', values: ['185000'] });
  });
});
