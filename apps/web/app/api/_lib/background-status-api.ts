import { NextResponse } from 'next/server';
import type { BackgroundJobStatus } from '@applypilot/discovery/background-job-status';
import { authorized } from './auth';
import { applicationResponse, jsonError } from './application-api';

type Context = { params: Promise<{ id: string }> };
export function backgroundStatusRoute(
  read: (id: string) => Promise<BackgroundJobStatus>
) {
  return async (request: Request, context: Context) => {
    if (!authorized(request)) return jsonError('Unauthorized', 401);
    const { id } = await context.params;
    return applicationResponse(async () =>
      NextResponse.json(await read(id), {
        headers: { 'Cache-Control': 'no-store' },
      })
    );
  };
}
