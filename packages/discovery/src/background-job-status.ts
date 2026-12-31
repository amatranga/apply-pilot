import { z } from 'zod';

/** A bounded, read-only progress response. An idle/removed run has null IDs
 * and status; a legacy/manual cover letter has no generation run. */
export const BackgroundJobStatusSchema = z
  .object({
    runId: z.string().min(1).nullable(),
    status: z.enum(['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED']).nullable(),
    error: z.string().nullable(),
    tasks: z
      .array(
        z.object({
          key: z.string(),
          status: z.enum([
            'PENDING',
            'RUNNING',
            'COMPLETED',
            'FAILED',
            'SKIPPED',
          ]),
          message: z.string().nullable(),
        })
      )
      .optional(),
  })
  .refine((value) => (value.runId === null) === (value.status === null), {
    message: 'Run ID and status must be present together.',
  });

export type BackgroundJobStatus = z.infer<typeof BackgroundJobStatusSchema>;
export const isJobPending = (
  status: BackgroundJobStatus['status'] | undefined
) => status === 'QUEUED' || status === 'RUNNING';
