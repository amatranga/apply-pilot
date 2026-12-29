import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JobPosting } from '@applypilot/database';
import type { CandidateProfileInput } from '../src/candidate-profile';

const db = vi.hoisted(() => ({
  jobEvaluation: { findMany: vi.fn(), upsert: vi.fn() },
  candidateProfile: { findUnique: vi.fn() },
  jobPosting: { findMany: vi.fn() },
}));
vi.mock('@applypilot/database', () => ({ prisma: db }));
import {
  EVALUATOR_VERSION,
  evaluateJobs,
  evaluationInputHash,
  reconcileEvaluations,
} from '../src/job-evaluation';

const job = {
  id: 'job',
  title: 'Engineer',
  company: 'Example',
  description: 'Required skills: React, Docker.',
  workplaceType: 'REMOTE',
  employmentType: 'FULL_TIME',
  salaryMaxUsd: null,
} as JobPosting;
const candidate: CandidateProfileInput = {
  name: 'Candidate',
  headline: null,
  location: null,
  yearsOfExperience: null,
  skills: { primary: ['React'], secondary: [] },
  preferences: {
    targetTitles: ['Engineer'],
    workplaceTypes: ['REMOTE'],
    employmentTypes: ['FULL_TIME'],
    minimumBaseSalary: null,
    preferredIndustries: [],
    excludedCompanies: [],
  },
};
beforeEach(() => {
  vi.resetAllMocks();
  db.jobEvaluation.upsert.mockResolvedValue({});
});
describe('evaluation version and hash', () => {
  it('reconciles an outdated v3 evaluation without rediscovery', async () => {
    db.candidateProfile.findUnique.mockResolvedValue({
      ...candidate,
      id: 'primary',
    });
    db.jobPosting.findMany
      .mockResolvedValueOnce([job])
      .mockResolvedValueOnce([]);
    db.jobEvaluation.findMany.mockResolvedValue([
      {
        jobPostingId: job.id,
        inputHash: evaluationInputHash(job, candidate),
        evaluatorVersion: '3',
      },
    ]);
    await reconcileEvaluations();
    expect(EVALUATOR_VERSION).toBe('4');
    expect(db.jobEvaluation.upsert).toHaveBeenCalledTimes(1);
    const data = db.jobEvaluation.upsert.mock.calls[0][0].update;
    expect(data).toMatchObject({
      evaluatorVersion: '4',
      score: 60,
      evidenceCoverage: 80,
    });
    expect(data.match.factors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'SKILL_ALIGNMENT', points: 20 }),
      ])
    );
    expect(db.jobPosting.findMany).toHaveBeenCalledTimes(2);
  });

  it('reuses current evaluations and recalculates when the profile changes', async () => {
    db.jobEvaluation.findMany.mockResolvedValue([]);
    const [first] = await evaluateJobs([job], 'primary', candidate);
    const stored = db.jobEvaluation.upsert.mock.calls[0][0].update;
    db.jobEvaluation.upsert.mockClear();
    db.jobEvaluation.findMany.mockResolvedValue([
      { ...stored, jobPostingId: job.id },
    ]);
    const [cached] = await evaluateJobs([job], 'primary', candidate);
    expect(cached).toEqual(first);
    expect(db.jobEvaluation.upsert).not.toHaveBeenCalled();
    const [updated] = await evaluateJobs([job], 'primary', {
      ...candidate,
      skills: { primary: ['React', 'Docker'], secondary: [] },
    });
    expect(updated.match.score).toBe(80);
    expect(db.jobEvaluation.upsert).toHaveBeenCalledTimes(1);
  });
});
