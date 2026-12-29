import { prisma } from '@applypilot/database';
import { jobIdentityKey } from './job-identity';
import type { NormalizedJob } from './types';

export function postingSnapshot(job: NormalizedJob) {
  return {
    title: job.title,
    company: job.company,
    description: job.description,
    location: job.location,
    workplaceType: job.workplaceType,
    employmentType: job.employmentType,
    salaryMinUsd: job.salaryMinUsd,
    salaryMaxUsd: job.salaryMaxUsd,
    metadata: job.metadata,
    postedAt: job.postedAt,
    canonicalApplyUrl: job.applyUrl,
  };
}

// The source ID is authoritative when already linked. For new source IDs,
// a known application URL can link multiple listings to one canonical posting.
export async function persistJob(
  job: NormalizedJob
): Promise<{ id: string; created: boolean }> {
  const identityKey = jobIdentityKey(job.applyUrl);
  const sourceIdentity = { provider: job.provider, externalId: job.externalId };
  const sourceFields = {
    sourceUrl: job.sourceUrl,
    applyUrl: job.applyUrl,
    providerMetadata: job.providerMetadata,
  };
  // The discovery worker can run concurrently. The database unique constraints
  // are the ultimate arbiter; retry a collision in a new transaction.
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          const source = await tx.jobSourceRecord.findUnique({
            where: { provider_externalId: sourceIdentity },
            include: {
              jobPosting: {
                select: {
                  id: true,
                  identityKey: true,
                  canonicalApplyUrl: true,
                  sources: {
                    where: { provider: 'manual' },
                    select: { id: true },
                    take: 1,
                  },
                },
              },
            },
          });
          const byIdentity =
            identityKey && (!source || !source.jobPosting.identityKey)
              ? await tx.jobPosting.findUnique({
                  where: { identityKey },
                  select: {
                    id: true,
                    identityKey: true,
                    canonicalApplyUrl: true,
                    sources: {
                      where: { provider: 'manual' },
                      select: { id: true },
                      take: 1,
                    },
                  },
                })
              : null;
          // A reviewed update may retain the original canonical identity while
          // adding a recognized alternate application URL as a manual source.
          const manualAlias =
            !source && !byIdentity && identityKey
              ? await tx.jobSourceRecord.findUnique({
                  where: {
                    provider_externalId: {
                      provider: 'manual',
                      externalId: 'manual:' + identityKey,
                    },
                  },
                  include: {
                    jobPosting: {
                      select: {
                        id: true,
                        identityKey: true,
                        canonicalApplyUrl: true,
                        sources: {
                          where: { provider: 'manual' },
                          select: { id: true },
                          take: 1,
                        },
                      },
                    },
                  },
                })
              : null;
          const existing =
            source?.jobPosting ?? byIdentity ?? manualAlias?.jobPosting;
          if (existing) {
            if (source) {
              await tx.jobSourceRecord.update({
                where: { id: source.id },
                data: { lastSeenAt: new Date(), ...sourceFields },
              });
            } else {
              await tx.jobSourceRecord.create({
                data: {
                  ...sourceIdentity,
                  ...sourceFields,
                  jobPostingId: existing.id,
                },
              });
            }
            const protectedSnapshot = !!existing.sources?.length;
            const canSetKey =
              !existing.identityKey &&
              identityKey &&
              (!byIdentity || byIdentity.id === existing.id);
            // A previously-linked provider ID cannot silently be re-parented.
            // If two old postings later acquire the same key, the offline repair
            // command handles that case with explicit review.
            await tx.jobPosting.update({
              where: { id: existing.id },
              data: {
                lastSeenAt: new Date(),
                ...(!protectedSnapshot && canSetKey
                  ? { identityKey, canonicalApplyUrl: job.applyUrl }
                  : {}),
                ...(!protectedSnapshot &&
                !existing.identityKey &&
                identityKey &&
                !canSetKey
                  ? { canonicalApplyUrl: job.applyUrl }
                  : {}),
                ...(!protectedSnapshot &&
                existing.canonicalApplyUrl === null &&
                !identityKey &&
                job.applyUrl
                  ? { canonicalApplyUrl: job.applyUrl }
                  : {}),
                // Replace correlated fields as one snapshot, including unknowns.
                ...(protectedSnapshot
                  ? {}
                  : job.metadata
                    ? {
                        title: job.title,
                        company: job.company,
                        description: job.description,
                        location: job.location,
                        workplaceType: job.workplaceType,
                        employmentType: job.employmentType,
                        salaryMinUsd: job.salaryMinUsd,
                        salaryMaxUsd: job.salaryMaxUsd,
                        metadata: job.metadata,
                      }
                    : {
                        employmentType:
                          job.employmentType !== 'UNKNOWN'
                            ? job.employmentType
                            : undefined,
                        salaryMinUsd: job.salaryMinUsd ?? undefined,
                        salaryMaxUsd: job.salaryMaxUsd ?? undefined,
                      }),
              },
            });
            return { id: existing.id, created: false };
          }

          const created = await tx.jobPosting.create({
            data: {
              ...postingSnapshot(job),
              identityKey,
              sources: { create: { ...sourceIdentity, ...sourceFields } },
            },
            select: { id: true },
          });
          return { id: created.id, created: true };
        },
        { isolationLevel: 'Serializable' }
      );
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? error.code
          : undefined;
      if ((code !== 'P2002' && code !== 'P2034') || attempt >= 2) throw error;
    }
  }
}
