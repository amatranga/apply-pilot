import {
  preparationConflict,
  preparationOwner,
  savePreparation,
} from './preparation-owner';
import { prisma } from '@applypilot/database';
import {
  ModelTailoringPlanSchema,
  TAILORING_PROMPT,
  TAILORING_VERSION,
  renderTailoredResume,
  validateTailoringPlan,
} from '../index';
import { extractJson } from './ai';
import { loadTailoringContext, PROFILE_ID } from './tailoring';
import { reply, error } from './result';
export async function prepareResume(id: string, templateId: string) {
  const owner = await preparationOwner(id);
  const input = await loadTailoringContext(id, templateId);
  if (!input.ok) return error(input.error, input.status);
  const key = {
    jobPostingId: id,
    profileId: PROFILE_ID,
    templateId,
    inputHash: input.inputHash,
  };
  const where = { jobPostingId_profileId_templateId_inputHash: key };
  const existing = await prisma.tailoredResume.findUnique({ where });
  if (existing) return reply({ draft: existing, cached: true });
  if (!process.env.OPENAI_API_KEY)
    return error('Configure OPENAI_API_KEY', 503);
  try {
    const result = await extractJson(
      TAILORING_PROMPT,
      input.prompt,
      ModelTailoringPlanSchema,
      input.model
    );
    const plan = validateTailoringPlan(input.snapshot, result.data);
    const resumeText = renderTailoredResume(input.snapshot, plan);
    const latest = await loadTailoringContext(id, templateId);
    if (!latest.ok || latest.inputHash !== input.inputHash)
      return error('Inputs changed during generation; retry.', 409);
    const draft = await savePreparation(id, owner, (db) =>
      db.tailoredResume.create({
        data: {
          ...key,
          templateName: input.snapshot.template.name,
          generatorVersion: TAILORING_VERSION,
          model: input.model,
          snapshot: input.snapshot,
          plan,
          resumeText,
          usage: result.usage ?? undefined,
          durationMs: result.durationMs,
        },
      })
    );

    return reply({ draft, cached: false }, { status: 201 });
  } catch (cause) {
    if (preparationConflict(cause))
      return error(
        'Application changed during tailoring. Refresh and retry.',
        409
      );
    // Concurrent requests may generate twice but cannot overwrite a reviewed draft.
    const cached = await prisma.tailoredResume.findUnique({ where });
    if (cached) return reply({ draft: cached, cached: true });
    console.error(
      'Resume tailoring failed',
      cause instanceof Error ? cause.name : 'Unknown error'
    );
    return error(
      'Resume tailoring failed. Retry or check the model configuration.',
      502
    );
  }
}
