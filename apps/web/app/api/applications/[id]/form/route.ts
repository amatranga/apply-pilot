import { NextResponse } from 'next/server';
import { authorized } from '../../../_lib/auth';
import { applicationResponse, jsonError } from '../../../_lib/application-api';
import { getFormInspectionQueue } from '../../../_lib/queue';
import { FormActionSchema } from '@applypilot/discovery/form-mapping';
import {
  activeFormRun,
  beginFormInspection,
  failFormInspection,
  formWorkspace,
  importFormQuestions,
  saveFormOverrides,
} from '@applypilot/discovery/form-inspection-service';

export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  if (!authorized(request)) return jsonError('Unauthorized', 401);
  const { id } = await context.params;
  return applicationResponse(async () =>
    NextResponse.json(await formWorkspace(id))
  );
}
export async function POST(request: Request, context: Context) {
  if (!authorized(request)) return jsonError('Unauthorized', 401);
  const { id } = await context.params;
  const parsed = FormActionSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success) return jsonError('Invalid form inspection action.', 400);
  const action = parsed.data;
  return applicationResponse(async () => {
    if (action.action === 'inspect') {
      const runId = await beginFormInspection(id, action.url);
      try {
        await getFormInspectionQueue().add(
          'inspect',
          { applicationId: id, runId },
          {
            jobId: runId,
            attempts: 1,
            removeOnComplete: 100,
            removeOnFail: 100,
          }
        );
      } catch {
        await failFormInspection(
          id,
          runId,
          'Could not queue inspection. Check Redis and retry.',
          true
        );
        return jsonError('Could not queue inspection. Refresh and retry.', 503);
      }
    } else if (action.action === 'recover') {
      const runId = await activeFormRun(id);
      const job = await getFormInspectionQueue().getJob(runId);
      const state = job ? await job.getState() : 'missing';
      if (!['missing', 'completed', 'failed', 'unknown'].includes(state))
        return jsonError('Inspection is still queued or running.', 409);
      await failFormInspection(
        id,
        runId,
        'Inspection interrupted; retry when the worker is available.'
      );
    } else if (action.action === 'import-questions') {
      const imported = await importFormQuestions(
        id,
        action.runId,
        action.revision,
        action.fieldIds,
        action.narrative
      );
      return NextResponse.json({ ...(await formWorkspace(id)), imported });
    } else {
      await saveFormOverrides(
        id,
        action.runId,
        action.revision,
        action.overrides
      );
    }
    return NextResponse.json(await formWorkspace(id));
  });
}
