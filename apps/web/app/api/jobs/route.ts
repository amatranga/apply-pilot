import { NextResponse } from 'next/server';
import { prisma } from '@applypilot/database';
import {
  jobSourceWhere,
  type JobSourceFilter,
} from '@applypilot/discovery/job-source-filter';
import { authorized } from '../_lib/auth';
import {
  CandidateProfileInputSchema,
  EVALUATOR_VERSION,
  evaluationInputHash,
} from '@applypilot/discovery';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  if (!authorized(request))
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const url = new URL(request.url);
  const hours = Number(url.searchParams.get('hours') ?? 168);
  const page = Number(url.searchParams.get('page') ?? 1);
  const source = url.searchParams.get('source') ?? 'all';
  const pageSize = 100;
  if (
    !['all', 'automated', 'manual'].includes(source) ||
    !Number.isInteger(hours) ||
    hours < 1 ||
    hours > 720 ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 10000
  )
    return NextResponse.json(
      { error: 'Invalid hours, page or source' },
      { status: 400 }
    );
  const now = new Date();
  const where = jobSourceWhere(source as JobSourceFilter, hours, now);
  const sourceInclude = {
    sources: { select: { provider: true, firstSeenAt: true } },
  } as const;
  const withSources = <
    T extends { sources: Array<{ provider: string; firstSeenAt: Date }> },
  >(
    job: T
  ) => {
    const { sources, ...fields } = job;
    const added = sources
      .filter((s) => s.provider === 'manual')
      .map((s) => s.firstSeenAt.getTime());
    return {
      ...fields,
      providers: [...new Set(sources.map((s) => s.provider))].sort(),
      manualAddedAt: added.length ? new Date(Math.min(...added)) : null,
    };
  };
  const profile = await prisma.candidateProfile.findUnique({
    where: { id: 'primary' },
  });
  const skip = (page - 1) * pageSize;
  if (!profile) {
    const [jobs, total] = await Promise.all([
      prisma.jobPosting.findMany({
        where,
        include: sourceInclude,
        orderBy: [
          { postedAt: { sort: 'desc', nulls: 'last' } },
          { firstSeenAt: 'desc' },
          { id: 'asc' },
        ],
        skip,
        take: pageSize,
      }),
      prisma.jobPosting.count({ where }),
    ]);
    return NextResponse.json({
      profileConfigured: false,
      jobs: jobs.map((job) => ({
        ...withSources(job),
        evaluation: null,
        match: null,
        evidenceCoverage: null,
      })),
      page,
      pageSize,
      total,
      pendingCount: 0,
    });
  }
  const candidate = CandidateProfileInputSchema.parse({
    name: profile.name,
    headline: profile.headline,
    location: profile.location,
    yearsOfExperience: profile.yearsOfExperience,
    skills: profile.skills,
    preferences: profile.preferences,
  });
  // Validate hashes before ranking: stale evaluations must not appear as current.
  // MVP scans metadata in memory; PostgreSQL ranks and paginates current rows.
  const candidates = await prisma.jobPosting.findMany({
    where,
    include: {
      evaluations: {
        where: { profileId: profile.id },
        select: { id: true, inputHash: true, evaluatorVersion: true },
      },
    },
  });
  const validIds = candidates.flatMap((job) => {
    const row = job.evaluations[0];
    return row &&
      row.evaluatorVersion === EVALUATOR_VERSION &&
      row.inputHash === evaluationInputHash(job, candidate)
      ? [row.id]
      : [];
  });
  const rows = await prisma.jobEvaluation.findMany({
    where: { id: { in: validIds }, profileId: profile.id },
    include: { jobPosting: { include: sourceInclude } },
    orderBy: [
      { eligible: 'desc' },
      { score: 'desc' },
      { jobPosting: { postedAt: { sort: 'desc', nulls: 'last' } } },
      { jobPosting: { firstSeenAt: 'desc' } },
      { jobPostingId: 'asc' },
    ],
    skip,
    take: pageSize,
  });
  const jobs = rows
    .filter(
      (row) =>
        row.evaluatorVersion === EVALUATOR_VERSION &&
        row.inputHash === evaluationInputHash(row.jobPosting, candidate)
    )
    .map((row) => ({
      ...withSources(row.jobPosting),
      evaluation: row.evaluation,
      match: row.match,
      evidenceCoverage: row.evidenceCoverage,
    }));
  return NextResponse.json({
    profileConfigured: true,
    jobs,
    page,
    pageSize,
    total: validIds.length,
    pendingCount: candidates.length - validIds.length,
  });
}
