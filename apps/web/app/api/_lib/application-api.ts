import { NextResponse } from 'next/server';
import { Prisma } from '@applypilot/database';
import { ApplicationError } from '@applypilot/discovery/application-service';
export const jsonError = (error: string, status: number) =>
  NextResponse.json({ error }, { status });
export async function applicationResponse(
  operation: () => Promise<NextResponse>
) {
  try {
    return await operation();
  } catch (cause) {
    if (cause instanceof ApplicationError)
      return jsonError(cause.message, cause.status);
    if (
      cause instanceof Prisma.PrismaClientKnownRequestError &&
      ['P2002', 'P2034'].includes(cause.code)
    )
      return jsonError('Concurrent change; refresh and retry.', 409);
    console.error(
      'Application workspace error',
      cause instanceof Error ? cause.name : 'Unknown'
    );
    return jsonError('Application workspace request failed.', 500);
  }
}
