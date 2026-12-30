import { z } from 'zod';

export const INSPECTOR_VERSION = '1';
export const MAX_FIELDS = 150;
export const MAX_OPTIONS = 200;
export const MAX_VALUE = 10_000;
export const FIELD_KINDS = [
  'TEXT',
  'EMAIL',
  'PHONE',
  'URL',
  'NUMBER',
  'TEXTAREA',
  'DATE',
  'SELECT',
  'MULTI_SELECT',
  'RADIO',
  'CHECKBOX',
  'CHECKBOX_GROUP',
  'FILE',
  'UNSUPPORTED',
] as const;
const option = z
  .object({ label: z.string().max(500), value: z.string().max(500) })
  .strict();
export const FormFieldSchema = z
  .object({
    id: z.string().regex(/^[a-f0-9]{64}$/),
    label: z.string().min(1).max(500),
    kind: z.enum(FIELD_KINDS),
    required: z.boolean(),
    options: z.array(option).max(MAX_OPTIONS),
    optionsTruncated: z.boolean(),
    existing: z.boolean(),
    selected: z.array(z.string().max(500)).max(MAX_OPTIONS),
    maxLength: z.number().int().positive().max(1_000_000).nullable(),
    locator: z
      .object({
        frame: z.string().max(2000),
        ordinal: z.number().int().nonnegative(),
        name: z.string().max(500),
        elementId: z.string().max(500),
        autocomplete: z.string().max(200),
      })
      .strict(),
  })
  .strict();
export type FormField = z.infer<typeof FormFieldSchema>;
export const InspectionResultSchema = z
  .object({
    version: z.string(),
    provider: z.enum(['GREENHOUSE', 'LEVER', 'ASHBY', 'GENERIC', 'WORKDAY']),
    finalUrl: z.string().max(2000),
    fields: z.array(FormFieldSchema).max(MAX_FIELDS),
    controls: z
      .array(
        z.object({
          label: z.string().max(200),
          kind: z.enum(['SUBMIT', 'NAVIGATION']),
        })
      )
      .max(40),
    warnings: z.array(z.string().max(500)).max(30),
    partial: z.boolean(),
  })
  .strict();
export type InspectionResult = z.infer<typeof InspectionResultSchema>;
export type FormProvider = InspectionResult['provider'];

export const OverrideSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('manual'),
      values: z.array(z.string().max(MAX_VALUE)).min(1).max(MAX_OPTIONS),
    })
    .strict(),
  z.object({ mode: z.literal('skip') }).strict(),
]);
export type FieldOverride = z.infer<typeof OverrideSchema>;
export const OverridesSchema = z
  .record(z.string().regex(/^[a-f0-9]{64}$/), OverrideSchema)
  .refine(
    (value) =>
      Object.keys(value).length <= MAX_FIELDS &&
      JSON.stringify(value).length <= 100_000,
    'Mapping overrides are too large.'
  );
export type Overrides = z.infer<typeof OverridesSchema>;

export const FormActionSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('inspect'),
      url: z.string().trim().min(1).max(2000),
      acknowledge: z.literal(true),
    })
    .strict(),
  z.object({ action: z.literal('recover') }).strict(),
  z
    .object({
      action: z.literal('save'),
      runId: z.string().min(1).max(100),
      revision: z.number().int().nonnegative(),
      overrides: OverridesSchema,
    })
    .strict(),
]);

export type MappingSources = {
  profile: {
    name: string;
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
    phone?: string | null;
    location?: string | null;
    headline?: string | null;
    linkedinUrl?: string | null;
    githubUrl?: string | null;
    yearsOfExperience: number | null;
    minimumBaseSalary: number | null;
  };
  currentWork: { employer: string; title: string } | null;
  education: {
    institution: string;
    degree: string;
    fieldOfStudy: string;
  } | null;
  resume: { id: string; label: string } | null;
  answers: { question: string; text: string; id: string }[];
};
export type FieldMapping = {
  fieldId: string;
  status: 'MAPPED' | 'MISSING' | 'REVIEW' | 'SKIPPED';
  source: 'PROFILE' | 'CAREER' | 'RESUME' | 'ANSWER' | 'MANUAL' | null;
  values: string[];
  referenceId?: string;
  message: string;
};

