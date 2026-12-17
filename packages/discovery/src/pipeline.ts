import { prisma } from '@applypilot/database';
import {
  SearchQuerySchema,
  type JobSourceAdapter,
  type NormalizedJob,
  type SearchQuery,
} from './types';
import { jobIdentityKey } from './job-identity';

export function filterRecent(
  jobs: Awaited<ReturnType<JobSourceAdapter['search']>>,
  query: SearchQuery,
  now = new Date(),
) {
  const cutoff = now.getTime() - query.postedWithinHours * 3_600_000;
  return jobs.filter(
    (j) =>
      j.postedAt &&
      j.postedAt.getTime() >= cutoff &&
      j.postedAt.getTime() <= now.getTime() &&
      (!query.remoteOnly || j.workplaceType === 'REMOTE'),
  );
}

// The source ID is authoritative when already linked. For new source IDs,
// a known application URL can link multiple listings to one canonical posting.
async function persistJob(
  job: NormalizedJob,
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
      return await prisma.$transaction(async (tx) => {
        const source = await tx.jobSourceRecord.findUnique({
          where: { provider_externalId: sourceIdentity },
          include: {
            jobPosting: {
              select: { id: true, identityKey: true, canonicalApplyUrl: true },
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
                },
              })
            : null;
        const existing = source?.jobPosting ?? byIdentity;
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
              ...(canSetKey
                ? { identityKey, canonicalApplyUrl: job.applyUrl }
                : {}),
              ...(!existing.identityKey && identityKey && !canSetKey
                ? { canonicalApplyUrl: job.applyUrl }
                : {}),
              ...(existing.canonicalApplyUrl === null &&
              !identityKey &&
              job.applyUrl
                ? { canonicalApplyUrl: job.applyUrl }
                : {}),
              // Replace correlated fields as one snapshot, including unknowns.
              ...(job.metadata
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
            identityKey,
            sources: { create: { ...sourceIdentity, ...sourceFields } },
          },
          select: { id: true },
        });
        return { id: created.id, created: true };
      });
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? error.code
          : undefined;
      if ((code !== 'P2002' && code !== 'P2034') || attempt >= 2) throw error;
    }
  }
}

export async function executeDiscovery(
  runId: string,
  adapter: JobSourceAdapter,
) {
  const run = await prisma.discoveryRun.findUniqueOrThrow({
    where: { id: runId },
    include: { savedSearch: true },
  });
  if (run.savedSearch.deletedAt) {
    await prisma.discoveryRun.update({
      where: { id: runId },
      data: {
        status: 'FAILED',
        completedAt: new Date(),
        error: 'Saved search deleted before execution',
      },
    });
    return { jobsFound: 0, jobsNew: 0 };
  }
  const query = SearchQuerySchema.parse(
    run.querySnapshot ?? run.savedSearch.query,
  );

  await prisma.discoveryRun.update({
    where: { id: runId },
    data: { status: 'RUNNING', startedAt: new Date() },
  });

  try {
    const fetched = await adapter.search(query);
    const filtered = filterRecent(fetched, query);
    const unique = [
      ...new Map(
        filtered.map((job) => [`${job.provider}:${job.externalId}`, job]),
      ).values(),
    ];
    let newCount = 0;
    const postingIds = new Set<string>();
    for (const job of unique) {
      const result = await persistJob(job);
      postingIds.add(result.id);
      if (result.created) newCount++;
    }
    console.info('Discovery deduplication', {
      fetched: fetched.length,
      recent: filtered.length,
      distinctProviderIds: unique.length,
      uniquePostings: postingIds.size,
      jobsNew: newCount,
    });

    await prisma.discoveryRun.update({
      where: { id: runId },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        jobsFound: postingIds.size,
        jobsNew: newCount,
      },
    });

    return { jobsFound: postingIds.size, jobsNew: newCount };
  } catch (error) {
    await prisma.discoveryRun.update({
      where: { id: runId },
      data: {
        status: 'FAILED',
        completedAt: new Date(),
        error:
          error instanceof Error
            ? error.message.slice(0, 500)
            : 'Unknown error',
      },
    });

    throw error;
  }
}
