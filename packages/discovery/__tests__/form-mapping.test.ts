import { describe, expect, it } from 'vitest';
import { CandidateProfileInputSchema } from '../src/candidate-profile';
import {
  detectProvider,
  mapFields,
  validateOverrides,
  FormActionSchema,
  type FormField,
  type MappingSources,
  type Overrides,
} from '../src/form-mapping';
const field = (
  label: string,
  kind: FormField['kind'] = 'TEXT',
  patch: Partial<FormField> = {}
): FormField => ({
  id: 'a'.repeat(64),
  label,
  kind,
  required: true,
  options: [],
  existing: false,
  selected: [],
  optionsTruncated: false,
  maxLength: null,
  locator: {
    frame: 'https://jobs.lever.co/company/id',
    ordinal: 0,
    elementId: '',
    name: '',
    autocomplete: '',
  },
  ...patch,
});
const sources: MappingSources = {
  profile: {
    name: 'Alex Example',
    firstName: 'Alex',
    lastName: 'Example',
    email: 'alex@example.com',
    phone: '555-0100',
    location: 'Chicago, IL',
    linkedinUrl: 'https://www.linkedin.com/in/example',
    githubUrl: 'https://github.com/example',
    yearsOfExperience: 8,
    minimumBaseSalary: 150000,
  },
  currentWork: { employer: 'Example', title: 'Engineer' },
  education: {
    institution: 'Example University',
    degree: 'BS',
    fieldOfStudy: 'Computer Science',
  },
  resume: { id: 'r1', label: 'Current approved resume' },
  answers: [
    {
      question: 'Describe your React experience.',
      text: 'I built React forms.',
      id: 'a1',
    },
  ],
};
const map = (f: FormField, overrides: Overrides = {}) =>
  mapFields([f], sources, overrides)[0];
describe('form mapping', () => {
  it.each([
    ['First name *', 'Alex'],
    ['Last name', 'Example'],
    ['Email address', 'alex@example.com'],
    ['Location', 'Chicago, IL'],
    ['Years of experience', '8'],
    ['Current employer', 'Example'],
    ['School', 'Example University'],
  ])('maps exact field %s from persisted profile or career', (label, value) => {
    expect(map(field(label))).toMatchObject({
      status: 'MAPPED',
      values: [value],
    });
  });
  it('never guesses family names or ambiguous career records', () => {
    expect(
      mapFields([field('Last name')], {
        ...sources,
        profile: { ...sources.profile, lastName: null },
      })[0].status
    ).toBe('MISSING');
    expect(
      mapFields([field('Current employer')], {
        ...sources,
        currentWork: null,
      })[0].status
    ).toBe('MISSING');
    expect(map(field('City')).status).toBe('MISSING');
  });
  it('uses approved artifacts only and exact question equality', () => {
    expect(map(field('Resume/CV', 'FILE'))).toMatchObject({
      source: 'RESUME',
      referenceId: 'r1',
    });
    expect(
      map(field('Describe your React experience?', 'TEXTAREA'))
    ).toMatchObject({ source: 'ANSWER', referenceId: 'a1' });
    expect(
      map(field('Describe your React and Docker experience?', 'TEXTAREA'))
        .source
    ).toBeNull();
    expect(
      mapFields([field('Resume', 'FILE')], { ...sources, resume: null })[0]
        .status
    ).toBe('MISSING');
  });
  it('keeps consent, salary, demographic and authorization declarations manual', () => {
    for (const label of [
      'Work authorization',
      'Desired salary',
      'Will you need sponsorship?',
    ])
      expect(map(field(label)).status).toBe('REVIEW');
    for (const label of ['Gender', 'I agree to the terms', 'Date of birth'])
      expect(map(field(label)).status).toBe('MANUAL_ONLY');
    expect(map(field('Desired salary')).message).toContain('not an answer');
    expect(
      map(field('Existing email', 'EMAIL', { existing: true })).status
    ).toBe('REVIEW');
  });
  it('maps unique exact options and validates overrides', () => {
    const f = field('Location', 'SELECT', {
      options: [
        { label: 'Chicago, IL', value: 'chi' },
        { label: 'New York', value: 'ny' },
      ],
    });
    expect(map(f)).toMatchObject({ status: 'MAPPED', values: ['chi'] });
    const override: Overrides = { [f.id]: { mode: 'manual', values: ['ny'] } };
    expect(map(f, override)).toMatchObject({
      source: 'MANUAL',
      values: ['ny'],
    });
    expect(
      validateOverrides([f], {
        [f.id]: { mode: 'manual', values: ['invented'] },
      })
    ).toContain('available option');
    expect(
      validateOverrides([f], { ['b'.repeat(64)]: { mode: 'skip' } })
    ).toContain('no longer present');
    expect(map(f, { [f.id]: { mode: 'skip' } }).status).toBe('MISSING');
    expect(
      map({ ...f, required: false }, { [f.id]: { mode: 'skip' } }).status
    ).toBe('SKIPPED');
    expect(
      validateOverrides([field('Resume', 'FILE')], {
        [f.id]: { mode: 'manual', values: ['C:/resume.pdf'] },
      })
    ).toContain('manual handling');
  });
  it('does not count a declined required checkbox as a completed mapping', () => {
    const f = field('I agree', 'CHECKBOX');
    expect(
      validateOverrides([f], { [f.id]: { mode: 'manual', values: ['false'] } })
    ).toContain('Required checkbox');
    expect(
      validateOverrides([{ ...f, required: false }], {
        [f.id]: { mode: 'manual', values: ['false'] },
      })
    ).toBeNull();
  });
  it('does not trust conflicting autocomplete/labels or provider lookalike domains', () => {
    const f = field('First name', 'TEXT', {
      locator: { ...field('x').locator, autocomplete: 'family-name' },
    });
    expect(map(f).status).toBe('MISSING');
    expect(detectProvider('https://boards.greenhouse.io/company/jobs/1')).toBe(
      'GREENHOUSE'
    );
    expect(detectProvider('https://jobs.lever.co/company/id')).toBe('LEVER');
    expect(detectProvider('https://jobs.ashbyhq.com/company/id')).toBe('ASHBY');
    expect(
      detectProvider('https://jobs.ashbyhq.com.evil.example/company/id')
    ).toBe('GENERIC');
  });
  it('rejects invalid override payloads and unsafe profile links', () => {
    expect(
      FormActionSchema.safeParse({
        action: 'inspect',
        url: 'https://example.com',
      }).success
    ).toBe(false);
    expect(
      FormActionSchema.safeParse({
        action: 'save',
        runId: 'run',
        revision: 1,
        overrides: { bad: { mode: 'skip' } },
      }).success
    ).toBe(false);
    expect(
      CandidateProfileInputSchema.shape.linkedinUrl.safeParse(
        'javascript:alert(1)'
      ).success
    ).toBe(false);
    expect(
      CandidateProfileInputSchema.shape.email.safeParse('abc').success
    ).toBe(false);
  });
});
