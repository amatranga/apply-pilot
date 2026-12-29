import { NextResponse } from 'next/server';
import { readImportBody } from '../../../_lib/import-body';
import { authorized } from '../../../_lib/auth';
import { PreviewRequestSchema } from '@applypilot/discovery/imports/import-schema';
import {
  previewImport,
  ImportError,
} from '@applypilot/discovery/imports/import-service';

export const runtime = 'nodejs';
export async function POST(request: Request) {
  if (!authorized(request))
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  // Bound the JSON body before parsing; the draft and signed original may each
  // contain a JD, with escaped Unicode/JSON characters.
  try {
    const text = await readImportBody(request);
    const parsed = PreviewRequestSchema.safeParse(JSON.parse(text));
    if (!parsed.success)
      return NextResponse.json(
        { error: 'Invalid import input', issues: parsed.error.flatten() },
        { status: 400 }
      );
    return NextResponse.json(
      await previewImport(parsed.data, process.env.DISCOVERY_API_TOKEN!)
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
    console.error('Import preview failed');
    return NextResponse.json(
      { error: 'Could not build import preview.' },
      { status: 500 }
    );
  }
}
