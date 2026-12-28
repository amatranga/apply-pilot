import { prisma } from '@applypilot/database';
import { planPostingRepair } from '@applypilot/discovery';

// Preview by default. While both web and worker are stopped, --apply backfills
// keys and consolidates only jobs with the same recognized posting URL.
async function main() {
  const apply = process.argv.includes('--apply');
  const jobs = await prisma.jobPosting.findMany({
    select: {
      id: true,
      title: true,
      company: true,
      description: true,
      canonicalApplyUrl: true,
      identityKey: true,
      firstSeenAt: true,
      lastSeenAt: true,
      requirements: { select: { jobPostingId: true } },
      _count: {
        select: {
          sources: true,
          evaluations: true,
          tailoredResumes: true,
          applicationQuestions: true,
          applications: true,
        },
      },
    },
    orderBy: [{ firstSeenAt: 'asc' }, { id: 'asc' }],
  });
  const { plans, unkeyed } = planPostingRepair(jobs);
  const duplicateGroups = plans.filter((plan) => plan.duplicates.length > 0);
  let merged = 0;
  let backfilled = 0;
  let skipped = 0;
  for (const { identityKey, survivor, duplicates, blockedReason } of plans) {
    if (blockedReason) {
      skipped++;
      console.warn('Skipped duplicate consolidation', {
        reason: blockedReason,
        ids: [survivor.id, ...duplicates.map((job) => job.id)],
      });
      // Reserve the key without deleting any records.
      if (apply && !survivor.identityKey) {
        await prisma.jobPosting.update({
          where: { id: survivor.id },
          data: { identityKey },
        });
        backfilled++;
      }
      continue;
    }
    const duplicateIds = duplicates.map((job) => job.id);
    if (!duplicates.length && survivor.identityKey === identityKey) continue;
    if (duplicates.length) {
      console.info('Duplicate group', {
        company: survivor.company,
        title: survivor.title,
        keep: survivor.id,
        remove: duplicateIds,
        sourcesToMove: duplicates.reduce((n, job) => n + job._count.sources, 0),
        duplicateEvaluationsToRemove: duplicates.reduce(
          (n, job) => n + job._count.evaluations,
          0
        ),
      });
    }
    if (!apply) continue;
    await prisma.$transaction(async (tx) => {
      if (duplicateIds.length) {
        await tx.jobSourceRecord.updateMany({
          where: { jobPostingId: { in: duplicateIds } },
          data: { jobPostingId: survivor.id },
        });
        // Duplicate evaluations cascade; worker can recreate them as needed.
        // The only existing requirement record (if any) stays on the survivor.
        await tx.jobPosting.deleteMany({ where: { id: { in: duplicateIds } } });
      }
      await tx.jobPosting.update({
        where: { id: survivor.id },
        data: {
          identityKey,
          firstSeenAt: new Date(
            Math.min(
              ...[survivor, ...duplicates].map((j) => j.firstSeenAt.getTime())
            )
          ),
          lastSeenAt: new Date(
            Math.max(
              ...[survivor, ...duplicates].map((j) => j.lastSeenAt.getTime())
            )
          ),
        },
      });
    });
    merged += duplicates.length;
    backfilled++;
  }
  console.info('Job identity repair', {
    mode: apply ? 'apply' : 'preview',
    totalPostings: jobs.length,
    unkeyed,
    duplicateGroups: duplicateGroups.length,
    duplicateRows: duplicateGroups.reduce(
      (n, plan) => n + plan.duplicates.length,
      0
    ),
    skippedGroupsNeedingReview: skipped,
    merged,
    keyedOrUpdated: backfilled,
  });
}

main()
  .catch((error) => {
    console.error('Job identity repair failed', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
