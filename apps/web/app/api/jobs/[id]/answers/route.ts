import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@applypilot/database';
import {
  ANSWER_PROMPT,
  ANSWER_VERSION,
  AnswerReviewSchema,
  planAnswerReview,
  ModelAnswerSchema,
  QuestionInputSchema,
  answerText,
  requiresManualAnswer,
  validateAnswerProposal,
} from '@applypilot/discovery';
import { authorized } from '../../../_lib/auth';
import { extractJson } from '../../../_lib/ai';
import { loadAnswerContext } from '../../../_lib/application-answers';
import { PROFILE_ID } from '../../../_lib/tailoring';

export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
const error = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status });
const postSchema = z.discriminatedUnion('action', [
  z
    .object({ action: z.literal('create'), input: QuestionInputSchema })
    .strict(),
  z
    .object({
      action: z.literal('generate'),
      questionId: z.string().min(1).max(200),
    })
    .strict(),
  z
    .object({
      action: z.literal('manual'),
      questionId: z.string().min(1).max(200),
    })
    .strict(),
]);
const questionWhere = (jobPostingId: string) => ({
  jobPostingId,
  profileId: PROFILE_ID,
});

export async function GET(request: Request, context: Context) {
  if (!authorized(request)) return error('Unauthorized', 401);
  const { id } = await context.params;
  const input = await loadAnswerContext(id);
  if (!input.ok) {
    if (input.status === 422)
      return NextResponse.json({
        questions: [],
        ready: false,
        issue: input.error,
      });
    return error(input.error, input.status);
  }
  const questions = await prisma.applicationQuestion.findMany({
    where: questionWhere(id),
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    include: {
      answers: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 },
      _count: { select: { answers: true } },
    },
  });
  const rows = await Promise.all(
    questions.map(async ({ answers, _count, ...question }) => {
      const ctx = input.input(question);
      const current =
        answers[0]?.inputHash === ctx.inputHash
          ? answers[0]
          : await prisma.applicationAnswer.findUnique({
              where: {
                questionId_inputHash: {
                  questionId: question.id,
                  inputHash: ctx.inputHash,
                },
              },
            });
      return {
        ...question,
        draft: current ?? answers[0] ?? null,
        current: !!current,
        historyCount: _count.answers,
        generationIssue:
          question.mode === 'NARRATIVE' &&
          requiresManualAnswer(question.question)
            ? 'This question needs a manual answer.'
            : ctx.issue,
      };
    })
  );
  return NextResponse.json({ questions: rows, ready: true, issue: null });
}

export async function POST(request: Request, context: Context) {
  if (!authorized(request)) return error('Unauthorized', 401);
  const { id } = await context.params;
  const parsed = postSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return error('Invalid question or generation request.', 400);
  const action = parsed.data;
  const input = await loadAnswerContext(id);
  if (!input.ok) return error(input.error, input.status);
  if (action.action === 'create') {
    if (
      action.input.mode === 'NARRATIVE' &&
      requiresManualAnswer(action.input.question)
    )
      return error(
        'This question requires manual mode. Do not send personal declarations to AI.',
        422
      );
    const count = await prisma.applicationQuestion.count({
      where: questionWhere(id),
    });
    if (count >= 50) return error('Maximum 50 questions per job.', 422);
    const question = await prisma.applicationQuestion.create({
      data: { ...questionWhere(id), ...action.input },
    });
    return NextResponse.json({ question }, { status: 201 });
  }
  const question = await prisma.applicationQuestion.findFirst({
    where: { ...questionWhere(id), id: action.questionId },
  });
  if (!question) return error('Question not found.', 404);
  const ctx = input.input(question);
  const key = { questionId: question.id, inputHash: ctx.inputHash };
  const where = { questionId_inputHash: key };
  const generate = action.action === 'generate';
  if (
    generate &&
    (question.mode !== 'NARRATIVE' || requiresManualAnswer(question.question))
  )
    return error('This question requires a manual answer.', 422);
  const existing = await prisma.applicationAnswer.findUnique({ where });
  if (existing) return NextResponse.json({ draft: existing, cached: true });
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
    const draft = await prisma.applicationAnswer.create({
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
    });
    return NextResponse.json({ draft, cached: false }, { status: 201 });
  } catch (cause) {
    const cached = await prisma.applicationAnswer.findUnique({ where });
    if (cached) return NextResponse.json({ draft: cached, cached: true });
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

export async function PATCH(request: Request, context: Context) {
  if (!authorized(request)) return error('Unauthorized', 401);
  const { id } = await context.params;
  const parsed = AnswerReviewSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success) return error('Invalid answer review request.', 400);
  const action = parsed.data;
  const draft = await prisma.applicationAnswer.findFirst({
    where: { id: action.draftId, question: questionWhere(id) },
    include: { question: true },
  });
  if (!draft) return error('Answer not found.', 404);
  const input = await loadAnswerContext(id);

  const review = planAnswerReview(
    draft,
    input.ok ? input.input(draft.question).inputHash : null,
    draft.question.maxCharacters,
    action
  );
  if (!review.ok) return error(review.error, review.status);
  const saved = await prisma.applicationAnswer.updateMany({
    where: {
      id: draft.id,
      revision: action.revision,
      approvedAt: draft.approvedAt,
    },
    data: {
      answerText: review.answerText,
      revision: { increment: 1 },
      approvedAt: review.approve ? new Date() : null,
    },
  });
  if (!saved.count) return error('Answer changed. Refresh and retry.', 409);
  return NextResponse.json({
    draft: await prisma.applicationAnswer.findUnique({
      where: { id: draft.id },
    }),
  });
}

export async function DELETE(request: Request, context: Context) {
  if (!authorized(request)) return error('Unauthorized', 401);
  const { id } = await context.params;
  const questionId = new URL(request.url).searchParams.get('questionId');
  if (!questionId) return error('Question ID is required.', 400);
  const result = await prisma.applicationQuestion.deleteMany({
    where: { ...questionWhere(id), id: questionId },
  });
  return result.count
    ? NextResponse.json({ deleted: true })
    : error('Question not found.', 404);
}
