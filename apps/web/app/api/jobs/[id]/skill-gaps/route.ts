import { NextResponse } from 'next/server';
import { prisma } from '@applypilot/database';
import {
  CandidateProfileInputSchema,
  compareJobSkills,
} from '@applypilot/discovery';
import { authorized } from '../../../_lib/auth';

export const runtime = 'nodejs';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!authorized(request))
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await context.params;
  const [job, profile, resumes] = await Promise.all([
    prisma.jobPosting.findUnique({
      where: { id },
      select: { description: true },
    }),
    prisma.candidateProfile.findUnique({
      where: { id: 'primary' },
      select: { skills: true },
    }),
    prisma.resumeTemplate.findMany({
      where: { profileId: 'primary' },
      select: {
        id: true,
        name: true,
        targetRole: true,
        summary: true,
        content: true,
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    }),
  ]);
  if (!job)
    return NextResponse.json({ error: 'Job not found' }, { status: 404 });
  const parsed = CandidateProfileInputSchema.shape.skills.safeParse(
    profile?.skills
  );
  if (profile && !parsed.success)
    return NextResponse.json(
      { error: 'Review and save your candidate skills before comparing.' },
      { status: 422 }
    );

  return NextResponse.json(
    compareJobSkills({
      description: job.description,
      profile: parsed.success ? parsed.data : null,
      resumes,
    })
  );
}
