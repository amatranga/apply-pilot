import { NextResponse } from 'next/server';
import { prisma } from '@applypilot/database';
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
  const pageSize = 100;
  if (
    !Number.isInteger(hours) ||
    hours < 1 ||
    hours > 720 ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 10000
  )
    return NextResponse.json(
      { error: 'Invalid hours or page' },
      { status: 400 }
    );
  const now = new Date();
  const where = {
    postedAt: { gte: new Date(now.getTime() - hours * 3600000), lte: now },
  };
  const profile = await prisma.candidateProfile.findUnique({
    where: { id: 'primary' },
  });
  const skip = (page - 1) * pageSize;
  if (!profile) {
    const [jobs, total] = await Promise.all([
      prisma.jobPosting.findMany({
        where,
        orderBy: [{ postedAt: 'desc' }, { id: 'asc' }],
        skip,
        take: pageSize,
      }),
      prisma.jobPosting.count({ where }),
    ]);
    return NextResponse.json({
      profileConfigured: false,
      jobs: jobs.map((job) => ({
        ...job,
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
    include: { jobPosting: true },
    orderBy: [
      { eligible: 'desc' },
      { score: 'desc' },
      { jobPosting: { postedAt: 'desc' } },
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
      ...row.jobPosting,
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
