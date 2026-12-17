import { z } from 'zod';
import type { JobSourceAdapter, NormalizedJob, SearchQuery } from './types';
import {
  enrichJobMetadata,
  metadataColumns,
  type ProviderMetadata,
} from './job-metadata';
export { annualUsdSalary, normalizeEmploymentType } from './job-metadata';

const Parameters = z.object({
  query: z.string(),
  num_pages: z.number(),
  date_posted: z.string(),
  work_from_home: z.boolean(),
  country: z.string(),
  language: z.string(),
});

const RawJob = z.object({
  job_id: z.string(),
  job_title: z.string(),
  employer_name: z.string(),
  employer_logo: z.string().nullish(),
  employer_website: z.string().nullish(),
  job_publisher: z.string().nullish(),
  job_employment_type: z.string().nullish().catch(null),
  job_employment_types: z.array(z.string()).nullish().catch(null),
  job_description: z.string().nullish(),
  job_min_salary: z.number().nullish().catch(null),
  job_max_salary: z.number().nullish().catch(null),
  job_salary_period: z.string().nullish().catch(null),
  job_salary_currency: z.string().nullish().catch(null),
  job_salary_string: z.string().nullish().catch(null),
  job_location: z.string().nullish().catch(null),
  job_highlights: z
    .object({
      Qualifications: z.array(z.string()).nullish().catch(null),
      Responsibilities: z.array(z.string()).nullish().catch(null),
      Benefits: z.array(z.string()).nullish().catch(null),
    })
    .nullish()
    .catch(null),
  job_city: z.string().nullish(),
  job_state: z.string().nullish(),
  job_country: z.string().nullish(),
  job_is_remote: z.boolean().nullish(),
  job_posted_at_datetime_utc: z.string().nullish(),
  job_apply_link: z.string().nullish(),
  job_google_link: z.string().nullish(),
});

const ResponseSchema = z.object({
  status: z.string(),
  request_id: z.string(),
  parameters: Parameters,
  data: z.object({ jobs: z.array(RawJob) }),
});

export class JSearchAdapter implements JobSourceAdapter {
  readonly provider = 'jsearch';
  constructor(
    private apiKey: string,
    private fetcher: typeof fetch = fetch,
  ) {}
  async search(
    query: SearchQuery,
    signal?: AbortSignal,
  ): Promise<NormalizedJob[]> {
    const jobs: NormalizedJob[] = [];
    // search-v2 fetches num_pages in one call and ignores the old page parameter.
    const params = new URLSearchParams({
      query: query.keywords,
      country: query.country,
      date_posted:
        query.postedWithinHours <= 24
          ? 'today'
          : query.postedWithinHours <= 72
            ? '3days'
            : query.postedWithinHours <= 168
              ? 'week'
              : 'month',
      num_pages: String(query.maxPages ?? 1),
    });
    if (query.remoteOnly) params.set('work_from_home', 'true');
    const response = await this.fetcher(
      `https://api.openwebninja.com/jsearch/search-v2?${params}`,
      {
        headers: {
          'X-API-Key': this.apiKey,
        },
        signal,
      },
    );

    if (!response.ok) {
      const errorBody = await response.text();

      console.error('JSearch request failed', {
        status: response.status,
        body: errorBody,
      });

      throw new Error(`JSearch HTTP ${response.status}`);
    }

    const parsed = ResponseSchema.parse(await response.json());

    jobs.push(
      ...parsed.data.jobs.map((job): NormalizedJob => {
        const providerMetadata: ProviderMetadata = {
          employmentTypes: job.job_employment_types ?? [],
          employmentType: job.job_employment_type ?? null,
          minSalary: job.job_min_salary ?? null,
          maxSalary: job.job_max_salary ?? null,
          salaryCurrency: job.job_salary_currency ?? null,
          salaryPeriod: job.job_salary_period ?? null,
          salaryString: job.job_salary_string ?? null,
          country: job.job_country ?? null,
          remote: job.job_is_remote ?? null,
          location: job.job_location ?? null,
          highlights: {
            qualifications: job.job_highlights?.Qualifications ?? [],
            responsibilities: job.job_highlights?.Responsibilities ?? [],
            benefits: job.job_highlights?.Benefits ?? [],
          },
        };
        const metadata = enrichJobMetadata({
          title: job.job_title,
          description: job.job_description ?? null,
          provider: providerMetadata,
        });
        return {
          provider: this.provider,
          externalId: job.job_id,
          title: job.job_title,
          company: job.employer_name,
          description: job.job_description ?? null,
          location:
            job.job_location?.trim() ||
            [job.job_city, job.job_state, job.job_country]
              .filter(Boolean)
              .join(', ') ||
            null,
          ...metadataColumns(metadata),
          metadata,
          providerMetadata,
          postedAt:
            job.job_posted_at_datetime_utc &&
            !Number.isNaN(Date.parse(job.job_posted_at_datetime_utc))
              ? new Date(job.job_posted_at_datetime_utc)
              : null,
          sourceUrl: job.job_google_link ?? null,
          applyUrl: job.job_apply_link ?? null,
        };
      }),
    );
    console.info('JSearch metadata coverage', {
      fetched: jobs.length,
      rawEmploymentPresent: jobs.filter(
        (j) =>
          j.providerMetadata?.employmentType ||
          j.providerMetadata?.employmentTypes.length,
      ).length,
      rawSalaryBoundsPresent: jobs.filter(
        (j) =>
          j.providerMetadata?.minSalary != null ||
          j.providerMetadata?.maxSalary != null,
      ).length,
      rawSalaryTextPresent: jobs.filter((j) => j.providerMetadata?.salaryString)
        .length,
      rawCurrencyPresent: jobs.filter((j) => j.providerMetadata?.salaryCurrency)
        .length,
      rawPeriodPresent: jobs.filter((j) => j.providerMetadata?.salaryPeriod)
        .length,
      employmentKnown: jobs.filter((j) => j.employmentType !== 'UNKNOWN')
        .length,
      compensationFound: jobs.filter((j) => j.metadata?.salary != null).length,
      comparableAnnualSalary: jobs.filter((j) => j.salaryMaxUsd != null).length,
      experienceFound: jobs.filter((j) => j.metadata?.experience.length).length,
      skillsFound: jobs.filter((j) => j.metadata?.skills.length).length,
      industryFound: jobs.filter((j) => j.metadata?.industries.length).length,
    });
    return jobs;
  }
}
