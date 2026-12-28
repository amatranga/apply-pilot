import { describe, expect, it, vi } from 'vitest';
import { JSearchAdapter } from '../src/jsearch';

describe('JSearch metadata integration', () => {
  it('persists selected source evidence and normalizes from a v2 response', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 'OK',
          request_id: 'fixture',
          parameters: {
            query: 'Software Engineer',
            num_pages: 1,
            date_posted: 'today',
            work_from_home: true,
            country: 'us',
            language: 'en',
          },
          data: {
            jobs: [
              {
                job_id: 'id',
                job_title: 'Senior Software Engineer',
                employer_name: 'Example',
                job_employment_type: 'Full-time',
                job_employment_types: ['UNKNOWN'],
                job_description:
                  'Base salary: USD 150k–180k annually.\n5–7 years of experience required.',
                job_min_salary: null,
                job_max_salary: null,
                job_salary_period: null,
                job_salary_currency: null,
                job_salary_string: 'USD 150k–180k a year',
                job_country: 'US',
                job_location: 'Anywhere',
                job_is_remote: true,
                job_highlights: { Qualifications: ['React and TypeScript'] },
                job_posted_at_datetime_utc: '2026-12-17T12:00:00Z',
              },
            ],
          },
        })
      )
    );
    const [job] = await new JSearchAdapter('fixture-key', fetcher).search({
      keywords: 'Software Engineer',
      country: 'us',
      remoteOnly: true,
      postedWithinHours: 24,
      maxPages: 1,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(job.employmentType).toBe('FULL_TIME');
    expect(job.salaryMaxUsd).toBe(180000);
    expect(job.location).toBe('Anywhere');
    expect(job.providerMetadata?.salaryString).toBe('USD 150k–180k a year');
    expect(job.metadata?.experience[0].minYears).toBe(5);
    expect(job.metadata?.skills.map((x) => x.value)).toContain('TypeScript');
  });
  it('fetches maxPages=2 in a single v2 request and never sends page', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 'OK',
          request_id: 'fixture',
          parameters: {
            query: 'Engineer',
            num_pages: 2,
            date_posted: 'today',
            work_from_home: true,
            country: 'us',
            language: 'en',
          },
          data: {
            jobs: [
              { job_id: 'a', job_title: 'Engineer', employer_name: 'Example' },
              { job_id: 'b', job_title: 'Engineer', employer_name: 'Other' },
            ],
          },
        })
      )
    );
    const jobs = await new JSearchAdapter('fixture-key', fetcher).search({
      keywords: 'Engineer',
      country: 'us',
      remoteOnly: true,
      postedWithinHours: 24,
      maxPages: 2,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetcher.mock.calls[0][0]));
    expect(url.searchParams.get('num_pages')).toBe('2');
    expect(url.searchParams.has('page')).toBe(false);
    expect(jobs.map((job) => job.externalId)).toEqual(['a', 'b']);
  });
});
