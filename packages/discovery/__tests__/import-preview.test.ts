import { describe, expect, it, vi } from 'vitest';
import {
  DraftSchema,
  InitialImportSchema,
  validateDraft,
} from '../src/imports/import-schema';
import {
  initialDraft,
  normalizeReviewed,
  validOriginal,
  importIdentity,
} from '../src/imports/import-preview';
import {
  extractJobPage,
  plainDescription,
} from '../src/imports/extract-job-page';
import { jobSourceWhere } from '../src/job-source-filter';

const secret = 'test';
const url = 'https://company.example/jobs/12345';
const text =
  'Job title: Senior Software Engineer\nCompany: Example\nRequired skills: React, TypeScript.\nEmployment type: Full-time\nLocation: Remote\nSalary: USD 150k–185k a year';
const structured = {
  '@type': 'JobPosting',
  title: 'Senior Software Engineer',
  hiringOrganization: { name: 'Example' },
  description:
    '<p>Required skills: React &amp; TypeScript.</p><script>alert(1)</script>',
  datePosted: '2026-01-01',
  employmentType: 'FULL_TIME',
  jobLocationType: 'TELECOMMUTE',
  jobLocation: {
    address: {
      addressLocality: 'Chicago',
      addressRegion: 'IL',
      addressCountry: 'US',
    },
  },
  baseSalary: {
    currency: 'USD',
    value: { minValue: 150000, maxValue: 185000, unitText: 'YEAR' },
  },
};
const html = (value: unknown) =>
  '<html><script type="application/ld+json">' +
  JSON.stringify(value).replace(/</g, '\\u003c') +
  '</script></html>';

