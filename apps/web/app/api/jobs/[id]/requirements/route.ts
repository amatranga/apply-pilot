import { NextResponse } from 'next/server';
import { authorized } from '../../../_lib/auth';
import { prepareRequirements } from '@applypilot/discovery/preparation/generate-requirements';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
async function handle(request: Request, context: Context, extract: boolean) {
  if (!authorized(request))
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const result = await prepareRequirements((await context.params).id, extract);
  return NextResponse.json(result.body, { status: result.status });
}
export const GET = (request: Request, context: Context) =>
  handle(request, context, false);
export const POST = (request: Request, context: Context) =>
  handle(request, context, true);