export function detectProvider(url: string): FormProvider {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/\.$/, '');
    const matches = (suffix: string) =>
      host === suffix || host.endsWith('.' + suffix);
    if (matches('greenhouse.io')) return 'GREENHOUSE';
    if (matches('lever.co')) return 'LEVER';
    if (matches('ashbyhq.com')) return 'ASHBY';
    if (matches('myworkdayjobs.com') || matches('myworkdaysite.com'))
      return 'WORKDAY';
  } catch {
    /* invalid URL isn't a known ATS */
  }
  return 'GENERIC';
}
// Conservative exact-label matching, not substring guessing.
export function normalizeLabel(s: string) {
  return s
    .toLowerCase()
    .replace(/\(\s*(required|optional)\s*\)/g, '')
    .replace(/[\s*?:!.]+$/g, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
const sensitive =
  /\b(authorized|authorization|sponsor(?:ship)?|visa|citizen(?:ship)?|nationality|veteran|military|disabilit(?:y|ies)|gender|race|ethnicity|sexual orientation|religion|age|date of birth|birth date|social security|ssn|background check|criminal|consent|certif(?:y|ication)|agree|attest|signature|pronouns|salary|compensation|pay expectation)\b/i;
const isChoice = (field: FormField) =>
  ['SELECT', 'MULTI_SELECT', 'RADIO', 'CHECKBOX_GROUP'].includes(field.kind);
const canText = (field: FormField) =>
  ['TEXT', 'EMAIL', 'PHONE', 'URL', 'NUMBER', 'TEXTAREA', 'DATE'].includes(
    field.kind
  );

export function validateManual(
  field: FormField,
  values: string[]
): string | null {
  if (field.kind === 'FILE' || field.kind === 'UNSUPPORTED')
    return 'This field requires manual handling on the employer site.';
  if (!values.length || values.some((v) => !v.trim() || v.length > MAX_VALUE))
    return 'Enter a non-empty value.';
  const multi =
    field.kind === 'MULTI_SELECT' || field.kind === 'CHECKBOX_GROUP';
  if ((!multi && values.length !== 1) || new Set(values).size !== values.length)
    return 'Select a valid number of distinct values.';
  if (field.optionsTruncated && isChoice(field))
    return 'Available choices are incomplete; handle this field manually.';
  if (
    isChoice(field) &&
    values.some(
      (v) => !field.options.some((o) => o.value === v && o.value !== '')
    )
  )
    return 'Select an available option.';
  if (field.kind === 'CHECKBOX' && !['true', 'false'].includes(values[0]))
    return 'Select checked or unchecked.';
  if (field.kind === 'CHECKBOX' && field.required && values[0] !== 'true')
    return 'Required checkbox must be explicitly checked or handled manually.';
  if (
    field.maxLength !== null &&
    values.some((v) => v.length > field.maxLength!)
  )
    return 'Value exceeds the field character limit.';
  if (
    field.kind === 'EMAIL' &&
    !z.string().email().safeParse(values[0]).success
  )
    return 'Enter a valid email address.';
  if (field.kind === 'NUMBER' && !/^-?\d+(?:\.\d+)?$/.test(values[0]))
    return 'Enter a valid number.';
  if (field.kind === 'DATE' && !/^\d{4}-\d{2}-\d{2}$/.test(values[0]))
    return 'Enter a date in YYYY-MM-DD format.';
  if (field.kind === 'URL') {
    try {
      const u = new URL(values[0]);
      if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password)
        return 'Enter an HTTP(S) URL.';
    } catch {
      return 'Enter an HTTP(S) URL.';
    }
  }
  return null;
}
export function validateOverrides(
  fields: FormField[],
  overrides: Overrides
): string | null {
  for (const [id, override] of Object.entries(overrides)) {
    const field = fields.find((f) => f.id === id);
    if (!field) return 'A mapping refers to a field that is no longer present.';
    if (override.mode === 'manual') {
      const issue = validateManual(field, override.values);
      if (issue) return field.label + ': ' + issue;
    }
  }
  return null;
}
const aliases: Record<string, string[]> = {
  firstName: ['first name', 'given name', 'legal first name', 'first-name'],
  lastName: ['last name', 'family name', 'surname', 'legal last name'],
  name: ['full name', 'name', 'legal name', 'your name'],
  email: ['email', 'email address', 'e mail', 'personal email'],
  phone: [
    'phone',
    'phone number',
    'mobile',
    'mobile phone',
    'mobile number',
    'telephone',
  ],
  location: [
    'location',
    'current location',
    'city and state',
    'city, state',
    'city / state',
  ],
  linkedinUrl: [
    'linkedin',
    'linkedin profile',
    'linkedin url',
    'linkedin profile url',
  ],
  githubUrl: ['github', 'github profile', 'github url', 'github profile url'],
  yearsOfExperience: [
    'years of experience',
    'total years of experience',
    'years of professional experience',
  ],
  employer: ['current employer', 'current company'],
  title: ['current job title', 'current title', 'current position'],
  institution: [
    'university',
    'school',
    'institution',
    'school name',
    'university name',
  ],
  degree: ['degree', 'highest degree', 'degree type'],
  fieldOfStudy: ['field of study', 'major'],
};
const autocomplete: Record<string, string> = {
  'given-name': 'firstName',
  'family-name': 'lastName',
  name: 'name',
  email: 'email',
  tel: 'phone',
};
function profileKey(field: FormField) {
  const label = normalizeLabel(field.label);
  const auto =
    field.locator.autocomplete.toLowerCase().split(/\s+/).at(-1) ?? '';
  const exact = Object.entries(aliases).find(([, patterns]) =>
    patterns.includes(label)
  )?.[0];
  const fromAuto = Object.hasOwn(autocomplete, auto)
    ? autocomplete[auto]
    : undefined;
  if (exact && fromAuto && exact !== fromAuto) return null;
  // Autocomplete is only trusted if label is not contradictory or question-like.
  return (
    exact ??
    (!field.label.includes('?') && !sensitive.test(field.label)
      ? fromAuto
      : null) ??
    null
  );
}
export function mapFields(
  fields: FormField[],
  sources: MappingSources,
  overrides: Overrides = {}
): FieldMapping[] {
  return fields.map((field): FieldMapping => {
    const base = { fieldId: field.id, values: [], source: null } as const;
    const mapped = (
      source: NonNullable<FieldMapping['source']>,
      values: string[],
      message: string,
      referenceId?: string
    ): FieldMapping => ({
      fieldId: field.id,
      status: 'MAPPED',
      source,
      values,
      message,
      ...(referenceId ? { referenceId } : {}),
    });
    const review = (message: string): FieldMapping => ({
      ...base,
      values: [],
      status: 'REVIEW',
      message,
    });
    const missing = (message: string): FieldMapping => ({
      ...base,
      values: [],
      status: 'MISSING',
      message,
    });
    const override = overrides[field.id];
    if (override?.mode === 'skip')
      return {
        ...base,
        values: [],
        status: field.required ? 'MISSING' : 'SKIPPED',
        message: field.required
          ? 'Required field skipped; needs attention.'
          : 'Optional field skipped.',
      };
    if (override?.mode === 'manual') {
      const issue = validateManual(field, override.values);
      return issue
        ? review(issue)
        : mapped('MANUAL', override.values, 'User-saved mapping.');
    }
    if (field.kind === 'UNSUPPORTED')
      return review('Unsupported custom control; inspect manually.');
    if (sensitive.test(field.label)) {
      return review(
        /\b(salary|compensation|pay expectation)\b/i.test(field.label) &&
          sources.profile.minimumBaseSalary !== null
          ? 'Confirm salary expectations manually. Profile minimum is ' +
              sources.profile.minimumBaseSalary.toLocaleString('en-US') +
              ' USD/year; it is not an answer.'
          : 'Sensitive declaration or consent; requires explicit manual input.'
      );
    }
    if (field.kind === 'FILE') {
      if (
        !/^(resume|résumé|cv|resume\/cv|resume or cv)(?:\s+(?:upload|file))?$/i.test(
          normalizeLabel(field.label)
        )
      )
        return review('File upload requires manual selection.');
      return sources.resume
        ? mapped(
            'RESUME',
            [sources.resume.label],
            'Current approved tailored resume (reference only; no file uploaded).',
            sources.resume.id
          )
        : missing('Approve the selected tailored resume first.');
    }
    if (
      field.kind === 'CHECKBOX' ||
      field.kind === 'CHECKBOX_GROUP' ||
      field.optionsTruncated
    )
      return review('Confirm checkbox or incomplete choices manually.');
    if (field.existing)
      return review(
        'Employer form has an existing/default value; verify before replacing it.'
      );
    const key = profileKey(field);
    const fromWork = key === 'employer' || key === 'title';
    const fromEducation =
      key === 'institution' || key === 'degree' || key === 'fieldOfStudy';
    if (key) {
      const raw = fromWork
        ? sources.currentWork?.[key]
        : fromEducation
          ? sources.education?.[key]
          : sources.profile[key as keyof MappingSources['profile']];
      if (raw == null || String(raw).trim() === '')
        return missing(
          'No unambiguous saved ' +
            (fromWork || fromEducation ? 'career record' : 'profile value') +
            '.'
        );
      const value = String(raw);
      if (isChoice(field)) {
        const options = field.options.filter(
          (o) => o.value && normalizeLabel(o.label) === normalizeLabel(value)
        );
        return options.length === 1
          ? mapped(
              fromWork || fromEducation ? 'CAREER' : 'PROFILE',
              [options[0].value],
              'Exact option label matches saved data.'
            )
          : review('No unique exact option matches the saved value.');
      }
      if (!canText(field)) return review('Review this field manually.');
      const issue = validateManual(field, [value]);
      return issue
        ? review(issue)
        : mapped(
            fromWork || fromEducation ? 'CAREER' : 'PROFILE',
            [value],
            'Exact field label or autocomplete matches saved data.'
          );
    }
    const answers = sources.answers.filter(
      (answer) =>
        normalizeLabel(answer.question) === normalizeLabel(field.label)
    );
    if (answers.length === 1 && canText(field)) {
      const issue = validateManual(field, [answers[0].text]);
      if (!issue)
        return mapped(
          'ANSWER',
          [answers[0].text],
          'Exact question matches a current approved answer.',
          answers[0].id
        );
      return review(issue);
    }
    return field.required
      ? missing('No reliable saved mapping.')
      : review('No reliable saved mapping; optional.');
  });
}
