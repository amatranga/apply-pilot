import { prisma, type Prisma } from '@applypilot/database';
import { CandidateProfileInputSchema } from '../candidate-profile';
import { EVALUATOR_VERSION } from '../job-evaluation';
import { filterJob } from '../filtering';
import { matchJob } from '../matching';
import { jobIdentityKey } from '../job-identity';
import { postingSnapshot } from '../job-persistence';
import {
  initialDraft,
  normalizeReviewed,
  validOriginal,
  hash,
} from './import-preview';
import type {
  ConfirmRequestSchema,
  OriginProof,
  PreviewRequestSchema,
  ReviewedJobImport,
} from './import-schema';
import type { z } from 'zod';

type DB = Prisma.TransactionClient;
type Confirm = z.infer<typeof ConfirmRequestSchema>;
export class ImportError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}
const normalizedText = (s: string) =>
  s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const selectPosting = {
  id: true,
  title: true,
  company: true,
  description: true,
  location: true,
  postedAt: true,
  workplaceType: true,
  employmentType: true,
  salaryMinUsd: true,
  salaryMaxUsd: true,
  metadata: true,
  canonicalApplyUrl: true,
  identityKey: true,
  sources: {
    select: {
      provider: true,
      externalId: true,
      sourceUrl: true,
      applyUrl: true,
    },
    orderBy: { id: 'asc' as const },
  },
  applications: {
    select: { id: true, status: true, activeRunId: true },
    orderBy: { id: 'asc' as const },
  },
} satisfies Prisma.JobPostingSelect;

async function duplicateCandidates(
  db: DB,
  draft: ReviewedJobImport,
  identity: ReturnType<typeof normalizeReviewed>['identity']
) {
  // Single-profile MVP: scan the identity/source evidence, including old
  // unkeyed postings, rather than silently overlooking a conflicting URL.
  const rows = await db.jobPosting.findMany({
    select: selectPosting,
    orderBy: { id: 'asc' },
  });
  const urls = [draft.sourceUrl, draft.applyUrl].filter(
    (url): url is string => !!url
  );
  const duplicates = rows.flatMap((row) => {
    const rowUrls = [
      row.canonicalApplyUrl,
      ...row.sources.flatMap((s) => [s.sourceUrl, s.applyUrl]),
    ].filter((url): url is string => !!url);
    const keys = [row.identityKey, ...rowUrls.map(jobIdentityKey)].filter(
      (key): key is string => !!key
    );
    const sourceMatch = row.sources.some(
      (s) => s.provider === 'manual' && s.externalId === identity.externalId
    );
    const urlMatch = identity.keys.some((key) => keys.includes(key));
    const exact = sourceMatch || urlMatch;
    const sameTitleCompany =
      !!draft.title &&
      !!draft.company &&
      normalizedText(draft.title) === normalizedText(row.title) &&
      normalizedText(draft.company) === normalizedText(row.company);
    const sameUrl = urls.some((url) => rowUrls.includes(url));
    if (!exact && !sameTitleCompany && !sameUrl) return [];
    return [
      {
        id: row.id,
        title: row.title,
        company: row.company,
        description: row.description,
        location: row.location,
        postedAt: row.postedAt?.toISOString() ?? null,
        workplaceType: row.workplaceType,
        employmentType: row.employmentType,
        salaryMinUsd: row.salaryMinUsd,
        salaryMaxUsd: row.salaryMaxUsd,
        metadata: row.metadata,
        canonicalApplyUrl: row.canonicalApplyUrl,
        identityKey: row.identityKey,
        providers: [...new Set(row.sources.map((s) => s.provider))],
        applicationCount: row.applications.length,
        activePreparation: row.applications.some(
          (a) => !!a.activeRunId || a.status === 'PREPARING'
        ),
        exact,
        reason: sourceMatch
          ? 'Existing manual source'
          : urlMatch
            ? 'Recognized job URL identity'
            : sameTitleCompany
              ? 'Same company and title; may be a different opening'
              : 'Same unrecognized URL; may be a generic listing page',
        // Includes existing canonical snapshot/source identity and workspace state,
        // not lastSeenAt, which can change from harmless rediscovery.
        fingerprint: hash(row),
      },
    ];
  });
  return duplicates.sort(
    (a, b) => Number(b.exact) - Number(a.exact) || a.id.localeCompare(b.id)
  );
}

