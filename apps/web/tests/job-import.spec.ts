import { expect, test } from '@playwright/test';
import {
  initialDraft,
  normalizeReviewed,
} from '../../../packages/discovery/src/imports/import-preview';
import type { ReviewedJobImport } from '../../../packages/discovery/src/imports/import-schema';

const url = 'https://example.test/jobs/123';
const description =
  'Job title: Software Engineer\nCompany: Example Labs\nRequired skills: React and TypeScript.';
const timestamp = '2026-12-23T18:00:00Z';

test('manual import reviews changes, preserves drafts across navigation and loads the manual source filter', async ({
  page,
}) => {
  let writes = 0;
  let saved: ReviewedJobImport | null = null;
  let previewCount = 0;
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url());
    if (path.pathname === '/api/jobs/import/preview') {
      const body = request.postDataJSON();
      previewCount++;
      const original =
        body.mode === 'initial'
          ? await initialDraft(body.input, 'test-secret')
          : body.review.original;
      if (body.mode === 'initial') expect(body.input.retrieveUrl).toBe(false);
      const draft =
        body.mode === 'initial' ? original.snapshot.draft : body.review.draft;
      const normalized = normalizeReviewed(draft, original);
      return route.fulfill({
        json: {
          draft,
          original,
          origins: normalized.origins,
          issues: normalized.issues,
          metadata: normalized.job.metadata,
          salaryMinUsd: normalized.job.salaryMinUsd,
          salaryMaxUsd: normalized.job.salaryMaxUsd,
          evaluation: null,
          match: null,
          profileConfigured: false,
          duplicates: [],
          valid: !normalized.issues.some((i) => i.severity === 'error'),
          fingerprint: 'preview-' + previewCount,
        },
      });
    }
    if (path.pathname === '/api/jobs/import/confirm') {
      const body = request.postDataJSON();
      writes++;
      expect(body.resolution).toEqual({ action: 'create' });
      expect(body.fingerprint).toBe('preview-2');
      expect(body.draft.title).toBe('Senior Software Engineer');
      saved = body.draft;
      return route.fulfill({
        json: {
          jobId: 'manual1',
          created: true,
          updated: false,
          evaluationQueued: true,
        },
      });
    }
    if (path.pathname === '/api/jobs') {
      const items =
        saved && path.searchParams.get('source') !== 'automated'
          ? [
              {
                ...saved,
                id: 'manual1',
                canonicalApplyUrl: saved.applyUrl,
                metadata: null,
                postedAt: null,
                salaryMinUsd: null,
                salaryMaxUsd: null,
                providers: ['manual'],
                manualAddedAt: timestamp,
                evaluation: null,
                match: null,
              },
            ]
          : [];
      return route.fulfill({
        json: {
          jobs: items,
          page: 1,
          total: items.length,
          pendingCount: items.length,
          profileConfigured: false,
        },
      });
    }
    if (path.pathname === '/api/searches')
      return route.fulfill({ json: { searches: [] } });
    if (path.pathname === '/api/profile')
      return route.fulfill({ json: { profile: null } });
    return route.fulfill({ json: { records: [] } });
  });
  await page.goto('/discover');
  await page.getByLabel('API token').fill('mock-token');
  await page.getByRole('button', { name: 'Add job', exact: true }).click();
  await page.getByLabel('Job posting URL').fill(url);
  await page.getByLabel('Job description', { exact: true }).fill(description);
  await page.getByRole('button', { name: 'Preview import' }).click();
  await expect(
    page.getByRole('heading', { name: 'Review job import' })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Confirm import' })
  ).toBeEnabled();
  await page
    .getByRole('textbox', { name: /Job title/ })
    .fill('Senior Software Engineer');
  await expect(
    page.getByRole('button', { name: 'Confirm import' })
  ).toBeDisabled();
  await page.getByRole('link', { name: 'Career history', exact: true }).click();
  await page.getByRole('link', { name: 'Discovery', exact: true }).click();
  await expect(page.getByRole('textbox', { name: /Job title/ })).toHaveValue(
    'Senior Software Engineer'
  );
  expect(previewCount).toBe(1);
  expect(writes).toBe(0);
  await page.getByRole('button', { name: 'Review changes' }).click();
  await expect(
    page.getByRole('button', { name: 'Confirm import' })
  ).toBeEnabled();
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(
    page.getByText('Job imported. Evaluation queued.')
  ).toBeVisible();
  await expect(page.getByLabel('Discovery source')).toHaveValue('manual');
  await expect(
    page.getByText('Senior Software Engineer', { exact: true })
  ).toBeVisible();
  expect(writes).toBe(1);
  await page.getByLabel('Discovery source').selectOption('automated');
  await expect(
    page.getByText('Senior Software Engineer', { exact: true })
  ).not.toBeVisible();
  await page.getByLabel('Discovery source').selectOption('manual');
  await expect(
    page.getByText('Senior Software Engineer', { exact: true })
  ).toBeVisible();
});

