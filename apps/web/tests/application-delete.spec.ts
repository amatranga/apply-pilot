import { expect, test } from '@playwright/test';

const time = '2026-12-23T18:00:00Z';
const job1 = {
  id: 'job1',
  title: 'Full Stack Engineer',
  company: 'Example Labs',
  location: 'Chicago',
  workplaceType: 'REMOTE',
  employmentType: 'FULL_TIME',
  description: 'Experience with React required.',
  postedAt: time,
  salaryMinUsd: null,
  salaryMaxUsd: null,
  metadata: null,
  canonicalApplyUrl: null,
  evaluation: { eligible: true, reasons: [], unknowns: [] },
  match: null,
  evidenceCoverage: null,
};
const job2 = {
  ...job1,
  id: 'job2',
  title: 'Frontend Engineer',
  company: 'Other Labs',
};
const app1 = {
  id: 'app1',
  jobPostingId: job1.id,
  job: job1,
  status: 'ARCHIVED',
  activeRunId: null,
  priority: 0,
  score: 80,
  evidenceCoverage: 90,
  createdAt: time,
  updatedAt: time,
};
const app2 = {
  ...app1,
  id: 'app2',
  jobPostingId: job2.id,
  job: job2,
  status: 'DRAFT',
};

test('confirmation cancels safely and deletes only the selected application, clearing its job preparation cache and unsaved drafts', async ({
  page,
}) => {
  let deleted = false;
  let deleteCalls = 0;
  let listCalls = 0;
  let jobsCalls = 0;
  let releaseDelete!: () => void;
  const deleteGate = new Promise<void>((resolve) => {
    releaseDelete = resolve;
  });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/jobs') {
      jobsCalls++;
      return route.fulfill({
        json: {
          jobs: [job1, job2],
          total: 2,
          page: 1,
          pendingCount: 0,
          profileConfigured: true,
        },
      });
    }
    if (path === '/api/applications') {
      listCalls++;
      return route.fulfill({
        json: { applications: deleted ? [app2] : [app1, app2] },
      });
    }
    if (path === '/api/applications/app1' && request.method() === 'DELETE') {
      expect(request.headers().authorization).toBe('Bearer mock-token');
      deleteCalls++;
      await deleteGate;
      deleted = true;
      return route.fulfill({
        json: { deleted: true, applicationId: 'app1', jobPostingId: 'job1' },
      });
    }
    if (path === '/api/jobs/job1/requirements')
      return route.fulfill({
        json: deleted
          ? { status: 'missing', record: null }
          : {
              status: 'current',
              record: {
                model: 'test',
                extractedAt: time,
                durationMs: 2,
                requirements: {
                  items: [
                    {
                      category: 'required_skill',
                      requirement: 'Old persisted requirement',
                      evidence: 'React',
                      evidenceVerified: true,
                    },
                  ],
                },
              },
            },
      });
    if (path === '/api/jobs/job1/answers')
      return route.fulfill({
        json: { questions: [], ready: true, issue: null },
      });
    return route.fulfill({
      status: 500,
      json: { error: 'Unexpected: ' + path },
    });
  });

  await page.goto('/discover');
  await page.getByLabel('API token').fill('mock-token');
  await page.getByRole('button', { name: 'Refresh jobs' }).click();
  const card = page.locator('.job-card').filter({ hasText: job1.title });
  await card.getByText('Job requirements', { exact: true }).click();
  await card.getByRole('button', { name: 'Load requirements' }).click();
  await expect(
    card.getByText('Old persisted requirement', { exact: false })
  ).toBeVisible();
  await card.getByText('Application answers', { exact: true }).click();
  await card.getByRole('button', { name: 'Load answers' }).click();
  await card
    .getByLabel('Question', { exact: true })
    .fill('Unsaved question text');

  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Applications' })
    .click();
  await page.getByRole('button', { name: 'Load applications' }).click();
  const remove = page.getByRole('button', {
    name: 'Delete Full Stack Engineer at Example Labs',
  });
  await remove.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByText('Full Stack Engineer', { exact: true })
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).not.toBeVisible();
  expect(deleteCalls).toBe(0);
  await expect(page.getByText('2 tracked applications')).toBeVisible();
  await expect(remove).toBeFocused();
  await remove.click();
  await page.mouse.click(5, 5);
  await expect(dialog).not.toBeVisible();
  await expect(remove).toBeFocused();
  expect(deleteCalls).toBe(0);

  await remove.click();
  const box = (await dialog.boundingBox())!;
  // Padding and a drag starting inside the dialog are not outside clicks.
  await page.mouse.click(box.x + 8, box.y + 8);
  await expect(dialog).toBeVisible();
  await page.mouse.move(box.x + 8, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  try {
    await dialog.getByRole('button', { name: 'Delete permanently' }).click();
    await expect.poll(() => deleteCalls).toBe(1);
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await expect(
      dialog.getByRole('button', { name: 'Deleting…' })
    ).toBeDisabled();
    await page.mouse.click(5, 5);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
  } finally {
    releaseDelete();
  }
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText('1 tracked applications')).toBeVisible();
  await expect(page.getByRole('link', { name: job1.title })).not.toBeVisible();
  await expect(page.getByRole('link', { name: job2.title })).toBeVisible();
  expect(deleteCalls).toBe(1);
  expect(listCalls).toBe(1);

  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Discovery' })
    .click();
  await expect(card).toBeVisible();
  await expect(
    page.locator('.job-card').filter({ hasText: job2.title })
  ).toBeVisible();
  expect(jobsCalls).toBe(1);
  await expect(
    card.getByText('Old persisted requirement', { exact: false })
  ).toHaveCount(0);
  await card.getByText('Application answers', { exact: true }).click();
  await card.getByRole('button', { name: 'Load answers' }).click();
  await expect(card.getByLabel('Question', { exact: true })).toHaveValue('');
  await card.getByText('Job requirements', { exact: true }).click();
  await card.getByRole('button', { name: 'Load requirements' }).click();
  await expect(card.getByText('No extraction yet.')).toBeVisible();
});

test('a server conflict keeps the application and shows the error; Escape cancels', async ({
  page,
}) => {
  let deletes = 0;
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/applications')
      return route.fulfill({
        json: {
          applications: [{ ...app1, status: 'PREPARING', activeRunId: 'run' }],
        },
      });
    if (
      path === '/api/applications/app1' &&
      route.request().method() === 'DELETE'
    ) {
      deletes++;
      return route.fulfill({
        status: 409,
        json: {
          error: 'Preparation is queued or running. Wait for it to finish.',
        },
      });
    }
    return route.fulfill({
      status: 500,
      json: { error: 'Unexpected request' },
    });
  });
  await page.goto('/applications');
  await page.getByLabel('API token').fill('mock-token');
  await page.getByRole('button', { name: 'Load applications' }).click();
  await page
    .getByRole('button', { name: 'Delete Full Stack Engineer at Example Labs' })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(dialog.getByRole('alert')).toContainText(
    'Preparation is queued or running'
  );
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('link', { name: job1.title })).toBeVisible();
  expect(deletes).toBe(1);
});