async function buildPreview(
  db: DB,
  draft: ReviewedJobImport,
  original: OriginProof,
  secret: string
) {
  if (!validOriginal(original, secret))
    throw new ImportError(400, 'Invalid import preview. Start a new preview.');
  const { job, origins, issues, identity } = normalizeReviewed(draft, original);
  const [profile, duplicates] = await Promise.all([
    db.candidateProfile.findUnique({ where: { id: 'primary' } }),
    duplicateCandidates(db, draft, identity),
  ]);
  const parsed =
    profile &&
    CandidateProfileInputSchema.safeParse({
      name: profile.name,
      headline: profile.headline,
      location: profile.location,
      yearsOfExperience: profile.yearsOfExperience,
      skills: profile.skills,
      preferences: profile.preferences,
    });
  const candidate = parsed && parsed.success ? parsed.data : null;
  const conflicts = duplicates.filter((d) => d.exact);
  if (conflicts.length > 1)
    issues.push({
      field: 'duplicate',
      severity: 'error',
      message:
        'Several existing postings share this identity. Resolve the stored duplicates before importing.',
    });
  if (duplicates.length)
    issues.push({
      field: 'duplicate',
      severity: 'warning',
      message: 'Review the existing postings before confirming.',
    });
  const valid = !issues.some((i) => i.severity === 'error');
  const evaluation =
    candidate && valid ? filterJob(job, candidate.preferences) : null;
  const match = candidate && valid ? matchJob(job, candidate) : null;
  const fingerprint = hash([
    EVALUATOR_VERSION,
    draft,
    original.proof,
    evaluation,
    match,
    candidate,
    duplicates.map((d) => [d.id, d.exact, d.fingerprint]),
  ]);
  return {
    draft,
    original,
    origins,
    issues,
    metadata: job.metadata!,
    salaryMinUsd: job.salaryMinUsd,
    salaryMaxUsd: job.salaryMaxUsd,
    evaluation,
    match,
    profileConfigured: !!candidate,
    duplicates,
    fingerprint,
    valid,
  };
}
export type ImportPreview = Awaited<ReturnType<typeof buildPreview>>;

export async function previewImport(
  request: z.infer<typeof PreviewRequestSchema>,
  secret: string
) {
  const original =
    request.mode === 'initial'
      ? await initialDraft(request.input, secret)
      : request.review.original;
  const draft =
    request.mode === 'initial' ? original.snapshot.draft : request.review.draft;
  return buildPreview(prisma, draft, original, secret);
}

// Confirmation never refetches a URL. Recompute preview on the current DB
// snapshot, then persist in the same serializable transaction. Unique source
// and posting keys arbitrate simultaneous automated or manual imports.
export async function confirmImport(request: Confirm, secret: string) {
  try {
    return await prisma.$transaction(
      async (tx) => {
        const preview = await buildPreview(
          tx,
          request.draft,
          request.original,
          secret
        );
        if (request.fingerprint !== preview.fingerprint)
          throw new ImportError(
            409,
            'The job, candidate profile, or duplicate results changed. Review the refreshed preview before confirming.'
          );
        if (!preview.valid)
          throw new ImportError(
            422,
            'Correct validation errors before confirming.'
          );
        const { job, identity, origins } = normalizeReviewed(
          preview.draft,
          request.original
        );
        const exact = preview.duplicates.filter((d) => d.exact);
        const choice = request.resolution;
        const target =
          choice.action === 'create'
            ? null
            : preview.duplicates.find((d) => d.id === choice.jobId);
        if (choice.action !== 'create' && !target)
          throw new ImportError(
            422,
            'Select a posting from the current duplicate results.'
          );
        if (exact.length && (!target || target.id !== exact[0].id))
          throw new ImportError(
            409,
            'An existing identity must be reused. Review the duplicate.'
          );
        if (choice.action === 'update' && target?.activePreparation)
          throw new ImportError(
            409,
            'Application preparation is running. Wait until it finishes before updating job details.'
          );
        const sourceIdentity = {
          provider: 'manual',
          externalId: identity.externalId,
        };
        const sourceFields = {
          sourceUrl: job.sourceUrl,
          applyUrl: job.applyUrl,
          providerMetadata: {
            version: '1',
            action: choice.action,
            reviewedAt: new Date().toISOString(),
            origins,
            reviewed: preview.draft,
            extractionWarnings: request.original.snapshot.warnings,
            currencyInferred: !!job.metadata?.salary?.currencyInferred,
          },
        };
        if (!target) {
          const row = await tx.jobPosting.create({
            data: {
              ...postingSnapshot(job),
              identityKey: identity.identityKey,
              sources: { create: { ...sourceIdentity, ...sourceFields } },
            },
            select: { id: true },
          });
          return { jobId: row.id, created: true, updated: false };
        }

        const linkedSource = await tx.jobSourceRecord.findUnique({
          where: { provider_externalId: sourceIdentity },
        });
        if (linkedSource && linkedSource.jobPostingId !== target.id)
          throw new ImportError(
            409,
            'The manual source is linked to another posting. Refresh the preview.'
          );
        if (linkedSource)
          await tx.jobSourceRecord.update({
            where: { id: linkedSource.id },
            data: { ...sourceFields, lastSeenAt: new Date() },
          });
        else
          await tx.jobSourceRecord.create({
            data: {
              ...sourceIdentity,
              ...sourceFields,
              jobPostingId: target.id,
            },
          });
        // Explicit link keeps canonical content (including URL and date). Assign
        // an unclaimed identity only if it cannot contradict an existing key.
        const existingKey =
          target.identityKey ?? jobIdentityKey(target.canonicalApplyUrl);
        const assignKey =
          !target.identityKey &&
          (!existingKey || existingKey === identity.identityKey)
            ? identity.identityKey
            : null;
        await tx.jobPosting.update({
          where: { id: target.id },
          data: {
            lastSeenAt: new Date(),
            ...(assignKey ? { identityKey: assignKey } : {}),
            ...(choice.action === 'update' ? postingSnapshot(job) : {}),
          },
        });
        return {
          jobId: target.id,
          created: false,
          updated: choice.action === 'update',
        };
      },
      { isolationLevel: 'Serializable' }
    );
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error ? error.code : null;
    if (code === 'P2002' || code === 'P2034')
      throw new ImportError(
        409,
        'Another import or discovery changed the posting. Refresh the preview and try again.'
      );
    throw error;
  }
}
