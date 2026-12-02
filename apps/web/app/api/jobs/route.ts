import { NextResponse } from 'next/server';
import { prisma } from '@applypilot/database';
import { authorized } from '../_lib/auth';
import { CandidateProfileInputSchema } from '../_lib/candidate-profile';
import { evaluateJobs } from '../_lib/job-evaluation';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  if (!authorized(request))
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const url = new URL(request.url);
  const hours = Number(url.searchParams.get('hours') ?? 168);

  if (!Number.isInteger(hours) || hours < 1 || hours > 720)
    return NextResponse.json({ error: 'Invalid hours' }, { status: 400 });

  const jobs = await prisma.jobPosting.findMany({
    where: {
      postedAt: { gte: new Date(Date.now() - hours * 3_600_000) },
    },
    orderBy: { postedAt: 'desc' },
  });

  const savedProfile = await prisma.candidateProfile.findUnique({
    where: { id: 'primary' },
    select: {
      name: true,
      headline: true,
      location: true,
      yearsOfExperience: true,
      skills: true,
      preferences: true,
    },
  });

  const profile = savedProfile
    ? CandidateProfileInputSchema.safeParse(savedProfile)
    : null;

  if (profile && !profile.success) {
    return NextResponse.json(
      {
        error: 'Saved candidate profile is invalid',
        issues: profile.error.flatten(),
      },
      { status: 500 }
    );
  }

  const candidate = profile?.success ? profile.data : null;

  const evaluated = candidate
    ? await evaluateJobs(jobs, 'primary', candidate)
    : jobs.map((job) => ({
        ...job,
        evaluation: null,
        match: null,
        evidenceCoverage: null,
      }));

  evaluated.sort((a, b) => {
    const eligibleA = a.evaluation?.eligible !== false;
    const eligibleB = b.evaluation?.eligible !== false;

    if (eligibleA !== eligibleB) return eligibleA ? -1 : 1;

    const scoreDiff = (b.match?.score ?? 0) - (a.match?.score ?? 0);
    if (scoreDiff !== 0) return scoreDiff;

    return (b.postedAt?.getTime() ?? 0) - (a.postedAt?.getTime() ?? 0);
  });

  return NextResponse.json({
    profileConfigured: candidate !== null,
    jobs: evaluated.slice(0, 100),
  });
}
