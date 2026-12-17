import { prisma, Prisma } from '@applypilot/database';
import {
  enrichStoredJobMetadata,
  metadataColumns,
} from '@applypilot/discovery';

// Default is a dry run. Stop the discovery worker before using --apply.
async function main() {
  const apply = process.argv.includes('--apply');
  let cursor: string | undefined;
  let scanned = 0;
  let employmentRecovered = 0;
  let salaryRecovered = 0;
  let workplaceRecovered = 0;
  let written = 0;

  for (;;) {
    const jobs = await prisma.jobPosting.findMany({
      where: { metadata: { equals: Prisma.DbNull } },
      orderBy: { id: 'asc' },
      take: 100,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (jobs.length === 0) break;
    for (const job of jobs) {
      const metadata = enrichStoredJobMetadata(job);
      const columns = metadataColumns(metadata);
      // Backfill only populates missing fields. Legacy known values stay intact.
      const data = {
        metadata,
        employmentType:
          job.employmentType === 'UNKNOWN'
            ? columns.employmentType
            : job.employmentType,
        workplaceType:
          job.workplaceType === 'UNKNOWN'
            ? columns.workplaceType
            : job.workplaceType,
        salaryMinUsd: job.salaryMinUsd ?? columns.salaryMinUsd,
        salaryMaxUsd: job.salaryMaxUsd ?? columns.salaryMaxUsd,
      };
      scanned++;
      if (job.employmentType === 'UNKNOWN' && data.employmentType !== 'UNKNOWN')
        employmentRecovered++;
      if (job.workplaceType === 'UNKNOWN' && data.workplaceType !== 'UNKNOWN')
        workplaceRecovered++;
      if (job.salaryMaxUsd === null && data.salaryMaxUsd !== null)
        salaryRecovered++;
      if (apply) {
        // Skip rows enriched since this batch was read.
        const result = await prisma.jobPosting.updateMany({
          where: { id: job.id, metadata: { equals: Prisma.DbNull } },
          data,
        });
        written += result.count;
      }
    }
    cursor = jobs[jobs.length - 1].id;
  }

  console.info('Job metadata backfill', {
    mode: apply ? 'apply' : 'preview',
    scanned,
    employmentRecovered,
    workplaceRecovered,
    salaryRecovered,
    written,
  });
}

main()
  .catch((error) => {
    console.error('Metadata backfill failed', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
