import {
  preparationConflict,
  preparationOwner,
  savePreparation,
} from './preparation-owner';
import { prisma } from '@applypilot/database';
import {
  ANSWER_PROMPT,
  ANSWER_VERSION,
  ModelAnswerSchema,
  answerText,
  requiresManualAnswer,
  validateAnswerProposal,
} from '../index';
import { extractJson } from './ai';
import { loadAnswerContext } from './application-answers';
import { PROFILE_ID } from './tailoring';
import { reply, error } from './result';
import { isManualOnlyQuestion } from '../application-question-policy';
const questionWhere = (jobPostingId: string) => ({
  jobPostingId,
  profileId: PROFILE_ID,
});
export async function prepareAnswer(
  id: string,
  questionId: string,
  generate: boolean
) {
  const owner = await preparationOwner(id);
  const input = await loadAnswerContext(id);
  if (!input.ok) return error(input.error, input.status);
  const question = await prisma.applicationQuestion.findFirst({
    where: { ...questionWhere(id), id: questionId },
  });
  if (!question) return error('Question not found.', 404);
  if (isManualOnlyQuestion(question.question))
    return error('Manual only — complete directly on the employer site.', 422);
  const ctx = input.input(question);
  const key = { questionId: question.id, inputHash: ctx.inputHash };
  const where = { questionId_inputHash: key };
  if (
    generate &&
    (question.mode !== 'NARRATIVE' || requiresManualAnswer(question.question))
  )
    return error('This question requires a manual answer.', 422);
  const existing = await prisma.applicationAnswer.findUnique({ where });
  if (existing) return reply({ draft: existing, cached: true });
  if (generate && ctx.issue) return error(ctx.issue, 422);
  if (generate && !process.env.OPENAI_API_KEY)
    return error('Configure OPENAI_API_KEY.', 503);
  try {
    const result = generate
      ? await extractJson(
          ANSWER_PROMPT,
          ctx.prompt,
          ModelAnswerSchema,
          ctx.model!
        )
      : null;
    const proposal = result
      ? validateAnswerProposal(ctx.snapshot, result.data)
      : null;
    const latest = await loadAnswerContext(id);
    if (!latest.ok || latest.input(question).inputHash !== ctx.inputHash)
      return error(
        'Inputs changed during preparation. Refresh and retry.',
        409
      );
    const draft = await savePreparation(id, owner, (db) =>
      db.applicationAnswer.create({
        data: {
          ...key,
          generatorVersion: ANSWER_VERSION,
          model: result ? ctx.model : null,
          // Avoid persisting unnecessary career evidence for manually created drafts.
          snapshot: result ? ctx.snapshot : { ...ctx.snapshot, facts: [] },
          ...(proposal ? { proposal } : {}),
          answerText: proposal ? answerText(proposal) : '',
          usage: result?.usage ?? undefined,
          durationMs: result?.durationMs ?? null,
        },
      })
    );
    return reply({ draft, cached: false }, { status: 201 });
  } catch (cause) {
    if (preparationConflict(cause))
      return error(
        'Application changed during answer preparation. Refresh and retry.',
        409
      );
    const cached = await prisma.applicationAnswer.findUnique({ where });
    if (cached) return reply({ draft: cached, cached: true });
    console.error(
      'Application answer preparation failed',
      cause instanceof Error ? cause.name : 'Unknown error'
    );
    return error(
      'Answer preparation failed. Retry or start a manual draft.',
      502
    );
  }
}
