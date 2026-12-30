import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@applypilot/database';
import {
  AnswerReviewSchema,
  planAnswerReview,
  QuestionInputSchema,
  requiresManualAnswer,
} from '@applypilot/discovery';
import { authorized } from '../../../_lib/auth';
import { prepareAnswer } from '@applypilot/discovery/preparation/generate-answer';
import {
  preparationOwner,
  savePreparation,
  preparationConflict,
} from '@applypilot/discovery/preparation/preparation-owner';
import { loadAnswerContext } from '../../../_lib/application-answers';
import { PROFILE_ID } from '../../../_lib/tailoring';
import {
  isManualOnlyQuestion,
  classifyApplicationQuestion,
} from '@applypilot/discovery/application-question-policy';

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
      if (isManualOnlyQuestion(question.question))
        return {
          ...question,
          draft: null,
          current: false,
          historyCount: _count.answers,
          generationIssue:
            'Manual only — complete directly on employer site. Delete any legacy saved answers.',
          category: classifyApplicationQuestion(question.question),
          manualOnly: true,
          suggestion: null,
        };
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
        category: classifyApplicationQuestion(question.question),
        manualOnly: false,
        suggestion: ctx.suggestion,
        authorizationSuggestion: ctx.authorizationSuggestion,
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
  const owner = action.action === 'create' ? await preparationOwner(id) : null;
  const input = await loadAnswerContext(id);
  if (!input.ok) return error(input.error, input.status);
  if (action.action === 'create') {
    if (isManualOnlyQuestion(action.input.question))
      return error(
        'Manual only — complete directly on the employer site; do not save an answer here.',
        422
      );
    if (
      action.input.mode === 'NARRATIVE' &&
      requiresManualAnswer(action.input.question)
    )
      return error(
        'This question requires manual mode. Do not send personal declarations to AI.',
        422
      );
    try {
      const question = await savePreparation(id, owner, async (db) => {
        const count = await db.applicationQuestion.count({
          where: questionWhere(id),
        });
        if (count >= 50) return null;
        return db.applicationQuestion.create({
          data: { ...questionWhere(id), ...action.input },
        });
      });
      if (!question) return error('Maximum 50 questions per job.', 422);
      return NextResponse.json({ question }, { status: 201 });
    } catch (cause) {
      if (preparationConflict(cause))
        return error(
          'Application changed while saving. Refresh and retry.',
          409
        );
      throw cause;
    }
  }
  const result = await prepareAnswer(
    id,
    action.questionId,
    action.action === 'generate'
  );
  return NextResponse.json(result.body, { status: result.status });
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
  if (isManualOnlyQuestion(draft.question.question))
    return error('Manual only — complete directly on the employer site.', 422);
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
