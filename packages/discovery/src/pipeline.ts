import { prisma } from '@applypilot/database';
import {
  SearchQuerySchema,
  type JobSourceAdapter,
  type SearchQuery,
} from './types';
import { persistJob } from './job-persistence';

export function filterRecent(
  jobs: Awaited<ReturnType<JobSourceAdapter['search']>>,
  query: SearchQuery,
  now = new Date()
) {
  const cutoff = now.getTime() - query.postedWithinHours * 3_600_000;
  return jobs.filter(
    (j) =>
      j.postedAt &&
      j.postedAt.getTime() >= cutoff &&
      j.postedAt.getTime() <= now.getTime() &&
      (!query.remoteOnly || j.workplaceType === 'REMOTE')
  );
}

export async function executeDiscovery(
  runId: string,
  adapter: JobSourceAdapter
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
    run.querySnapshot ?? run.savedSearch.query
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
        filtered.map((job) => [`${job.provider}:${job.externalId}`, job])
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
