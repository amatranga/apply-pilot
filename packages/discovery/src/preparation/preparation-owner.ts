import { prisma, Prisma } from '@applypilot/database';
import { PROFILE_ID } from './tailoring';

type DB = Prisma.TransactionClient;

export class PreparationOwnerChanged extends Error {}

/** Job-level preparation is also allowed without an application. Remember
 * the current application identity before any slow work. */
export async function preparationOwner(jobPostingId: string, db: DB = prisma) {
  const row = await db.application.findUnique({
    where: { profileId_jobPostingId: { jobPostingId, profileId: PROFILE_ID } },
    select: { id: true },
  });
  return row?.id ?? null;
}

/** Reject an old result if the application was deleted or replaced. The DB
 * transaction also prevents a concurrent delete from interleaving with a save. */
export async function savePreparation<T>(
  jobPostingId: string,
  owner: string | null,
  save: (db: DB) => Promise<T>
) {
  return prisma.$transaction(
    async (db) => {
      if ((await preparationOwner(jobPostingId, db)) !== owner)
        throw new PreparationOwnerChanged(
          'Application changed during preparation. Refresh and retry.'
        );
      return save(db);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
  );
}

export function preparationConflict(cause: unknown) {
  return (
    cause instanceof PreparationOwnerChanged ||
    (cause instanceof Prisma.PrismaClientKnownRequestError &&
      cause.code === 'P2034')
  );
}
