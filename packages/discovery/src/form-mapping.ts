import { z } from 'zod';
import {
  countryByCode,
  countryMatches,
  countryKey,
  countries,
} from './countries';
import {
  classifyApplicationQuestion,
  isManualOnlyQuestion,
} from './application-question-policy';
import type { WorkAuthorization } from './candidate-profile';
import {
  salarySuggestionForQuestion,
  type CompensationSuggestion,
} from './compensation-suggestion';

export const INSPECTOR_VERSION = '3';
export const MAX_FIELDS = 150;
export const MAX_OPTIONS = 300;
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
    optionsUnknown: z.boolean().optional(),
    custom: z.boolean().optional(),
    phoneCountry: z.boolean().optional(),
    manualOnly: z.boolean().optional(),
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
      action: z.literal('import-questions'),
      runId: z.string().min(1).max(100),
      revision: z.number().int().nonnegative(),
      fieldIds: z
        .array(z.string().regex(/^[a-f0-9]{64}$/))
        .min(1)
        .max(MAX_FIELDS),
      narrative: z.boolean().optional(),
    })
    .strict(),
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
    phoneCountryCode?: string | null;
    residenceCountryCode?: string | null;
    workAuthorizations?: WorkAuthorization[];
    location?: string | null;
    headline?: string | null;
    linkedinUrl?: string | null;
    githubUrl?: string | null;
    yearsOfExperience: number | null;
    minimumBaseSalary: number | null;
  };
  compensation?: CompensationSuggestion;
  currentWork: { employer: string; title: string } | null;
  education: {
    institution: string;
    degree: string;
    fieldOfStudy: string;
  } | null;
  resume: { id: string; label: string } | null;
  coverLetter?: { id: string; text: string; label: string } | null;
  answers: { question: string; text: string; id: string }[];
};
export type FieldMapping = {
  fieldId: string;
  status: 'MAPPED' | 'MISSING' | 'REVIEW' | 'SKIPPED' | 'MANUAL_ONLY';
  source:
    | 'PROFILE'
    | 'CAREER'
    | 'RESUME'
    | 'COVER_LETTER'
    | 'ANSWER'
    | 'MANUAL'
    | null;
  values: string[];
  referenceId?: string;
  message: string;
  suggestion?: CompensationSuggestion;
  /** Semantic answer for review; never a verified external control value. */
  answerSuggestion?: {
    text: string;
    source: 'PROFILE' | 'CAREER' | 'ANSWER';
    referenceId?: string;
  };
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
    .normalize('NFKC')
    .replace(/[‘’]/g, "'")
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
  if (field.manualOnly || isManualOnlyQuestion(field.label))
    return 'Manual only — complete directly on the employer site.';
  if (classifyApplicationQuestion(field.label) === 'COMPENSATION')
    return 'Review and approve compensation in Application answers for this job.';
  if (isCoverLetterField(field))
    return 'Review and approve the cover letter in Application materials.';
  if (field.kind === 'FILE' || field.kind === 'UNSUPPORTED')
    return 'This field requires manual handling on the employer site.';
  if (!values.length || values.some((v) => !v.trim() || v.length > MAX_VALUE))
    return 'Enter a non-empty value.';
  const multi =
    field.kind === 'MULTI_SELECT' || field.kind === 'CHECKBOX_GROUP';
  if ((!multi && values.length !== 1) || new Set(values).size !== values.length)
    return 'Select a valid number of distinct values.';
  if ((field.optionsTruncated || field.optionsUnknown) && isChoice(field))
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
function countryFieldKind(field: FormField) {
  return field.phoneCountry ||
    /^(?:phone country|phone country code|calling code|dialing code|dialling code|telephone country code|country calling code)$/.test(
      normalizeLabel(field.label)
    )
    ? 'phone'
    : /^(?:country of residence|residence country|current country)$/.test(
          normalizeLabel(field.label)
        )
      ? 'residence'
      : null;
}

/** Import questions, not contact/document fields or ambiguous controls. Optional
 * questions can be imported explicitly; all imported questions default to manual. */
export function isCoverLetterField(field: FormField) {
  return /^(?:cover letter|covering letter)(?: (?:upload|file|text))?$/.test(
    normalizeLabel(field.label)
  );
}
export function isImportableQuestion(field: FormField) {
  if (
    field.manualOnly ||
    isManualOnlyQuestion(field.label) ||
    !['TEXT', 'TEXTAREA', 'NUMBER', 'SELECT', 'RADIO'].includes(field.kind) ||
    profileKey(field) ||
    countryFieldKind(field) ||
    isCoverLetterField(field)
  )
    return false;
  const label = normalizeLabel(field.label);
  if (
    /^(?:unlabelled field|country|(?:primary|home|street|mailing|email) address|address(?: line [12])?|city|state|zip(?: code)?|postal code|resume|cover letter|phone|email)$/.test(
      label
    )
  )
    return false;
  return (
    classifyApplicationQuestion(field.label) !== 'OTHER' ||
    /[?]/.test(field.label) ||
    /^(?:tell us|describe|explain|please (?:describe|explain|confirm|provide|share)|list|additional information|anything else|what|why|how|are you|do you|have you|will you|can you|would you)\b/i.test(
      label
    ) ||
    field.kind === 'TEXTAREA'
  );
}

export function questionLabel(label: string) {
  return label.replace(/\s*\*+\s*$/, '').trim();
}

/**
 * A current, approved answer can be attached to a field even if its external
 * control cannot safely be resolved. This is complete for preparation only;
 * never promote the underlying mapping to MAPPED or fabricate option values.
 */
export function isApprovedAnswerAwaitingControl(mapping?: FieldMapping) {
  return (
    mapping?.status === 'REVIEW' &&
    mapping.source === 'ANSWER' &&
    mapping.answerSuggestion?.source === 'ANSWER' &&
    !!mapping.answerSuggestion.referenceId &&
    !!mapping.answerSuggestion.text.trim()
  );
}

export function preparationMappingStatus(
  mapping: FieldMapping
): FieldMapping['status'] {
  return isApprovedAnswerAwaitingControl(mapping) ? 'MAPPED' : mapping.status;
}

export function summarizeMappingPreparation(
  fields: FormField[],
  mappings: FieldMapping[]
) {
  const counts = { mapped: 0, attention: 0, approvedUnverified: 0 };
  for (const field of fields) {
    const mapping = mappings.find((m) => m.fieldId === field.id);
    if (!mapping) {
      counts.attention++;
      continue;
    }
    if (isApprovedAnswerAwaitingControl(mapping)) counts.approvedUnverified++;
    const status = preparationMappingStatus(mapping);
    if (status === 'MAPPED') counts.mapped++;
    else if (
      status === 'MISSING' ||
      status === 'REVIEW' ||
      (status === 'MANUAL_ONLY' && field.required)
    )
      counts.attention++;
  }
  return counts;
}

export function formReadiness(
  result: InspectionResult,
  mappings: FieldMapping[]
) {
  const required = result.fields.filter((f) => f.required);
  const unresolved = required.filter(
    (f) => mappings.find((m) => m.fieldId === f.id)?.status !== 'MAPPED'
  );
  return {
    required: required.length,
    // Includes unresolved external controls even when their answers are approved.
    unresolved: unresolved.length,
    approvedUnverified: unresolved.filter((f) =>
      isApprovedAnswerAwaitingControl(mappings.find((m) => m.fieldId === f.id))
    ).length,
    partial: result.partial || !result.fields.length,
  };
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
    const category = classifyApplicationQuestion(field.label);
    // This precedes overrides, existing/default values and approved answers.
    if (field.manualOnly || isManualOnlyQuestion(field.label))
      return {
        ...base,
        values: [],
        status: 'MANUAL_ONLY',
        message: field.required
          ? 'Manual only — required; complete directly on the employer site.'
          : 'Manual only — optional; left untouched on the employer site.',
      };
    const answers = sources.answers.filter(
      (answer) =>
        normalizeLabel(answer.question) === normalizeLabel(field.label)
    );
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
    if (
      override?.mode === 'manual' &&
      category !== 'COMPENSATION' &&
      !isCoverLetterField(field)
    ) {
      const issue = validateManual(field, override.values);
      return issue
        ? review(issue)
        : mapped('MANUAL', override.values, 'User-saved mapping.');
    }
    if (field.kind === 'UNSUPPORTED')
      return review('Unsupported custom control; inspect manually.');
    const incomplete =
      isChoice(field) &&
      (field.optionsUnknown || field.optionsTruncated || !field.options.length);
    const existing = field.existing && !field.phoneCountry;
    const unresolved = (message: string) =>
      incomplete
        ? 'Available choices are unknown or incomplete; verify on the employer site.'
        : existing
          ? 'Employer form has an existing/default value; verify before replacing it.'
          : message;
    const semantic = (
      text: string,
      source: 'PROFILE' | 'CAREER' | 'ANSWER',
      message: string,
      referenceId?: string
    ): FieldMapping => ({
      ...review(unresolved(message)),
      source,
      answerSuggestion: {
        text,
        source,
        ...(referenceId ? { referenceId } : {}),
      },
    });
    // Approved answers use only one unique exact display label (never a guessed option/value).
    const resolve = (text: string) => {
      if (incomplete || existing) return null;
      if (isChoice(field)) {
        const matches = field.options.filter(
          (o) => o.value && normalizeLabel(o.label) === normalizeLabel(text)
        );
        if (matches.length !== 1) return null;
        return [matches[0].value];
      }
      if (!canText(field)) return null;
      // Compensation is allowed here only via a current approved Answer, not a mapping override.
      const issue =
        category === 'COMPENSATION'
          ? validateManual({ ...field, label: 'Approved answer' }, [text])
          : validateManual(field, [text]);
      return issue ? null : [text];
    };
    if (category === 'COMPENSATION') {
      const approved = answers.length === 1 ? resolve(answers[0].text) : null;
      if (approved)
        return mapped(
          'ANSWER',
          approved,
          'Current explicitly approved job-specific compensation answer. Review before filling.',
          answers[0].id
        );
      if (answers.length === 1)
        return semantic(
          answers[0].text,
          'ANSWER',
          'Approved compensation answer needs field-format or option verification.',
          answers[0].id
        );
      if (answers.length > 1)
        return review('Multiple approved answers match this field.');
      return {
        ...review(
          'Review compensation in Application answers. Profile minimum is not an answer.'
        ),
        ...(sources.compensation
          ? {
              suggestion: salarySuggestionForQuestion(
                sources.compensation,
                field.label
              ),
            }
          : {}),
      };
    }
    if (isCoverLetterField(field)) {
      if (existing)
        return review(
          'Employer form already contains a value; verify before replacing it.'
        );
      if (!sources.coverLetter)
        return field.required
          ? missing('Approve a current cover letter in Application materials.')
          : review('Optional cover letter; prepare one or skip this field.');
      if (field.kind === 'FILE')
        return mapped(
          'COVER_LETTER',
          [sources.coverLetter.label],
          'Current approved cover letter (reference only; no file uploaded).',
          sources.coverLetter.id
        );
      if (['TEXT', 'TEXTAREA'].includes(field.kind)) {
        const issue = validateManual({ ...field, label: 'Approved document' }, [
          sources.coverLetter.text,
        ]);
        return issue
          ? review(issue)
          : mapped(
              'COVER_LETTER',
              [sources.coverLetter.text],
              'Current approved cover letter (no field filled).',
              sources.coverLetter.id
            );
      }
      return review('Confirm cover letter control manually.');
    }
    if (field.kind === 'FILE') {
      if (existing) return review(unresolved('Verify file manually.'));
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
    if (field.kind === 'CHECKBOX' || field.kind === 'CHECKBOX_GROUP')
      return review('Confirm checkbox or incomplete choices manually.');
    if (answers.length === 1) {
      const values = resolve(answers[0].text);
      if (values)
        return mapped(
          'ANSWER',
          values,
          'Exact question matches a current approved answer.',
          answers[0].id
        );
      return semantic(
        answers[0].text,
        'ANSWER',
        'Approved answer does not match a uniquely available option or field format.',
        answers[0].id
      );
    }
    if (answers.length > 1)
      return review('Multiple approved answers match this field.');
    if (category === 'WORK_AUTHORIZATION' || category === 'SPONSORSHIP') {
      const fact = authorizationSuggestion(
        field.label,
        sources.profile.workAuthorizations ?? []
      );
      const values = fact === null ? null : resolve(fact ? 'Yes' : 'No');
      return values
        ? {
            ...mapped(
              'PROFILE',
              values,
              'Saved country-specific authorization. Review and confirm this mapping.'
            ),
            status: 'REVIEW',
            answerSuggestion: { text: fact ? 'Yes' : 'No', source: 'PROFILE' },
          }
        : fact !== null
          ? semantic(
              fact ? 'Yes' : 'No',
              'PROFILE',
              'Saved country-specific answer. Review and confirm in Application answers.'
            )
          : review(
              'Confirm country-specific authorization or sponsorship manually. No unambiguous saved answer.'
            );
    }
    if (sensitive.test(field.label))
      return review('Sensitive declaration requires explicit manual input.');
    const countryKind = countryFieldKind(field);
    if (countryKind) {
      const country = countryByCode(
        countryKind === 'phone'
          ? sources.profile.phoneCountryCode
          : sources.profile.residenceCountryCode
      );
      if (!country)
        return missing('No matching country configured in your profile.');
      const text =
        country.name +
        (countryKind === 'phone' && country.phoneCode
          ? ' ' + country.phoneCode
          : '');
      if (incomplete || existing)
        return semantic(
          text,
          'PROFILE',
          'Confirm configured country on the employer site.'
        );
      if (isChoice(field)) {
        const options = countryOptions(field, country, countryKind === 'phone');
        return options.length === 1
          ? {
              ...mapped(
                'PROFILE',
                [options[0].value],
                'Unique country option matches configured profile country.'
              ),
              ...(field.existing
                ? {
                    status: 'REVIEW' as const,
                    message:
                      'Employer form has a default country. Confirm the suggested country.',
                  }
                : {}),
            }
          : semantic(
              text,
              'PROFILE',
              'No unique country option matches your configured country.'
            );
      }
      if (countryKind === 'phone' && !country.phoneCode)
        return review('No calling code is configured for this country.');
      return canText(field)
        ? mapped(
            'PROFILE',
            [countryKind === 'phone' ? country.phoneCode! : country.name],
            'Explicit profile country.'
          )
        : review('Confirm country manually.');
    }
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
      if (incomplete || existing)
        return semantic(
          value,
          fromWork || fromEducation ? 'CAREER' : 'PROFILE',
          'Verify saved value manually.'
        );
      if (
        key === 'phone' &&
        value.startsWith('+') &&
        fields.some((f) => f.phoneCountry)
      )
        return review(
          'Separate phone-country selector detected. Confirm the national phone number (without duplicating the calling code).'
        );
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
          : semantic(
              value,
              fromWork || fromEducation ? 'CAREER' : 'PROFILE',
              'No unique exact option matches the saved value.'
            );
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
    if (incomplete || existing) return review(unresolved('Verify manually.'));
    return field.required
      ? missing('No reliable saved mapping.')
      : review('No reliable saved mapping; optional.');
  });
}

