import { expect, test } from '@playwright/test';

test('application workspace preserves drafts, prepares with consent, reviews and tracks a versioned package', async ({
  page,
}) => {
  const time = '2026-12-23T18:00:00Z';
  const job = {
    id: 'job1',
    title: 'Senior Software Engineer',
    company: 'Example Labs',
    description: 'Build products using React.',
    location: 'Remote',
    workplaceType: 'REMOTE',
    employmentType: 'FULL_TIME',
    canonicalApplyUrl: 'https://example.test/jobs/1',
    metadata: null,
    postedAt: time,
    salaryMinUsd: null,
    salaryMaxUsd: null,
  };
  const evaluation = { eligible: true, reasons: [], unknowns: [] };
  const match = {
    score: 85,
    factors: [],
    matchedSkills: ['React'],
    missingSkills: [],
    warnings: [],
  };
  let state = 'DRAFT';
  let templateId: string | null = null;
  let notes = '';
  let priority = 0;
  let activeRunId: string | null = null;
  let approvedVersion: number | null = null;
  let ready = false;
  let loads = 0;
  let paid = 0;
  let created = false;
  const events: Array<{
    id: string;
    actor: string;
    createdAt: string;
    message: string;
  }> = [];
  const packages: Array<{
    id: string;
    version: number;
    approvedAt: string;
    inputHash: string;
  }> = [];
  const snapshot = {
    candidate: { name: 'Example Candidate', headline: 'Software Engineer' },
    resume: { text: 'Example Candidate\nBuilt React products.' },
    answers: [
      {
        questionId: 'q1',
        question: 'Why this role?',
        text: 'I enjoy building React products.',
      },
    ],
    job,
    eligibility: evaluation,
    warnings: [],
  };
  const detail = () => ({
    application: {
      id: 'app1',
      jobPostingId: job.id,
      profileId: 'primary',
      jobPosting: job,
      status: state,
      templateId,
      notes,
      priority,
      activeRunId,
      approvedVersion,
      submittedAt: state === 'SUBMITTED' ? time : null,
      createdAt: time,
      updatedAt: time,
    },
    review: {
      evaluation,
      match,
      templateOptions: [
        { id: 'master1', name: 'Full-stack master', targetRole: 'Engineer' },
      ],
      requirementsCurrent: ready,
      resumeApproved: ready,
      questionStates: [
        { id: 'q1', question: 'Why this role?', approved: ready },
      ],
      warnings: [],
      blockers: ready ? [] : ['Approve the current tailored resume.'],
      inputHash: ready ? 'reviewed-hash' : null,
      snapshot: ready ? snapshot : null,
    },
    tasks: [
      'eligibility',
      'requirements',
      'skill-gaps',
      'resume',
      'answers',
    ].map((key) => ({
      id: key,
      key,
      status: activeRunId
        ? key === 'eligibility'
          ? 'RUNNING'
          : 'PENDING'
        : ready
          ? 'COMPLETED'
          : 'PENDING',
      message: ready ? 'Saved' : null,
    })),
    packages,
    events,
    transitions:
      state === 'APPROVED'
        ? ['SUBMITTED', 'ARCHIVED']
        : state === 'SUBMITTED'
          ? ['INTERVIEWING']
          : ['ARCHIVED'],
  });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (path === '/api/jobs')
      return route.fulfill({
        json: {
          jobs: [{ ...job, evaluation, match, evidenceCoverage: 80 }],
          page: 1,
          total: 1,
          pendingCount: 0,
          profileConfigured: true,
        },
      });
    if (path === '/api/applications' && method === 'POST') {
      expect(route.request().postDataJSON()).toEqual({ jobPostingId: 'job1' });
      const first = !created;
      created = true;
      return route.fulfill({
        json: { application: { id: 'app1' }, created: first },
      });
    }
    if (path === '/api/applications')
      return route.fulfill({
        json: {
          applications: created
            ? [
                {
                  id: 'app1',
                  job,
                  status: state,
                  priority,
                  score: 85,
                  createdAt: time,
                  updatedAt: time,
                },
              ]
            : [],
        },
      });
    if (path === '/api/applications/app1') {
      if (method === 'GET') {
        loads++;
        if (activeRunId) {
          activeRunId = null;
          state = 'READY_FOR_REVIEW';
          ready = true;
        }
      } else {
        const action = route.request().postDataJSON();
        if (action.action === 'update')
          ({ notes, priority, templateId } = action);
        if (action.action === 'prepare') {
          expect(action.acknowledge).toBe(true);
          paid++;
          activeRunId = 'run1';
          state = 'PREPARING';
        }
        if (action.action === 'approve') {
          expect(action).toEqual({
            action: 'approve',
            inputHash: 'reviewed-hash',
            acknowledge: true,
          });
          state = 'APPROVED';
          approvedVersion = 1;
          packages.push({
            id: 'package1',
            version: 1,
            approvedAt: time,
            inputHash: 'reviewed-hash',
          });
          events.push({
            id: 'e1',
            actor: 'CANDIDATE',
            createdAt: time,
            message: 'Application package v1 approved.',
          });
        }
        if (action.action === 'transition') {
          expect(action).toEqual({
            action: 'transition',
            status: 'SUBMITTED',
            acknowledge: true,
          });
          state = 'SUBMITTED';
        }
      }
      return route.fulfill({ json: detail() });
    }
    if (path === '/api/applications/app1/package')
      return route.fulfill({
        json: {
          record: { version: 1, snapshot },
          current: true,
          historical: false,
        },
      });
    return route.fulfill({
      status: 500,
      json: { error: 'Unexpected: ' + path },
    });
  });

  await page.goto('/discover');
  await page.getByLabel('API token').fill('mock-token');
  await page.getByRole('button', { name: 'Refresh jobs' }).click();
  await page
    .getByRole('button', { name: 'Prepare application', exact: true })
    .click();
  await expect(page).toHaveURL(/\/applications\/app1$/);
  await expect(page.getByRole('heading', { name: job.title })).toBeVisible();
  await page.getByLabel('Selected master resume').selectOption('master1');
  await page.getByLabel('Notes').fill('Review role on Friday');
  await page.getByLabel('Priority').selectOption('1');
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Applications' })
    .click();
  await page.getByRole('button', { name: 'Load applications' }).click();
  await page.getByLabel('Search', { exact: true }).fill('Example');
  await page.getByRole('link', { name: 'Open workspace' }).click();
  await expect(page.getByLabel('Notes')).toHaveValue('Review role on Friday');
  await expect(page.getByLabel('Selected master resume')).toHaveValue(
    'master1'
  );
  expect(loads).toBe(1);
  await page.getByRole('button', { name: 'Save application details' }).click();
  const prepare = page.getByRole('button', {
    name: 'Prepare application materials',
    exact: true,
  });
  await expect(prepare).toBeDisabled();
  await page
    .getByLabel('Generate missing evidence-grounded drafts using AI')
    .check();
  await expect(prepare).toBeEnabled();
  await prepare.click();
  await expect(
    page.getByText('Worker processing', { exact: true })
  ).toBeVisible();
  await expect(page.getByText('Ready for review', { exact: true })).toBeVisible(
    { timeout: 10000 }
  );
  expect(paid).toBe(1);
  const approve = page.getByRole('button', {
    name: 'Approve application package',
  });
  await expect(approve).toBeDisabled();
  await expect(
    page.getByText('Example Candidate Built React products.', { exact: true })
  ).toBeVisible();
  await page
    .getByLabel(
      'I reviewed the current resume, answers, job details and warnings and approve this exact package.'
    )
    .check();
  await approve.click();
  await expect(
    page.getByText('Approved package v1', { exact: true })
  ).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export approved package' }).click();
  expect((await download).suggestedFilename()).toBe('application-app1-v1.json');
  if (process.env.APPLICATION_SCREENSHOT) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: '/tmp/applypilot-v12-desktop.png',
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(390);
  if (process.env.APPLICATION_SCREENSHOT) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: '/tmp/applypilot-v12-mobile.png',
      fullPage: true,
    });
  }
  await page.getByLabel('Update status').selectOption('SUBMITTED');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Confirm status change' }).click();
  await expect(page.getByText('Submitted', { exact: true })).toBeVisible();
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Applications' })
    .click();
  await expect(page.getByLabel('Search', { exact: true })).toHaveValue(
    'Example'
  );
  await page.getByRole('button', { name: 'Refresh applications' }).click();
  await expect(
    page.getByRole('listitem').getByText('Submitted', { exact: true })
  ).toBeVisible();
  await page.getByLabel('API token').fill('different');
  await expect(page.getByRole('link', { name: 'Open workspace' })).toHaveCount(
    0
  );
});
