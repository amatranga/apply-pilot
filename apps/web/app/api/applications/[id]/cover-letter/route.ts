import { NextResponse } from 'next/server';
import { authorized } from '../../../_lib/auth';
import { applicationResponse, jsonError } from '../../../_lib/application-api';
import { CoverLetterActionSchema } from '@applypilot/discovery/cover-letter';
import {
  changeCoverLetter,
  beginCoverLetterGeneration,
  failCoverLetterGeneration,
  activeCoverLetterRun,
} from '@applypilot/discovery/cover-letter-service';
import { applicationDetail } from '@applypilot/discovery/application-service';
import { getCoverLetterQueue } from '../../../_lib/queue';

export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
export async function POST(request: Request, context: Context) {
  if (!authorized(request)) return jsonError('Unauthorized', 401);
  const { id } = await context.params;
  const parsed = CoverLetterActionSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success) return jsonError('Invalid cover letter action.', 400);
  return applicationResponse(async () => {
    const action = parsed.data;
    if (action.action === 'generate' || action.action === 'retry') {
      const runId = await beginCoverLetterGeneration(id, action);
      try {
        await getCoverLetterQueue().add(
          'generate',
          { applicationId: id, runId },
          {
            jobId: runId,
            attempts: 1,
            removeOnComplete: 100,
            removeOnFail: 100,
          }
        );
      } catch {
        await failCoverLetterGeneration(
          id,
          runId,
          'Could not queue cover letter generation. Check Redis and retry.'
        );
        return jsonError(
          'Could not queue cover letter generation. Check Redis and retry.',
          503
        );
      }
      return NextResponse.json(await applicationDetail(id), { status: 202 });
    }
    if (action.action === 'recover') {
      const runId = await activeCoverLetterRun(
        id,
        action.draftId,
        action.revision
      );
      const job = await getCoverLetterQueue().getJob(runId);
      const status = job ? await job.getState() : 'missing';
      if (!['missing', 'completed', 'failed', 'unknown'].includes(status))
        return jsonError('Cover letter is still queued or running.', 409);
      await failCoverLetterGeneration(
        id,
        runId,
        'Cover letter generation interrupted. Retry when the worker is available.'
      );
    } else await changeCoverLetter(id, action);
    return NextResponse.json(await applicationDetail(id));
  });
}
