import type { JobSourceFilter } from '@applypilot/discovery/job-source-filter';
export type { JobSourceFilter };
export const keys = {
  applications: '/api/applications',
  application: (id: string) => `/api/applications/${encodeURIComponent(id)}`,
  formInspection: (id: string) =>
    `/api/applications/${encodeURIComponent(id)}/form`,
  backgroundStatus: (
    id: string,
    kind: 'cover-letter' | 'form' | 'preparation'
  ) => `/api/applications/${encodeURIComponent(id)}/${kind}/status`,
  profile: '/api/profile',
  searches: '/api/searches',
  runs: (id: string) => `/api/searches/${encodeURIComponent(id)}/runs`,
  jobs: (page: number, source: JobSourceFilter = 'all') =>
    `/api/jobs?page=${page}${source === 'all' ? '' : '&source=' + source}`,
  career: (resumes: boolean) => `career:${resumes ? 'resumes' : 'history'}`,
  requirements: (id: string) =>
    `/api/jobs/${encodeURIComponent(id)}/requirements`,
  skillGaps: (id: string) => `/api/jobs/${encodeURIComponent(id)}/skill-gaps`,
  answers: (id: string) => `/api/jobs/${encodeURIComponent(id)}/answers`,
  tailoring: (id: string) => `/api/jobs/${encodeURIComponent(id)}/tailoring`,
};
export const isApplications = (key: string) =>
  key === keys.applications ||
  /^\/api\/applications\/[^/]+(?:\/form)?$/.test(key);
export const isJobs = (key: string) => key.startsWith('/api/jobs?page=');
export const isRuns = (key: string) =>
  /^\/api\/searches\/[^/]+\/runs$/.test(key);
export const isTailoring = (key: string) =>
  /^\/api\/jobs\/[^/]+\/tailoring$/.test(key);
export const isRequirements = (key: string) =>
  /^\/api\/jobs\/[^/]+\/requirements$/.test(key);
export const isAnswers = (key: string) =>
  /^\/api\/jobs\/[^/]+\/answers$/.test(key);
export const isSkillGaps = (key: string) =>
  /^\/api\/jobs\/[^/]+\/skill-gaps$/.test(key);
export const affectedByProfile = (key: string) =>
  isJobs(key) ||
  isTailoring(key) ||
  isAnswers(key) ||
  isSkillGaps(key) ||
  isApplications(key);
export const affectedByCareer = (resource: string) => (key: string) =>
  key === keys.career(resource === 'resumes') ||
  isTailoring(key) ||
  isApplications(key) ||
  (resource === 'resumes' ? isSkillGaps(key) : isAnswers(key));
