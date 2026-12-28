import { createHash } from 'node:crypto';
import { z } from 'zod';
import { prisma, type Prisma } from '@applypilot/database';
import {
  buildResumeSnapshot,
  CandidateProfileInputSchema,
  MAX_TAILORING_INPUT_CHARS,
  tailoringInputHash,
  tailoringPromptInput,
} from '../index';
import { aiModel, verifyEvidence } from './ai';
import { REQUIREMENTS_VERSION } from './job-requirements';

export const PROFILE_ID = 'primary';
const savedRequirements = z.object({
  items: z
    .array(
      z.object({
        category: z.string(),
        requirement: z.string().min(1),
        evidence: z.string().min(1),
        evidenceVerified: z.boolean(),
      })
    )
    .max(100),
});
const relevant = new Set([
  'required_skill',
  'preferred_skill',
  'experience',
  'education',
  'responsibility',
  'leadership',
  'industry',
]);
const failure = (status: number, error: string) => ({
  ok: false as const,
  status,
  error,
});

/** Always read fresh inputs; never send stale extractions or unverified quotes. */
export async function loadTailoringContext(
  jobId: string,
  templateId: string,
  db: Prisma.TransactionClient = prisma
) {
  const [job, profile, template] = await Promise.all([
    db.jobPosting.findUnique({
      where: { id: jobId },
      include: { requirements: true },
    }),
    db.candidateProfile.findUnique({
      where: { id: PROFILE_ID },
      include: {
        experience: true,
        accomplishments: true,
        projects: true,
        education: true,
        certifications: true,
      },
    }),
    db.resumeTemplate.findFirst({
      where: { id: templateId, profileId: PROFILE_ID },
    }),
  ]);
  if (!job) return failure(404, 'Job not found.');
  if (!profile) return failure(422, 'Save a candidate profile first.');
  if (!template) return failure(404, 'Master resume not found.');
  const skills = CandidateProfileInputSchema.shape.skills.safeParse(
    profile.skills
  );
  if (!skills.success)
    return failure(422, 'Review and save candidate skills first.');
  const description = job.description ?? '';
  const descriptionHash = createHash('sha256')
    .update(description)
    .digest('hex');
  const model = aiModel();
  const record = job.requirements;
  if (
    !record ||
    record.inputHash !== descriptionHash ||
    record.extractorVersion !== REQUIREMENTS_VERSION ||
    record.model !== model
  )
    return failure(409, 'Extract current job requirements first.');
  const parsed = savedRequirements.safeParse(record.requirements);
  if (!parsed.success)
    return failure(422, 'Saved job requirements are invalid.');
  const requirements = parsed.data.items.flatMap((item, i) =>
    relevant.has(item.category) &&
    item.evidenceVerified &&
    verifyEvidence(description, item.evidence)
      ? [
          {
            id: `requirement:${i}`,
            category: item.category,
            requirement: item.requirement,
            evidence: item.evidence,
          },
        ]
      : []
  );
  if (!requirements.length)
    return failure(
      422,
      'No verified career-related requirements are available for this job.'
    );
  const snapshot = buildResumeSnapshot({
    candidate: {
      name: profile.name,
      headline: profile.headline,
      location: profile.location,
      skills: skills.data,
    },
    template,
    job: {
      id: job.id,
      title: job.title,
      company: job.company,
      descriptionHash,
      workplaceType: job.workplaceType,
      employmentType: job.employmentType,
      requirementVersion: record.extractorVersion,
      requirementModel: record.model,
    },
    requirements,
    experience: profile.experience,
    accomplishments: profile.accomplishments,
    projects: profile.projects,
    education: profile.education,
    certifications: profile.certifications,
  });
  if (
    !snapshot.facts.some((f) =>
      ['responsibility', 'accomplishment', 'project'].includes(f.kind)
    )
  )
    return failure(
      422,
      'Import or add structured career contributions before tailoring.'
    );
  const prompt = tailoringPromptInput(snapshot);
  if (
    prompt.length > MAX_TAILORING_INPUT_CHARS ||
    JSON.stringify(snapshot).length > 300_000 ||
    snapshot.facts.length > 1800
  )
    return failure(
      422,
      'Tailoring input is too large; reduce the saved evidence or master resume size.'
    );
  return {
    ok: true as const,
    snapshot,
    inputHash: tailoringInputHash(snapshot, model),
    model,
    prompt,
  };
}
