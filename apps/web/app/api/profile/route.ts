import { NextResponse } from 'next/server';
import { prisma } from '@applypilot/database';
import { authorized } from '../_lib/auth';
import { CandidateProfileInputSchema } from '../_lib/candidate-profile';

import { getEvaluationQueue } from '../_lib/queue';

export const runtime = 'nodejs';
const PROFILE_ID = 'primary';

export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const profile = await prisma.candidateProfile.findUnique({
    where: { id: PROFILE_ID },
  });

  if (!profile) {
    return NextResponse.json({ profile: null });
  }

  return NextResponse.json({
    profile: CandidateProfileInputSchema.parse({
      name: profile.name,
      firstName: profile.firstName,
      lastName: profile.lastName,
      email: profile.email,
      phone: profile.phone,
      phoneCountryCode: profile.phoneCountryCode,
      residenceCountryCode: profile.residenceCountryCode,
      workAuthorizations: profile.workAuthorizations,
      linkedinUrl: profile.linkedinUrl,
      githubUrl: profile.githubUrl,
      headline: profile.headline,
      location: profile.location,
      yearsOfExperience: profile.yearsOfExperience,
      skills: profile.skills,
      preferences: profile.preferences,
    }),
  });
}

export async function PUT(request: Request) {
  if (!authorized(request))
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Malformed JSON request body' },
      { status: 400 }
    );
  }

  const result = CandidateProfileInputSchema.safeParse(body);

  if (!result.success) {
    return NextResponse.json(
      {
        error: 'Invalid candidate profile',
        issues: result.error.flatten(),
      },
      { status: 400 }
    );
  }

  const input = result.data;
  const profile = await prisma.candidateProfile.upsert({
    where: { id: PROFILE_ID },
    create: { id: PROFILE_ID, ...input },
    update: input,
  });
  let evaluationQueued = true;
  try {
    await getEvaluationQueue().add(
      'reconcile',
      {},
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 100,
        removeOnFail: 100,
      }
    );
  } catch (error) {
    evaluationQueued = false;
    console.error('Profile saved; evaluation enqueue failed', error);
  }
  return NextResponse.json({ profile, evaluationQueued });
}