/** Only resolve an explicitly named country; never infer from phone, residence or job location. */
export function authorizationSuggestion(
  label: string,
  facts: WorkAuthorization[]
): boolean | null {
  if (
    /\b(?:without|not|never|unable|prohibited|no sponsorship|except)\b/i.test(
      label
    )
  )
    return null;
  const normalized = countryKey(label);
  const matched = countries.filter((country) =>
    [country.name, ...country.aliases].some((alias) => {
      const key = countryKey(alias);
      if (key.length <= 3) {
        // Uppercase abbreviation required: e.g. US, not the pronoun "us".
        const escaped = alias.replace(/\./g, '\\.');
        return new RegExp('(?:^|[^A-Za-z])' + escaped + '(?:$|[^A-Za-z])').test(
          label
        );
      }
      return (' ' + normalized + ' ').includes(' ' + key + ' ');
    })
  );
  if (matched.length !== 1) return null;
  const rows = facts.filter((f) => f.countryCode === matched[0].code);
  if (rows.length !== 1) return null;
  const [row] = rows;
  if (classifyApplicationQuestion(label) === 'WORK_AUTHORIZATION')
    return row.authorizedToWork;
  // Only simple explicit temporal scope; ambiguous or visa-type questions are manual.
  const now = /\b(?:now|currently|current|at present)\b/i.test(label);
  const future =
    /\b(?:future|later|eventually)\b/i.test(label) ||
    /\bwill you require\b/i.test(label);
  if (
    !/\bsponsor(?:ship|ed)?\b/i.test(label) ||
    /\b(?:authorized|authorised|eligible|right to work)\b/i.test(label)
  )
    return null;
  if (now && future && !/\bor\b/i.test(label)) return null;
  if (now && future)
    return row.requiresSponsorshipNow === true ||
      row.requiresSponsorshipInFuture === true
      ? true
      : row.requiresSponsorshipNow === false &&
          row.requiresSponsorshipInFuture === false
        ? false
        : null;
  return now
    ? row.requiresSponsorshipNow
    : future
      ? row.requiresSponsorshipInFuture
      : null;
}
function countryOptions(
  field: FormField,
  country: NonNullable<ReturnType<typeof countryByCode>>,
  phone: boolean
) {
  const named = field.options.filter((o) => {
    if (!o.value) return false;
    const code = o.label.match(/\+\d{1,4}\b/)?.[0];
    const label = o.label
      .replace(/\+\d{1,4}\b/g, '')
      .replace(/\p{Regional_Indicator}/gu, '')
      .replace(/[()]/g, '')
      .trim();
    return (
      countryMatches(country, label) &&
      (!phone || !code || code === country.phoneCode)
    );
  });
  if (named.length) return named;
  // +1, +44, etc are shared. Never identify a country by code alone.
  if (
    phone &&
    country.phoneCode &&
    countries.filter((c) => c.phoneCode === country.phoneCode).length === 1
  )
    return field.options.filter(
      (o) => o.value && o.label.trim() === country.phoneCode
    );
  return [];
}
