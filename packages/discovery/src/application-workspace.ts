import { createHash } from 'node:crypto';
import { z } from 'zod';

export const APPLICATION_STATUSES = [
  'DRAFT',
  'PREPARING',
  'READY_FOR_REVIEW',
  'APPROVED',
  'SUBMITTED',
  'INTERVIEWING',
  'REJECTED',
  'OFFER',
  'ACCEPTED',
  'DECLINED',
  'WITHDRAWN',
  'ARCHIVED',
] as const;
export type ApplicationState = (typeof APPLICATION_STATUSES)[number];
export const PREPARATION_STEPS = [
  'eligibility',
  'requirements',
  'skill-gaps',
  'resume',
  'answers',
] as const;
export type PreparationStep = (typeof PREPARATION_STEPS)[number];

const nextStates: Record<ApplicationState, ApplicationState[]> = {
  DRAFT: ['WITHDRAWN', 'ARCHIVED'],
  PREPARING: [],
  READY_FOR_REVIEW: ['WITHDRAWN', 'ARCHIVED'],
  APPROVED: ['SUBMITTED', 'WITHDRAWN', 'ARCHIVED'],
  SUBMITTED: ['INTERVIEWING', 'REJECTED', 'OFFER', 'WITHDRAWN', 'ARCHIVED'],
  INTERVIEWING: ['REJECTED', 'OFFER', 'WITHDRAWN', 'ARCHIVED'],
  REJECTED: ['ARCHIVED'],
  OFFER: ['ACCEPTED', 'DECLINED', 'WITHDRAWN', 'ARCHIVED'],
  ACCEPTED: ['ARCHIVED'],
  DECLINED: ['ARCHIVED'],
  WITHDRAWN: ['ARCHIVED'],
  ARCHIVED: [],
};
export const manualTransitions = (state: ApplicationState) => nextStates[state];
export const isEditableApplication = (status: ApplicationState) =>
  ['DRAFT', 'READY_FOR_REVIEW', 'APPROVED'].includes(status);
export const isPreparationAllowed = (status: ApplicationState) =>
  ['DRAFT', 'READY_FOR_REVIEW'].includes(status);

export const ApplicationActionSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('update'),
      templateId: z.string().min(1).max(200).nullable(),
      priority: z.number().int().min(0).max(2),
      notes: z.string().max(10000),
    })
    .strict(),
  z
    .object({
      action: z.literal('prepare'),
      acknowledge: z.literal(true),
      retryFrom: z.enum(PREPARATION_STEPS).optional(),
    })
    .strict(),
  z.object({ action: z.literal('recover') }).strict(),
  z
    .object({
      action: z.literal('approve'),
      inputHash: z.string().regex(/^[0-9a-f]{64}$/),
      acknowledge: z.literal(true),
    })
    .strict(),
  z.object({ action: z.literal('reopen') }).strict(),
  z
    .object({
      action: z.literal('transition'),
      status: z.enum(APPLICATION_STATUSES),
      acknowledge: z.literal(true),
    })
    .strict(),
]);
export type ApplicationAction = z.infer<typeof ApplicationActionSchema>;

// JSONB does not preserve insertion order. Canonicalize object keys, preserving
// semantic array order, so an identical package remains identical after reload.
function canonical(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, v]) => [key, canonical(v)])
    );
  return value;
}
export function packageFingerprint(snapshot: unknown) {
  return createHash('sha256')
    .update(JSON.stringify(canonical(snapshot)))
    .digest('hex');
}
export function approvalIsCurrent(
  approvedHash: string | null,
  inputHash: string | null,
  blockers: readonly string[]
) {
  return !!approvedHash && approvedHash === inputHash && blockers.length === 0;
}
export function safeApplyUrl(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
