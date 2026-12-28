import { NextResponse } from 'next/server';
import { authorized } from '../../../_lib/auth';
import { applicationResponse, jsonError } from '../../../_lib/application-api';
import { exportApplication } from '@applypilot/discovery/application-service';
export const runtime = 'nodejs';
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!authorized(request)) return jsonError('Unauthorized', 401);
  const raw = new URL(request.url).searchParams.get('version');
  const version = raw === null ? undefined : Number(raw);
  if (version !== undefined && (!Number.isSafeInteger(version) || version < 1))
    return jsonError('Invalid package version.', 400);
  const { id } = await context.params;
  return applicationResponse(async () => {
    const result = await exportApplication(id, version);
    if ('conflict' in result) return jsonError(result.conflict!, 409);
    return NextResponse.json(result);
  });
}
