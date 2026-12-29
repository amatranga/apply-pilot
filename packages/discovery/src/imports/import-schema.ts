import { z } from 'zod';

export const MaxDescription = 100_000;
export const MaxUrl = 8000;

export function validJobUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !!url.hostname
    );
  } catch {
    return false;
  }
}

const url = z
  .string()
  .trim()
  .max(MaxUrl)
  .refine(validJobUrl, 'Use an HTTP(S) URL without credentials.');
const description = z.string().trim().max(MaxDescription);

export const InitialImportSchema = z
  .object({
    sourceUrl: url.nullable(),
    description: description.default(''),
    retrieveUrl: z.boolean().default(false),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.sourceUrl && !value.description)
      ctx.addIssue({
        code: 'custom',
        path: ['description'],
        message: 'Provide a job URL or paste the job description.',
      });
    if (value.retrieveUrl && !value.sourceUrl)
      ctx.addIssue({
        code: 'custom',
        path: ['sourceUrl'],
        message: 'Provide a URL to retrieve.',
      });
  });

const amount = z.number().finite().positive().max(2_147_483_647).nullable();
const paySchema = z
  .object({
    min: amount,
    max: amount,
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/)
      .nullable(),
    period: z.enum(['YEAR', 'MONTH', 'WEEK', 'DAY', 'HOUR']).nullable(),
    baseSalaryConfirmed: z.boolean(),
  })
  .strict();

export const DraftSchema = z
  .object({
    title: z.string().trim().max(250),
    company: z.string().trim().max(250),
    description,
    sourceUrl: url.nullable(),
    applyUrl: url.nullable(),
    location: z.string().trim().max(250).nullable(),
    postedAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
    workplaceType: z.enum(['REMOTE', 'HYBRID', 'ONSITE', 'UNKNOWN']),
    employmentType: z.enum(['FULL_TIME', 'CONTRACT', 'PART_TIME', 'UNKNOWN']),
    compensation: paySchema.nullable(),
  })
  .strict();
export type ReviewedJobImport = z.infer<typeof DraftSchema>;
export type InitialJobImport = z.infer<typeof InitialImportSchema>;
export type ImportIssue = {
  field: string;
  severity: 'error' | 'warning';
  message: string;
};
export type Origin = 'page' | 'description' | 'user' | 'unknown';
export const fields = [
  'title',
  'company',
  'description',
  'sourceUrl',
  'applyUrl',
  'location',
  'postedAt',
  'workplaceType',
  'employmentType',
  'compensation',
] as const;
export const OriginsSchema = z
  .object(
    Object.fromEntries(
      fields.map((field) => [
        field,
        z.enum(['page', 'description', 'user', 'unknown']),
      ])
    ) as Record<
      (typeof fields)[number],
      z.ZodEnum<['page', 'description', 'user', 'unknown']>
    >
  )
  .strict();
export type FieldOrigins = z.infer<typeof OriginsSchema>;
export const OriginSnapshotSchema = z
  .object({
    draft: DraftSchema,
    origins: OriginsSchema,
    warnings: z.array(z.string().max(500)).max(20),
    salaryCurrencyInferred: z.boolean(),
  })
  .strict();
export const OriginProofSchema = z
  .object({
    snapshot: OriginSnapshotSchema,
    proof: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export type OriginProof = z.infer<typeof OriginProofSchema>;
export const ReviewRequestSchema = z
  .object({ draft: DraftSchema, original: OriginProofSchema })
  .strict();
export const PreviewRequestSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('initial'), input: InitialImportSchema }).strict(),
  z.object({ mode: z.literal('review'), review: ReviewRequestSchema }).strict(),
]);
export const ConfirmRequestSchema = ReviewRequestSchema.extend({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  resolution: z.discriminatedUnion('action', [
    z.object({ action: z.literal('create') }).strict(),
    z
      .object({ action: z.literal('link'), jobId: z.string().min(1).max(150) })
      .strict(),
    z
      .object({
        action: z.literal('update'),
        jobId: z.string().min(1).max(150),
      })
      .strict(),
  ]),
}).strict();

export function validateDraft(
  draft: ReviewedJobImport,
  now = new Date()
): ImportIssue[] {
  const issues: ImportIssue[] = [];
  const issue = (
    field: string,
    severity: ImportIssue['severity'],
    message: string
  ) => issues.push({ field, severity, message });
  for (const [field, label] of [
    ['title', 'Job title'],
    ['company', 'Company'],
    ['description', 'Job description'],
  ] as const) {
    if (!draft[field]) issue(field, 'error', label + ' is required.');
  }
  if (!draft.applyUrl)
    issue(
      'applyUrl',
      'warning',
      'No application URL. You can prepare a draft but must supply a URL before application approval.'
    );
  if (!draft.postedAt)
    issue(
      'postedAt',
      'warning',
      'Original posting date unknown; import date will not replace it.'
    );
  else {
    const date = new Date(draft.postedAt + 'T00:00:00.000Z');
    if (
      !Number.isFinite(+date) ||
      date.toISOString().slice(0, 10) !== draft.postedAt ||
      date > now
    )
      issue(
        'postedAt',
        'error',
        'Enter a valid posting date that is not in the future.'
      );
  }
  if (draft.workplaceType === 'UNKNOWN')
    issue('workplaceType', 'warning', 'Workplace type not established.');
  if (draft.employmentType === 'UNKNOWN')
    issue('employmentType', 'warning', 'Employment type not established.');
  const pay = draft.compensation;
  if (!pay || (pay.min === null && pay.max === null))
    issue('compensation', 'warning', 'Compensation unspecified.');
  else {
    if (pay.min !== null && pay.max !== null && pay.min > pay.max)
      issue(
        'compensation',
        'error',
        'Minimum compensation cannot exceed maximum compensation.'
      );
    if (
      !pay.currency ||
      !pay.period ||
      !pay.baseSalaryConfirmed ||
      pay.currency !== 'USD' ||
      pay.period !== 'YEAR' ||
      pay.max === null
    )
      issue(
        'compensation',
        'warning',
        'Reported pay cannot be used as a comparable annual USD base salary maximum.'
      );
  }
  return issues;
}
