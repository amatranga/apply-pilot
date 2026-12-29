import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  enrichJobMetadata,
  metadataColumns,
  type JobMetadata,
} from '../job-metadata';
import { jobIdentityKey } from '../job-identity';
import type { NormalizedJob } from '../types';
import { extractJobPage } from './extract-job-page';
import { fetchPublicJobPage } from './safe-fetch';
import {
  fields,
  validateDraft,
  DraftSchema,
  type InitialJobImport,
  type ReviewedJobImport,
  type FieldOrigins,
  type OriginProof,
  type OriginSnapshotSchema,
} from './import-schema';
import type { z } from 'zod';

export const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
type Snapshot = z.infer<typeof OriginSnapshotSchema>;

function seal(snapshot: Snapshot, secret: string) {
  return createHmac('sha256', secret)
    .update('applypilot-import-v1\n' + JSON.stringify(snapshot))
    .digest('hex');
}
export function validOriginal(original: OriginProof, secret: string) {
  const expected = Buffer.from(seal(original.snapshot, secret), 'hex');
  const supplied = Buffer.from(original.proof, 'hex');
  return (
    supplied.length === expected.length && timingSafeEqual(supplied, expected)
  );
}
const label = (text: string, pattern: RegExp) =>
  text.match(pattern)?.[1].trim().slice(0, 250) ?? '';
const unknownOrigins = () =>
  Object.fromEntries(fields.map((field) => [field, 'unknown'])) as FieldOrigins;

export async function initialDraft(
  input: InitialJobImport,
  secret: string,
  retrieve = fetchPublicJobPage
): Promise<OriginProof> {
  const warnings: string[] = [];
  let extracted: ReturnType<typeof extractJobPage>['job'] = null;
  let finalUrl: string | null = null;
  if (input.sourceUrl && (input.retrieveUrl || !input.description)) {
    try {
      const page = await retrieve(input.sourceUrl);
      const result = extractJobPage(page.html);
      extracted = result.job;
      if (result.warning) warnings.push(result.warning);
      if (extracted) finalUrl = page.finalUrl;
    } catch {
      warnings.push(
        'Could not safely retrieve the job page. Paste the job description and review the fields manually.'
      );
    }
  }
  const description = input.description || extracted?.description || '';
  const textTitle = label(
    description,
    /^(?:job title|position|role|title)\s*:\s*(.+)$/im
  );
  const textCompany = label(
    description,
    /^(?:company|employer|organization)\s*:\s*(.+)$/im
  );
  const title = textTitle || extracted?.title || '';
  const company = textCompany || extracted?.company || '';
  const metadata = enrichJobMetadata({
    title,
    description,
    provider: extracted?.provider,
  });
  const pay = metadata.salary;
  const origins = unknownOrigins();
  const byText = (fact: { evidence: Array<{ source: string }> }) =>
    fact.evidence.some((e) => e.source === 'provider') ? 'page' : 'description';
  if (title) origins.title = textTitle ? 'description' : 'page';
  if (company) origins.company = textCompany ? 'description' : 'page';
  if (description) origins.description = input.description ? 'user' : 'page';
  if (input.sourceUrl) origins.sourceUrl = 'user';
  if (input.sourceUrl) origins.applyUrl = finalUrl ? 'page' : 'user';
  if (extracted?.location) origins.location = 'page';
  if (extracted?.postedAt) origins.postedAt = 'page';
  if (metadata.workplace.value !== 'UNKNOWN')
    origins.workplaceType = byText(metadata.workplace);
  if (metadata.employment.value !== 'UNKNOWN')
    origins.employmentType = byText(metadata.employment);
  if (pay) origins.compensation = byText(pay);
  const draft = DraftSchema.parse({
    title,
    company,
    description,
    sourceUrl: input.sourceUrl,
    applyUrl: finalUrl ?? input.sourceUrl,
    location: extracted?.location ?? null,
    postedAt: extracted?.postedAt ?? null,
    workplaceType: metadata.workplace.value,
    employmentType: metadata.employment.value,
    compensation: pay
      ? {
          min: pay.min,
          max: pay.max,
          currency: pay.currency,
          period: pay.period,
          baseSalaryConfirmed: pay.comparable,
        }
      : null,
  });
  const snapshot: Snapshot = {
    draft,
    origins,
    warnings: [...warnings, ...metadata.warnings]
      .map((x) => x.slice(0, 500))
      .slice(0, 20),
    salaryCurrencyInferred: !!pay?.currencyInferred,
  };
  return { snapshot, proof: seal(snapshot, secret) };
}

const equal = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
const norm = (s: string) =>
  s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
const isKnown = (v: unknown) => v != null && v !== '' && v !== 'UNKNOWN';

