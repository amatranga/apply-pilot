import type { Prisma } from '@applypilot/database';
export type JobSourceFilter = 'all' | 'automated' | 'manual';

// Manual sources deliberately bypass discovery recency, not eligibility.
export function jobSourceWhere(
  source: JobSourceFilter,
  hours: number,
  now: Date
): Prisma.JobPostingWhereInput {
  const recent = {
    postedAt: { gte: new Date(now.getTime() - hours * 3600000), lte: now },
  };
  const manual = { sources: { some: { provider: 'manual' } } };
  const automated = { sources: { some: { provider: { not: 'manual' } } } };
  return source === 'manual'
    ? manual
    : source === 'automated'
      ? { AND: [recent, automated] }
      : { OR: [recent, manual] };
}