test('URL-only fallback, cancel, exact duplicate resolution, and stale preview protection', async ({
  page,
}) => {
  let writes = 0;
  let previews = 0;
  let linked = false;
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/jobs/import/preview') {
      const body = request.postDataJSON();
      previews++;
      const original =
        body.mode === 'initial'
          ? await initialDraft(body.input, 'test-secret', async () => {
              throw new Error('Blocked');
            })
          : body.review.original;
      const draft =
        body.mode === 'initial' ? original.snapshot.draft : body.review.draft;
      const normalized = normalizeReviewed(draft, original);
      const valid = !normalized.issues.some((i) => i.severity === 'error');
      return route.fulfill({
        json: {
          draft,
          original,
          origins: normalized.origins,
          issues: normalized.issues,
          metadata: normalized.job.metadata,
          salaryMinUsd: null,
          salaryMaxUsd: null,
          evaluation: null,
          match: null,
          profileConfigured: false,
          valid,
          duplicates: valid
            ? [
                {
                  id: 'existing',
                  title: 'Software Engineer',
                  company: 'Example Labs',
                  description,
                  location: null,
                  workplaceType: 'UNKNOWN',
                  employmentType: 'UNKNOWN',
                  postedAt: null,
                  canonicalApplyUrl: url,
                  metadata: null,
                  salaryMinUsd: null,
                  salaryMaxUsd: null,
                  providers: ['jsearch'],
                  applicationCount: 1,
                  activePreparation: false,
                  exact: true,
                  reason: 'Recognized job URL identity',
                  fingerprint: 'duplicate',
                },
              ]
            : [],
          fingerprint: 'preview-' + previews,
        },
      });
    }
    if (path === '/api/jobs/import/confirm') {
      writes++;
      expect(request.postDataJSON().resolution).toEqual({
        action: 'link',
        jobId: 'existing',
      });
      if (writes === 1)
        return route.fulfill({
          status: 409,
          json: { error: 'Duplicate results changed.' },
        });
      linked = true;
      return route.fulfill({
        json: {
          jobId: 'existing',
          created: false,
          updated: false,
          evaluationQueued: true,
        },
      });
    }
    if (path === '/api/jobs')
      return route.fulfill({
        json: { jobs: [], total: 0, pendingCount: 0, profileConfigured: false },
      });
    return route.fulfill({
      json: { records: [], searches: [], profile: null },
    });
  });
  await page.goto('/discover');
  await page.getByLabel('API token').fill('mock-token');
  await page.getByRole('button', { name: 'Add job', exact: true }).click();
  await page.getByLabel('Job posting URL').fill(url);
  await page.getByRole('button', { name: 'Preview import' }).click();
  await expect(
    page.getByText(
      'Could not safely retrieve the job page. Paste the job description and review the fields manually.',
      { exact: true }
    )
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Confirm import' })
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Cancel import' }).click();
  expect(writes).toBe(0);
  await page.getByRole('button', { name: 'Add job', exact: true }).click();
  await page.getByLabel('Job posting URL').fill(url);
  await page.getByRole('button', { name: 'Preview import' }).click();
  await page
    .getByRole('textbox', { name: /Job title/ })
    .fill('Software Engineer');
  await page.getByRole('textbox', { name: /^Company/ }).fill('Example Labs');
  await page
    .getByRole('textbox', { name: /^Job description/ })
    .fill(description);
  await page.getByRole('button', { name: 'Review changes' }).click();
  const link = page.getByLabel('Link to existing job (keep current details)');
  await expect(link).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Confirm import' })
  ).toBeDisabled();
  await link.check();
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByText(/Duplicate results changed/)).toBeVisible();
  await expect(link).not.toBeChecked();
  await expect(
    page.getByRole('button', { name: 'Confirm import' })
  ).toBeDisabled();
  await link.check();
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(
    page.getByText('Manual source linked to existing job. Evaluation queued.')
  ).toBeVisible();
  expect(linked).toBe(true);
  await page.getByRole('button', { name: 'Add job', exact: true }).click();
  await page.getByLabel('Job posting URL').fill(url);
  await page.getByLabel('API token').fill('replacement-token');
  await expect(page.getByLabel('Job posting URL')).not.toBeVisible();
  expect(writes).toBe(2);
});
