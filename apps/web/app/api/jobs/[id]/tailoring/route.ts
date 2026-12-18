import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@applypilot/database';
import {
  ModelTailoringPlanSchema,
  ResumeSnapshotSchema,
  TailoringPlanSchema,
  TAILORING_PROMPT,
  TAILORING_VERSION,
  renderTailoredResume,
  validateTailoringPlan,
} from '@applypilot/discovery';
import { authorized } from '../../../_lib/auth';
import { extractJson } from '../../../_lib/ai';
import { loadTailoringContext, PROFILE_ID } from '../../../_lib/tailoring';

export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
const error = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status });
const draftSelection = {
  id: true,
  templateId: true,
  templateName: true,
  inputHash: true,
  generatorVersion: true,
  createdAt: true,
  approvedAt: true,
  updatedAt: true,
} as const;
const generateSchema = z
  .object({ templateId: z.string().min(1).max(200) })
  .strict();
const updateSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('approve'),
      draftId: z.string().min(1),
      acceptedRewriteIds: z.array(z.string()).max(150),
      contactLine: z
        .string()
        .trim()
        .max(500)
        .refine((v) => !/[\r\n]/.test(v)),
      acknowledge: z.literal(true),
    })
    .strict(),
  z
    .object({ action: z.literal('reopen'), draftId: z.string().min(1) })
    .strict(),
]);

export async function GET(request: Request, context: Context) {
  if (!authorized(request)) return error('Unauthorized', 401);
  const { id } = await context.params;
  const url = new URL(request.url);
  const job = await prisma.jobPosting.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!job) return error('Job not found', 404);
  const [masters, history, profile] = await Promise.all([
    prisma.resumeTemplate.findMany({
      where: { profileId: PROFILE_ID },
      select: { id: true, name: true, targetRole: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    }),
    prisma.tailoredResume.findMany({
      where: { jobPostingId: id, profileId: PROFILE_ID },
      select: draftSelection,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    }),
    prisma.candidateProfile.findUnique({
      where: { id: PROFILE_ID },
      select: { id: true },
    }),
  ]);
  const templates = masters.map((m) => ({ ...m, available: true }));
  for (const d of history) {
    if (!templates.some((t) => t.id === d.templateId))
      templates.push({
        id: d.templateId,
        name: d.templateName,
        targetRole: '',
        available: false,
      });
  }
  const selectedTemplateId =
    url.searchParams.get('templateId') || templates[0]?.id || null;
  if (selectedTemplateId && !templates.some((t) => t.id === selectedTemplateId))
    return error('Master resume not found', 404);
  if (!profile || !selectedTemplateId)
    return NextResponse.json({
      templates,
      selectedTemplateId,
      drafts: [],
      draft: null,
      current: false,
      ready: false,
      issue: !profile
        ? 'Save a candidate profile first.'
        : 'Create a master resume in Resumes first.',
    });
  const input = await loadTailoringContext(id, selectedTemplateId);
  const drafts = history.filter((d) => d.templateId === selectedTemplateId);
  const requested = url.searchParams.get('draftId');
  const selected = requested
    ? drafts.find((d) => d.id === requested)
    : ((input.ok
        ? drafts.find(
            (d) =>
              d.inputHash === input.inputHash &&
              d.generatorVersion === TAILORING_VERSION
          )
        : undefined) ?? drafts[0]);
  if (requested && !selected) return error('Draft not found', 404);
  const draft = selected
    ? await prisma.tailoredResume.findFirst({
        where: { id: selected.id, jobPostingId: id, profileId: PROFILE_ID },
      })
    : null;
  return NextResponse.json({
    templates,
    selectedTemplateId,
    drafts,
    draft,
    current:
      !!draft &&
      input.ok &&
      draft.inputHash === input.inputHash &&
      draft.generatorVersion === TAILORING_VERSION,
    ready: input.ok,
    issue: input.ok ? null : input.error,
  });
}

export async function POST(request: Request, context: Context) {
  if (!authorized(request)) return error('Unauthorized', 401);
  const { id } = await context.params;
  const parsed = generateSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success) return error('Invalid tailoring request', 400);
  const { templateId } = parsed.data;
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
  if (existing) return NextResponse.json({ draft: existing, cached: true });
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
    const draft = await prisma.tailoredResume.create({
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
    });

    return NextResponse.json({ draft, cached: false }, { status: 201 });
  } catch (cause) {
    // Concurrent requests may generate twice but cannot overwrite a reviewed draft.
    const cached = await prisma.tailoredResume.findUnique({ where });
    if (cached) return NextResponse.json({ draft: cached, cached: true });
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

export async function PATCH(request: Request, context: Context) {
  if (!authorized(request)) return error('Unauthorized', 401);
  const { id } = await context.params;
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error('Invalid review request', 400);
  const action = parsed.data;
  const draft = await prisma.tailoredResume.findFirst({
    where: { id: action.draftId, jobPostingId: id, profileId: PROFILE_ID },
  });
  if (!draft) return error('Draft not found', 404);
  const input = await loadTailoringContext(id, draft.templateId);
  if (
    !input.ok ||
    input.inputHash !== draft.inputHash ||
    draft.generatorVersion !== TAILORING_VERSION
  )
    return error(
      'Draft is stale. Generate a current draft before approving or reopening.',
      409
    );
  if (action.action === 'approve' && draft.approvedAt)
    return error('Draft already approved. Reopen it before editing.', 409);
  if (action.action === 'reopen' && !draft.approvedAt)
    return error('Draft is not approved.', 409);
  const snapshot = ResumeSnapshotSchema.parse(draft.snapshot);
  const plan = TailoringPlanSchema.parse(draft.plan);
  const acceptedRewriteIds =
    action.action === 'approve'
      ? action.acceptedRewriteIds
      : draft.acceptedRewriteIds;
  const contactLine =
    action.action === 'approve' ? action.contactLine : draft.contactLine;
  let resumeText: string;
  try {
    resumeText = renderTailoredResume(
      snapshot,
      plan,
      acceptedRewriteIds,
      contactLine
    );
  } catch {
    return error('Invalid rewrite selection.', 400);
  }
  const saved = await prisma.tailoredResume.updateMany({
    where: {
      id: draft.id,
      jobPostingId: id,
      profileId: PROFILE_ID,
      updatedAt: draft.updatedAt,
      approvedAt: draft.approvedAt,
    },
    data: {
      resumeText,
      contactLine,
      acceptedRewriteIds,
      approvedAt: action.action === 'approve' ? new Date() : null,
    },
  });
  if (!saved.count) return error('Draft changed; reload and retry.', 409);
  const updated = await prisma.tailoredResume.findUnique({
    where: { id: draft.id },
  });
  return NextResponse.json({ draft: updated });
}
