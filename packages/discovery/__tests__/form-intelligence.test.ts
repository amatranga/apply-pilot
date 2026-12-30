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
  formReadiness,
  summarizeMappingPreparation,
  preparationMappingStatus,
  isApprovedAnswerAwaitingControl,
  authorizationSuggestion,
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

describe('semantic answers independent of choice verification', () => {
  const visa = field(
    'Do you now, or in the future, require visa sponsorship to continue working in the United States?',
    { options: [], optionsUnknown: true }
  );
  const auth = field(
    'Are you currently eligible to work in the United States?',
    { options: [], optionsUnknown: true }
  );
  it.each([
    [false, false, false],
    [true, false, true],
    [false, true, true],
    [true, true, true],
    [true, null, true],
    [null, true, true],
    [false, null, null],
    [null, false, null],
    [null, null, null],
  ] as const)(
    'resolves now %s and future %s to %s',
    (now, future, expected) => {
      const facts = [
        {
          countryCode: 'US',
          authorizedToWork: true,
          requiresSponsorshipNow: now,
          requiresSponsorshipInFuture: future,
        },
      ];
      expect(authorizationSuggestion(visa.label, facts)).toBe(expected);
      const mapping = mapFields([visa], {
        ...sources,
        profile: { ...sources.profile, workAuthorizations: facts },
      })[0];
      expect(mapping).toMatchObject({ status: 'REVIEW', values: [] });
      expect(mapping.answerSuggestion?.text).toBe(
        expected === null ? undefined : expected ? 'Yes' : 'No'
      );
    }
  );
  it('displays profile and approved answers but never invents dropdown values', () => {
    expect(mapFields([auth], sources)[0]).toMatchObject({
      status: 'REVIEW',
      values: [],
      answerSuggestion: { text: 'Yes', source: 'PROFILE' },
    });
    const approved = {
      ...sources,
      answers: [{ question: auth.label, text: 'Yes', id: 'approved1' }],
    };
    expect(mapFields([auth], approved)[0]).toMatchObject({
      status: 'REVIEW',
      values: [],
      answerSuggestion: {
        text: 'Yes',
        source: 'ANSWER',
        referenceId: 'approved1',
      },
    });
    const known = {
      ...auth,
      optionsUnknown: false,
      options: [
        { label: 'Yes', value: 'verified-yes' },
        { label: 'No', value: 'verified-no' },
      ],
    };
    expect(mapFields([known], approved)[0]).toMatchObject({
      status: 'MAPPED',
      values: ['verified-yes'],
    });
    expect(
      mapFields([{ ...known, existing: true }], approved)[0]
    ).toMatchObject({ status: 'REVIEW', values: [] });
    expect(
      mapFields([{ ...known, optionsTruncated: true }], approved)[0]
    ).toMatchObject({ status: 'REVIEW', values: [] });
    expect(
      mapFields(
        [
          field('Country *', {
            phoneCountry: true,
            optionsUnknown: true,
            options: [],
          }),
        ],
        sources
      )[0]
    ).toMatchObject({
      status: 'REVIEW',
      values: [],
      answerSuggestion: { text: 'United States +1' },
    });
  });
  it('distinguishes answer approval from external form readiness', () => {
    const f = { ...auth, required: true };
    const optional = { ...visa, id: 'b'.repeat(64), required: false };
    const inspection = {
      version: '3',
      provider: 'GREENHOUSE' as const,
      finalUrl: f.locator.frame,
      fields: [f, optional],
      controls: [],
      warnings: [],
      partial: true,
    };
    expect(
      formReadiness(inspection, mapFields(inspection.fields, sources))
    ).toEqual({
      required: 1,
      unresolved: 1,
      approvedUnverified: 0,
      partial: true,
    });
  });
  it('shows the compensation suggestion even for unknown choices', () => {
    const f = field('What are your compensation expectations?', {
      optionsUnknown: true,
      options: [],
    });
    expect(
      mapFields([f], {
        ...sources,
        compensation: suggestCompensation(salary(125000, 150000), 150000),
      })[0]
    ).toMatchObject({
      status: 'REVIEW',
      values: [],
      suggestion: { amount: 150000 },
    });
  });
});

describe('preparation counters distinguish approved answers from control verification', () => {
  it('moves five approved answers out of attention (22 detected, 14 mapped, 2 attention, 6 optional manual-only)', () => {
    const labels = [
      'Do you live in Chicago?',
      'Are you open to hybrid work?',
      'Are you eligible to work in the United States?',
      'Do you now or in the future require sponsorship in the United States?',
      'How did you hear about us?',
    ];
    const fields = [
      ...Array.from({ length: 9 }, () => field('First name', { kind: 'TEXT' })),
      ...labels.map((label) =>
        field(label, { options: [], optionsUnknown: true })
      ),
      field('Primary Address', { kind: 'TEXT' }),
      field('Cover letter', { kind: 'FILE', required: false }),
      ...Array.from({ length: 6 }, () =>
        field('Gender identity', { required: false })
      ),
    ].map((f, i) => ({ ...f, id: i.toString(16).padStart(64, '0') }));
    const input = {
      ...sources,
      profile: { ...sources.profile, firstName: 'Example' },
      answers: labels.map((question, i) => ({
        question,
        text: i === 4 ? 'Other' : 'Yes',
        id: 'approved-' + i,
      })),
    };
    const before = mapFields(fields, { ...input, answers: [] });
    expect(summarizeMappingPreparation(fields, before)).toEqual({
      mapped: 9,
      attention: 7,
      approvedUnverified: 0,
    });
    const after = mapFields(fields, input);
    expect(summarizeMappingPreparation(fields, after)).toEqual({
      mapped: 14,
      attention: 2,
      approvedUnverified: 5,
    });
    for (const mapping of after.slice(9, 14)) {
      expect(preparationMappingStatus(mapping)).toBe('MAPPED');
      expect(mapping).toMatchObject({ status: 'REVIEW', values: [] });
    }
    // Reopening or invalidating an approval removes it from the approved sources.
    expect(
      summarizeMappingPreparation(
        fields,
        mapFields(fields, { ...input, answers: input.answers.slice(1) })
      )
    ).toEqual({ mapped: 13, attention: 3, approvedUnverified: 4 });
    const result = {
      version: '3',
      provider: 'GREENHOUSE' as const,
      finalUrl: 'https://example.com',
      fields,
      controls: [],
      warnings: [],
      partial: true,
    };
    expect(formReadiness(result, after)).toEqual({
      required: 15,
      unresolved: 6,
      approvedUnverified: 5,
      partial: true,
    });
  });
  it('does not count an unapproved suggestion, a required manual-only field, or a skipped required field as mapped', () => {
    const fields = [
      field('Are you currently eligible to work in the United States?', {
        optionsUnknown: true,
        options: [],
      }),
      field('Gender identity', { id: 'b'.repeat(64) }),
      field('Primary address', { id: 'c'.repeat(64) }),
    ];
    const mappings = mapFields(fields, sources, {
      [fields[2].id]: { mode: 'skip' },
    });
    expect(summarizeMappingPreparation(fields, mappings)).toEqual({
      mapped: 0,
      attention: 3,
      approvedUnverified: 0,
    });
    expect(isApprovedAnswerAwaitingControl(mappings[0])).toBe(false);
  });
});
