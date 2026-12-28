import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authorized } from '../_lib/auth';
import { applicationResponse, jsonError } from '../_lib/application-api';
import {
  createApplication,
  listApplications,
} from '@applypilot/discovery/application-service';
export const runtime = 'nodejs';
export async function GET(request: Request) {
  if (!authorized(request)) return jsonError('Unauthorized', 401);
  return applicationResponse(async () =>
    NextResponse.json({ applications: await listApplications() })
  );
}
export async function POST(request: Request) {
  if (!authorized(request)) return jsonError('Unauthorized', 401);
  const parsed = z
    .object({ jobPostingId: z.string().min(1).max(200) })
    .strict()
    .safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError('Invalid job posting ID.', 400);
  return applicationResponse(async () => {
    const result = await createApplication(parsed.data.jobPostingId);
    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  });
}
