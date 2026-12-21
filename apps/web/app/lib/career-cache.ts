import { keys, affectedByCareer } from './cache-keys';
import type { useApiCache } from '../hooks/useApiCache';

export type RecordRow = { id: string } & Record<string, unknown>;
export type CareerRecords = Record<string, RecordRow[]>;
type Api = ReturnType<typeof useApiCache>;

export const careerSections = [
  { resource: 'experience', title: 'Work experience' },
  { resource: 'accomplishments', title: 'Accomplishments' },
  { resource: 'education', title: 'Education' },
  { resource: 'projects', title: 'Projects' },
  { resource: 'certifications', title: 'Certifications' },
];
export const resumeSections = [
  { resource: 'resumes', title: 'Master resumes' },
];

export function refreshCareer(api: Api, resumes: boolean) {
  return api.load<CareerRecords>(keys.career(resumes), async () => {
    const sections = resumes ? resumeSections : careerSections;
    return Object.fromEntries(
      await Promise.all(
        sections.map(async ({ resource }) => {
          const data = await api.request<{ records: RecordRow[] }>(
            `/api/career/${resource}`
          );
          return [resource, data.records];
        })
      )
    );
  });
}

export async function afterCareerWrite(
  api: Api,
  resource: string,
  shouldRefresh: boolean
) {
  await api.invalidate(affectedByCareer(resource));
  // Refresh the affected loaded workspace, even if the write was started on
  // another route (e.g. an imported work experience on Resumes).
  if (shouldRefresh) await refreshCareer(api, resource === 'resumes');
}
