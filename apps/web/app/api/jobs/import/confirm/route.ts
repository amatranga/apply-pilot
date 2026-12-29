import { NextResponse } from 'next/server';
import { authorized } from '../../../_lib/auth';
import { readImportBody } from '../../../_lib/import-body';
import { ConfirmRequestSchema } from '@applypilot/discovery/imports/import-schema';
import {
  confirmImport,
  ImportError,
} from '@applypilot/discovery/imports/import-service';
import { getEvaluationQueue } from '../../../_lib/queue';

export const runtime = 'nodejs';
export async function POST(request: Request) {
  if (!authorized(request))
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const parsed = ConfirmRequestSchema.safeParse(
      JSON.parse(await readImportBody(request))
    );
    if (!parsed.success)
      return NextResponse.json(
        {
          error: 'Invalid import confirmation',
          issues: parsed.error.flatten(),
        },
        { status: 400 }
      );
    const result = await confirmImport(
      parsed.data,
      process.env.DISCOVERY_API_TOKEN!
    );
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
    } catch {
      evaluationQueued = false;
      console.error('Job imported; evaluation enqueue failed.');
    }
    return NextResponse.json(
      { ...result, evaluationQueued },
      { status: result.created ? 201 : 200 }
    );
  } catch (error) {
    if (error instanceof ImportError)
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    if (error instanceof SyntaxError)
      return NextResponse.json(
        { error: 'Malformed import JSON' },
        { status: 400 }
      );
    console.error('Import confirmation failed');
    return NextResponse.json(
      { error: 'Could not save job import.' },
      { status: 500 }
    );
  }
}
