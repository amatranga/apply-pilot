import { createHash } from 'node:crypto';
import { prisma, type JobPosting } from '@applypilot/database';
import { filterJob, type FilterResult } from './filtering';
import { matchJob, type MatchResult } from './matching';
import type { CandidateProfileInput } from './candidate-profile';

// Increment whenever filtering, scoring, or evidence semantics change.
export const EVALUATOR_VERSION = '3';

export function evaluationInputHash(
  job: JobPosting,
  candidate: CandidateProfileInput,
) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        job.title,
        job.company,
        job.description,
        job.workplaceType,
        job.employmentType,
        job.salaryMaxUsd,
        candidate.yearsOfExperience,
        candidate.skills,
        candidate.preferences,
      ]),
    )
    .digest('hex');
}

export async function evaluateJobs(
  jobs: JobPosting[],
  profileId: string,
  candidate: CandidateProfileInput,
) {
  const cached = await prisma.jobEvaluation.findMany({
    where: { profileId, jobPostingId: { in: jobs.map((job) => job.id) } },
  });
  const byJob = new Map(cached.map((row) => [row.jobPostingId, row]));
  const results = [];
  // Bound concurrent writes to avoid exhausting the database connection pool.
  for (let offset = 0; offset < jobs.length; offset += 20) {
    const batch = await Promise.all(
      jobs.slice(offset, offset + 20).map(async (job) => {
        const inputHash = evaluationInputHash(job, candidate);
        const existing = byJob.get(job.id);
        if (
          existing?.inputHash === inputHash &&
          existing.evaluatorVersion === EVALUATOR_VERSION
        ) {
          return {
            ...job,
            evaluation: existing.evaluation as unknown as FilterResult,
            match: existing.match as unknown as MatchResult,
            evidenceCoverage: existing.evidenceCoverage,
          };
        }
        const evaluation = filterJob(job, candidate.preferences);
        const match = matchJob(job, candidate);
        // Share of the original scoring weights that could be evaluated.
        const maximum = match.factors.reduce(
          (sum, factor) => sum + factor.maximum,
          0,
        );
        const applicable = match.factors.reduce(
          (sum, factor) => sum + (factor.applicable ? factor.maximum : 0),
          0,
        );
        const evidenceCoverage = maximum
          ? Math.round((100 * applicable) / maximum)
          : 0;
        const data = {
          eligible: evaluation.eligible,
          score: match.score,
          evidenceCoverage,
          evaluation,
          match,
          inputHash,
          evaluatorVersion: EVALUATOR_VERSION,
          evaluatedAt: new Date(),
        };
        await prisma.jobEvaluation.upsert({
          where: {
            jobPostingId_profileId: { jobPostingId: job.id, profileId },
          },
          create: { jobPostingId: job.id, profileId, ...data },
          update: data,
        });
        return { ...job, evaluation, match, evidenceCoverage };
      }),
    );
    results.push(...batch);
  }
  return results;
}

// Single-profile reconciliation; bounded pages and writes.
export async function reconcileEvaluations() {
  const profile = await prisma.candidateProfile.findUnique({
    where: { id: 'primary' },
  });
  if (!profile) return;
  const { CandidateProfileInputSchema } = await import('./candidate-profile');
  const candidate = CandidateProfileInputSchema.parse({
    name: profile.name,
    headline: profile.headline,
    location: profile.location,
    yearsOfExperience: profile.yearsOfExperience,
    skills: profile.skills,
    preferences: profile.preferences,
  });
  let cursor: string | undefined;
  for (;;) {
    const jobs = await prisma.jobPosting.findMany({
      orderBy: { id: 'asc' },
      take: 100,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (!jobs.length) break;
    await evaluateJobs(jobs, profile.id, candidate);
    cursor = jobs[jobs.length - 1].id;
  }
}