export function importIdentity(draft: ReviewedJobImport) {
  const identityKey =
    jobIdentityKey(draft.applyUrl) ?? jobIdentityKey(draft.sourceUrl);
  const keys = [
    ...new Set(
      [jobIdentityKey(draft.applyUrl), jobIdentityKey(draft.sourceUrl)].filter(
        (key): key is string => !!key
      )
    ),
  ];
  // Never use a generic URL as an authoritative job identity. When no recognized
  // URL key exists, repeat imports use a content + URL fingerprint.
  const externalId = identityKey
    ? 'manual:' + identityKey
    : 'manual:content-v1:' +
      hash([
        norm(draft.company),
        norm(draft.title),
        draft.description.normalize('NFKC').trim().replace(/\s+/g, ' '),
        draft.sourceUrl,
        draft.applyUrl,
      ]);
  return { identityKey, keys, externalId };
}

export function normalizeReviewed(
  draft: ReviewedJobImport,
  original: OriginProof
) {
  const issues = validateDraft(draft);
  const base = enrichJobMetadata({
    title: draft.title,
    description: draft.description,
  });
  const unchanged = (field: keyof ReviewedJobImport) =>
    equal(draft[field], original.snapshot.draft[field]);
  const origins = unknownOrigins();
  for (const field of fields) {
    if (!isKnown(draft[field])) continue;
    // If source context changes, earlier extracted evidence is no longer
    // presented as verified. The unchanged field remains user-reviewed input.
    const contextChanged = !unchanged('description') || !unchanged('sourceUrl');
    origins[field] =
      unchanged(field) &&
      (!contextChanged || field === 'description' || field === 'sourceUrl')
        ? original.snapshot.origins[field]
        : 'user';
    if (origins[field] === 'unknown') origins[field] = 'user';
  }
  const metadata: JobMetadata = { ...base, importOrigins: origins };
  // Exact unmodified JD evidence is retained where available. Explicit reviewer
  // choices get a separate provenance entry rather than fabricated JD quotes.
  const evidence = (field: keyof FieldOrigins, value: unknown) => ({
    source: origins[field] === 'page' ? ('page' as const) : ('manual' as const),
    text: JSON.stringify(value),
  });
  metadata.workplace = {
    value: draft.workplaceType,
    evidence:
      draft.workplaceType === 'UNKNOWN'
        ? []
        : origins.workplaceType === 'description' &&
            base.workplace.value === draft.workplaceType
          ? base.workplace.evidence
          : [evidence('workplaceType', draft.workplaceType)],
  };
  metadata.employment = {
    value: draft.employmentType,
    evidence:
      draft.employmentType === 'UNKNOWN'
        ? []
        : origins.employmentType === 'description' &&
            base.employment.value === draft.employmentType
          ? base.employment.evidence
          : [evidence('employmentType', draft.employmentType)],
  };
  const pay = draft.compensation;
  if (pay && (pay.min !== null || pay.max !== null)) {
    const validRange =
      pay.min === null || pay.max === null || pay.min <= pay.max;
    const originallyInferred =
      original.snapshot.salaryCurrencyInferred &&
      equal(pay.currency, original.snapshot.draft.compensation?.currency);
    const comparable =
      validRange &&
      pay.baseSalaryConfirmed &&
      pay.currency === 'USD' &&
      pay.period === 'YEAR';
    const exactDescription =
      base.salary &&
      equal(
        {
          min: base.salary.min,
          max: base.salary.max,
          currency: base.salary.currency,
          period: base.salary.period,
          baseSalaryConfirmed: base.salary.comparable,
        },
        pay
      ) &&
      origins.compensation === 'description';
    metadata.salary = {
      min: pay.min,
      max: pay.max,
      currency: pay.currency,
      period: pay.period,
      currencyInferred: originallyInferred,
      comparable,
      evidence: exactDescription
        ? base.salary!.evidence
        : [evidence('compensation', pay)],
    };
  } else metadata.salary = null;
  // Keep original extraction warnings and explicit override/audit context.
  metadata.warnings = [
    ...new Set([
      ...original.snapshot.warnings.map((w) => 'Original extraction: ' + w),
      ...base.warnings.filter(
        (w) => !/salary|compensation|currency|pay period/i.test(w)
      ),
      ...issues.filter((i) => i.severity === 'warning').map((i) => i.message),
      ...(['workplaceType', 'employmentType', 'compensation'] as const)
        .filter((f) => origins[f] === 'user' && !unchanged(f))
        .map((f) => 'User-reviewed override: ' + f + '.'),
    ]),
  ];
  const identity = importIdentity(draft);
  const job: NormalizedJob = {
    provider: 'manual',
    externalId: identity.externalId,
    title: draft.title,
    company: draft.company,
    description: draft.description,
    location: draft.location || null,
    postedAt:
      draft.postedAt &&
      !issues.some((i) => i.field === 'postedAt' && i.severity === 'error')
        ? new Date(draft.postedAt + 'T00:00:00.000Z')
        : null,
    sourceUrl: draft.sourceUrl,
    applyUrl: draft.applyUrl,
    metadata,
    ...metadataColumns(metadata),
  };
  return { job, origins, issues, identity };
}