describe('manual import extraction and validation', () => {
  it('extracts an individual JSON-LD posting from a graph', () => {
    const result = extractJobPage(
      html({ '@graph': [{ '@type': 'Organization' }, structured] })
    );
    // Script content must not enter the plain description.
    expect(plainDescription(structured.description)).toBe(
      'Required skills: React & TypeScript.'
    );
    expect(result.job).toMatchObject({
      title: structured.title,
      company: 'Example',
      postedAt: '2026-01-01',
      provider: {
        remote: true,
        minSalary: 150000,
        maxSalary: 185000,
        salaryPeriod: 'YEAR',
      },
    });
  });
  it('does not guess which of several structured postings to import', () => {
    expect(
      extractJobPage(html([structured, { ...structured, title: 'Other' }])).job
    ).toBeNull();
    expect(
      extractJobPage('<script type="application/ld+json">invalid</script>').job
    ).toBeNull();
    expect(extractJobPage('<!--' + html(structured) + '-->').job).toBeNull();
  });
  it('uses pasted text without making a network request and preserves labels', async () => {
    const retrieve = vi.fn();
    const original = await initialDraft(
      { sourceUrl: url, description: text, retrieveUrl: false },
      secret,
      retrieve
    );
    expect(retrieve).not.toHaveBeenCalled();
    expect(validOriginal(original, secret)).toBe(true);
    const { job, origins, issues } = normalizeReviewed(
      original.snapshot.draft,
      original
    );
    expect(job).toMatchObject({
      title: structured.title,
      company: 'Example',
      postedAt: null,
      description: text,
      salaryMaxUsd: 185000,
    });
    expect(origins).toMatchObject({
      title: 'description',
      company: 'description',
      description: 'user',
      sourceUrl: 'user',
    });
    expect(issues.some((i) => i.severity === 'error')).toBe(false);
  });
  it('retrieves a URL-only posting, grounds structured fields, and preserves supplied JD when both are present', async () => {
    const retrieve = vi.fn(async () => ({
      html: html({
        ...structured,
        description: '<p>React &amp; TypeScript</p>',
      }),
      finalUrl: url,
    }));
    const original = await initialDraft(
      { sourceUrl: url, description: '', retrieveUrl: true },
      secret,
      retrieve
    );
    expect(original.snapshot.draft).toMatchObject({
      title: structured.title,
      company: 'Example',
      workplaceType: 'REMOTE',
      employmentType: 'FULL_TIME',
      description: 'React & TypeScript',
      compensation: {
        min: 150000,
        max: 185000,
        currency: 'USD',
        period: 'YEAR',
        baseSalaryConfirmed: true,
      },
    });
    expect(
      normalizeReviewed(original.snapshot.draft, original).origins.compensation
    ).toBe('page');
    const override = await initialDraft(
      { sourceUrl: url, description: text, retrieveUrl: true },
      secret,
      retrieve
    );
    expect(override.snapshot.draft.description).toBe(text);
  });
  it('keeps the URL on retrieval failure and requires a description', async () => {
    const original = await initialDraft(
      { sourceUrl: url, description: '', retrieveUrl: true },
      secret,
      vi.fn(async () => {
        throw Error('blocked');
      })
    );
    expect(original.snapshot.draft).toMatchObject({
      sourceUrl: url,
      applyUrl: url,
      description: '',
    });
    expect(original.snapshot.warnings[0]).toContain(
      'Could not safely retrieve'
    );
    expect(
      validateDraft(original.snapshot.draft)
        .filter((i) => i.severity === 'error')
        .map((i) => i.field)
    ).toEqual(['title', 'company', 'description']);
  });
  it('allows unknown date, URL and compensation but rejects malformed values and inverted ranges', async () => {
    const original = await initialDraft(
      { sourceUrl: null, description: text, retrieveUrl: false },
      secret
    );
    const draft = { ...original.snapshot.draft, compensation: null };
    expect(validateDraft(draft).every((i) => i.severity === 'warning')).toBe(
      true
    );
    expect(
      InitialImportSchema.safeParse({
        sourceUrl: 'file:///etc/passwd',
        description: 'x',
        retrieveUrl: true,
      }).success
    ).toBe(false);
    expect(
      InitialImportSchema.safeParse({
        sourceUrl: 'https://u:p@example.com/jobs/1',
        description: 'x',
      }).success
    ).toBe(false);
    expect(
      DraftSchema.safeParse({
        ...draft,
        compensation: {
          min: -1,
          max: 10,
          currency: 'USD',
          period: 'YEAR',
          baseSalaryConfirmed: true,
        },
      }).success
    ).toBe(false);
    expect(
      validateDraft({ ...draft, postedAt: '2026-02-30' }).some(
        (i) => i.field === 'postedAt' && i.severity === 'error'
      )
    ).toBe(true);
    expect(
      validateDraft(
        { ...draft, postedAt: '2099-01-01' },
        new Date('2026-01-01')
      ).some((i) => i.field === 'postedAt' && i.severity === 'error')
    ).toBe(true);
    const inverted = {
      ...draft,
      compensation: {
        min: 200,
        max: 100,
        currency: 'USD',
        period: 'YEAR' as const,
        baseSalaryConfirmed: true,
      },
    };
    expect(
      validateDraft(inverted).some(
        (i) => i.field === 'compensation' && i.severity === 'error'
      )
    ).toBe(true);
  });
  it('requires explicitly comparable base pay, preserves nonannual pay and marks corrections as reviewed', async () => {
    const original = await initialDraft(
      { sourceUrl: null, description: text, retrieveUrl: false },
      secret
    );
    const changed = {
      ...original.snapshot.draft,
      workplaceType: 'HYBRID' as const,
      compensation: {
        min: 80,
        max: 100,
        currency: 'USD',
        period: 'HOUR' as const,
        baseSalaryConfirmed: true,
      },
    };
    const result = normalizeReviewed(changed, original);
    expect(result.job).toMatchObject({
      workplaceType: 'HYBRID',
      salaryMinUsd: null,
      salaryMaxUsd: null,
      metadata: { salary: { min: 80, max: 100, comparable: false } },
    });
    expect(result.origins.workplaceType).toBe('user');
    expect(result.job.metadata?.workplace.evidence[0].source).toBe('manual');
    expect(
      normalizeReviewed(
        {
          ...changed,
          compensation: {
            min: 150000,
            max: 180000,
            currency: 'USD',
            period: 'YEAR',
            baseSalaryConfirmed: false,
          },
        },
        original
      ).job.salaryMaxUsd
    ).toBeNull();
  });
  it('rejects changed original provenance and isolates proof by API token', async () => {
    const original = await initialDraft(
      { sourceUrl: null, description: text, retrieveUrl: false },
      secret
    );
    expect(validOriginal(original, 'different')).toBe(false);
    expect(
      validOriginal(
        {
          ...original,
          snapshot: {
            ...original.snapshot,
            origins: { ...original.snapshot.origins, title: 'page' },
          },
        },
        secret
      )
    ).toBe(false);
  });
  it('deduplicates canonical URL variants and exact URL-less reimports without merging generic URLs', async () => {
    const {
      snapshot: { draft },
    } = await initialDraft(
      { sourceUrl: null, description: text, retrieveUrl: false },
      secret
    );
    const one = importIdentity({
      ...draft,
      applyUrl: 'https://linkedin.com/jobs/view/12345?utm_source=x',
    });
    const two = importIdentity({
      ...draft,
      applyUrl: 'https://www.linkedin.com/jobs/view/engineer-12345',
    });
    expect(one.externalId).toBe(two.externalId);
    expect(importIdentity(draft).externalId).toBe(
      importIdentity({ ...draft, description: draft.description + '\n' })
        .externalId
    );
    const generic = importIdentity({
      ...draft,
      applyUrl: 'https://example.com/careers',
    });
    expect(generic.identityKey).toBeNull();
    expect(generic.externalId).not.toBe(
      importIdentity({
        ...draft,
        title: 'Different',
        applyUrl: 'https://example.com/careers',
      }).externalId
    );
  });
  it('includes manual sources independent of posted date, without changing automated recency', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    const recent = {
      postedAt: { gte: new Date('2026-11-30T00:00:00Z'), lte: now },
    };
    const manual = { sources: { some: { provider: 'manual' } } };
    expect(jobSourceWhere('manual', 24, now)).toEqual(manual);
    expect(jobSourceWhere('all', 24, now)).toEqual({ OR: [recent, manual] });
    expect(jobSourceWhere('automated', 24, now)).toEqual({
      AND: [recent, { sources: { some: { provider: { not: 'manual' } } } }],
    });
  });
});
