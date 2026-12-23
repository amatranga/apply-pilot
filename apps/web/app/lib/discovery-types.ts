import type { JobMetadata } from '@applypilot/discovery';

export type SavedSearch = {
  id: string;
  name: string;
  enabled: boolean;
  intervalMinutes: number;
  nextRunAt: string | null;
  query: {
    keywords: string;
    postedWithinHours: number;
  };
};

export type Run = {
  id: string;
  status: string;
  jobsFound: number;
  jobsNew: number;
  error: string | null;
  createdAt: string;
};

type FilterEvaluation = {
  eligible: boolean;
  reasons: Array<{ code: string; message: string }>;
  unknowns: Array<{ code: string; message: string }>;
};

type MatchResult = {
  score: number;
  factors: Array<{
    code: string;
    points: number;
    maximum: number;
    explanation: string;
  }>;
  matchedSkills: string[];
  missingSkills: string[];
  warnings: string[];
};

export type Job = {
  id: string;
  title: string;
  company: string;
  description?: string | null;
  location: string | null;
  postedAt: string | null;
  canonicalApplyUrl: string | null;
  workplaceType?: string;
  employmentType: string;
  salaryMinUsd: number | null;
  salaryMaxUsd: number | null;
  metadata?: JobMetadata | null;
  evaluation: FilterEvaluation | null;
  match: MatchResult | null;
  evidenceCoverage: number | null;
};

export type JobsResponse = {
  jobs: Job[];
  profileConfigured: boolean;
  page: number;
  total: number;
  pendingCount: number;
};
