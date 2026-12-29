import { NextResponse } from 'next/server';
import { prisma } from '@applypilot/database';
import { authorized } from '../../_lib/auth';
import { getApplicationQueue } from '../../_lib/queue';
import { applicationResponse, jsonError } from '../../_lib/application-api';
import { ApplicationActionSchema } from '@applypilot/discovery/application-workspace';
import {
  applicationDetail,
  beginPreparation,
  changeApplication,
  deleteApplication,
  failPreparation,
  getApplication,
} from '@applypilot/discovery/application-service';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  if (!authorized(request)) return jsonError('Unauthorized', 401);
  const { id } = await context.params;
  return applicationResponse(async () =>
    NextResponse.json(await applicationDetail(id))
  );
}
export async function PATCH(request: Request, context: Context) {
  if (!authorized(request)) return jsonError('Unauthorized', 401);
  const { id } = await context.params;
  const parsed = ApplicationActionSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success) return jsonError('Invalid application action.', 400);
  const action = parsed.data;
  return applicationResponse(async () => {
    if (action.action === 'prepare') {
      const runId = await beginPreparation(id, action.retryFrom);
      try {
        await getApplicationQueue().add(
          'prepare',
          { applicationId: id, runId, retryFrom: action.retryFrom },
          {
            jobId: runId,
            attempts: 1,
            removeOnComplete: 100,
            removeOnFail: 100,
          }
        );
      } catch {
        // Queue and database are distinct resources. If the acknowledgement was lost,
        // a worker that already claimed the run may finish; do not auto-enqueue again.
        await failPreparation(
          id,
          runId,
          'Could not enqueue preparation. Retry when Redis is available.'
        );
        return jsonError(
          'Could not enqueue preparation. Refresh and retry.',
          503
        );
      }
    } else if (action.action === 'recover') {
      const app = await getApplication(prisma, id);
      if (!app.activeRunId)
        return jsonError('No active preparation to recover.', 409);
      const job = await getApplicationQueue().getJob(app.activeRunId);
      const state = job ? await job.getState() : 'missing';
      if (!['missing', 'completed', 'failed', 'unknown'].includes(state))
        return jsonError(
          'Preparation is still queued or running. Wait for the worker.',
          409
        );
      await failPreparation(
        id,
        app.activeRunId,
        'Previous preparation was interrupted. Retry from saved results.'
      );
    } else {
      const result = await changeApplication(id, action);
      if (result.conflict) return jsonError(result.conflict, 409);
    }
    return NextResponse.json(await applicationDetail(id));
  });
}

export async function DELETE(request: Request, context: Context) {
  if (!authorized(request)) return jsonError('Unauthorized', 401);
  const { id } = await context.params;
  return applicationResponse(async () =>
    NextResponse.json(await deleteApplication(id))
  );
}
