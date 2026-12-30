import { expect, test, type Page, type Route } from '@playwright/test';

const profile = {
  name: 'Test Candidate',
  headline: 'Engineer',
  location: 'Chicago',
  yearsOfExperience: 8,
  skills: { primary: ['React'], secondary: ['SQL'] },
  preferences: {
    targetTitles: ['Engineer'],
    workplaceTypes: ['REMOTE'],
    employmentTypes: ['FULL_TIME'],
    minimumBaseSalary: null,
    preferredIndustries: [],
    excludedCompanies: [],
  },
};
const experience = {
  id: 'exp',
  title: 'Engineer',
  employer: 'Test Employer',
  startDate: '2018-01',
  endDate: null,
  responsibilities: 'Built React applications',
};
const master = {
  id: 'template',
  name: 'Frontend master',
  targetRole: 'Engineer',
  summary: 'Frontend engineer',
  content: 'Master resume content',
};
const draft = {
  id: 'draft',
  templateId: 'template',
  templateName: master.name,
  createdAt: '2026-12-20T00:00:00Z',
  updatedAt: '2026-12-20T00:00:00Z',
  approvedAt: null,
  model: 'mock-model',
  acceptedRewriteIds: [],
  contactLine: '',
  resumeText: 'Original summary',
  snapshot: {
    candidate: { name: 'Test Candidate', location: 'Chicago' },
    template: { content: master.content },
    job: { company: 'Example company', title: 'Job page 2' },
    requirements: [
      {
        id: 'req',
        category: 'required_skill',
        requirement: 'React',
        evidence: 'Requires React',
      },
    ],
    roleIds: [],
    facts: [
      {
        id: 'fact',
        kind: 'summary',
        label: 'Original summary',
        text: 'Original summary',
        source: 'ResumeTemplate.summary',
        evidence: [{ field: 'Summary', value: 'Original summary' }],
      },
    ],
  },
  plan: {
    selections: [
      { factId: 'fact', requirementIds: ['req'], rewrite: 'Updated summary' },
    ],
    warnings: [],
  },
};
const requirement = {
  status: 'current',
  cached: true,
  record: {
    model: 'mock-model',
    durationMs: 10,
    extractedAt: '2026-12-20T00:00:00Z',
    usage: null,
    requirements: {
      items: [
        {
          category: 'required_skill',
          requirement: 'React',
          evidence: 'Requires React',
          evidenceVerified: true,
        },
      ],
    },
  },
};

async function mockApi(
  page: Page,
  options: { slow?: (route: Route) => Promise<void> } = {}
) {
  const calls: string[] = [];
  let savedProfile = structuredClone(profile);
  let savedExperience = [structuredClone(experience)];
  const masters = [structuredClone(master)];
  let searchRows = [
    {
      id: 's1',
      name: 'Senior Engineer 24h',
      enabled: true,
      intervalMinutes: 1440,
      nextRunAt: null,
      query: { keywords: 'Senior Engineer', postedWithinHours: 24 },
    },
  ];
  let workspace = {
    templates: [{ ...master, available: true }],
    selectedTemplateId: 'template',
    drafts: [draft],
    draft,
    ready: true,
    current: true,
    issue: null,
  };
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const method = req.method();
    const url = new URL(req.url());
    calls.push(`${method} ${path}${url.search}`);
    const done = (json: unknown, status = 200) =>
      route.fulfill({ status, json });
    if (options.slow && path === '/api/profile' && method === 'GET')
      await options.slow(route);
    if (path === '/api/profile') {
      if (method === 'PUT') {
        savedProfile = req.postDataJSON();
        workspace = { ...workspace, current: false };
        return done({ profile: savedProfile, evaluationQueued: true });
      }
      return done({ profile: savedProfile });
    }
    if (path === '/api/searches') {
      if (method === 'POST') {
        const row = {
          ...req.postDataJSON(),
          id: 's2',
          enabled: true,
          nextRunAt: null,
        };
        searchRows.push(row);
        return done(row);
      }
      return done({ searches: searchRows });
    }
    if (path === '/api/searches/s1/runs')
      return done({
        runs: [
          {
            id: 'r1',
            status: 'COMPLETED',
            jobsFound: 10,
            jobsNew: 5,
            error: null,
          },
        ],
      });
    if (path === '/api/searches/s1' && method === 'PATCH') {
      searchRows[0].enabled = req.postDataJSON().enabled;
      return done({ updated: true });
    }
    if (path === '/api/searches/s1' && method === 'DELETE') {
      searchRows = [];
      return done({ deleted: true });
    }
    if (path.endsWith('/run'))
      return done({ runId: 'r2', status: 'QUEUED' }, 202);
    if (path === '/api/jobs') {
      const n = Number(url.searchParams.get('page') || 1);
      return done({
        jobs: [
          {
            id: `job${n}`,
            title: `Job page ${n}`,
            company: 'Example company',
            location: 'Remote',
            postedAt: null,
            canonicalApplyUrl: null,
            employmentType: 'FULL_TIME',
            salaryMinUsd: 100000,
            salaryMaxUsd: 200000,
            evaluation: { eligible: true, reasons: [], unknowns: [] },
            match: {
              score: 90,
              factors: [],
              matchedSkills: ['React'],
              missingSkills: [],
              warnings: [],
            },
            evidenceCoverage: 80,
          },
        ],
        profileConfigured: true,
        page: n,
        total: 101,
        pendingCount: 0,
      });
    }
    if (path.endsWith('/requirements')) return done(requirement);
    if (path.endsWith('/tailoring'))
      return done(method === 'GET' ? workspace : { draft, cached: true });
    if (path === '/api/resume-import')
      return done({
        records: [
          {
            resource: 'experience',
            data: { ...experience, employer: 'Imported employer' },
            evidence: 'Imported evidence',
            evidenceVerified: true,
            duplicates: [],
          },
        ],
        experience: savedExperience,
        usage: { total_tokens: 5 },
      });
    if (path.startsWith('/api/career/')) {
      const resource = path.split('/').at(-1);
      if (method === 'GET')
        return done({
          records:
            resource === 'experience'
              ? savedExperience
              : resource === 'resumes'
                ? masters
                : [],
        });
      if (resource === 'experience') {
        workspace = { ...workspace, current: false };
        if (method === 'POST') {
          const record = { ...req.postDataJSON(), id: 'imported' };
          savedExperience.push(record);
          return done({ record });
        }
        if (method === 'PUT') {
          savedExperience = savedExperience.map((r) =>
            r.id === url.searchParams.get('id')
              ? { ...r, ...req.postDataJSON() }
              : r
          );
          return done({ updated: true });
        }
      }
    }
    return done({ error: `Unexpected mock request ${method} ${path}` }, 500);
  });
  return calls;
}

async function navigate(page: Page, name: string) {
  await page
    .getByRole('navigation')
    .getByRole('link', { name, exact: true })
    .click();
  if (name === 'Profile')
    await expect(
      page.getByRole('heading', { name: 'ApplyPilot — Profile' })
    ).toBeVisible();
  if (name === 'Discovery')
    await expect(
      page.getByRole('heading', { name: 'ApplyPilot — Discovery' })
    ).toBeVisible();
  if (name === 'Career history')
    await expect(
      page.getByRole('heading', { name: 'ApplyPilot — Career history' })
    ).toBeVisible();
  if (name === 'Resumes')
    await expect(
      page.getByRole('heading', { name: 'ApplyPilot — Resume management' })
    ).toBeVisible();
}
async function authenticate(page: Page) {
  await page.goto('/discover');
  await page.getByLabel('API token').pressSequentially('mock-token');
  await expect(page.getByLabel('API token')).toHaveValue('mock-token');
}

test('discovery records, pagination, raw profile draft, history and tailoring survive navigation', async ({
  page,
}) => {
  const calls = await mockApi(page);
  await authenticate(page);
  await page.getByRole('button', { name: 'Load saved searches' }).click();
  await expect(page.getByText('Senior Engineer 24h')).toBeVisible();
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await expect(page.getByText(/COMPLETED/)).toBeVisible();
  await navigate(page, 'Profile');
  await page.getByRole('button', { name: 'Load profile' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Unsaved candidate');
  await page.getByLabel('Phone country / calling code').selectOption('US');
  await page.getByLabel('Country of residence').selectOption('CA');
  await page.getByLabel('Add authorization country').selectOption('US');
  await page
    .getByRole('group', { name: 'Currently authorized to work' })
    .getByRole('radio', { name: 'Yes', exact: true })
    .check();
  await page
    .getByRole('group', { name: 'Requires visa sponsorship now' })
    .getByRole('radio', { name: 'No', exact: true })
    .check();
  await page
    .getByLabel('Primary Skills (one per line)')
    .fill('React\nType Script\n\n');
  await navigate(page, 'Discovery');
  await page.getByLabel('Keywords').fill('Frontend');
  await page.getByLabel('Posted within').selectOption('72');
  await page.getByLabel('Repeat').selectOption('360');
  await page.getByRole('button', { name: 'Refresh jobs' }).click();
  await expect(page.getByText('Job page 1', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('Job page 2', { exact: true })).toBeVisible();
  await page.getByLabel('Show excluded jobs').check();
  await page.getByText('Match breakdown (90/100)').click();
  await page.getByText('Job requirements', { exact: true }).click();
  await page.getByRole('button', { name: 'Extract requirements (AI)' }).click();
  await expect(page.getByText('Requires React', { exact: true })).toBeVisible();
  await page.getByText('Tailor resume', { exact: true }).click();
  await page.getByRole('button', { name: 'Load tailoring workspace' }).click();
  await page
    .getByRole('button', { name: 'Generate tailored resume (AI)' })
    .click();
  await expect(page.getByText('Loaded existing draft.')).toBeVisible();
  await page.getByLabel('Use this wording instead of the original').check();
  await page
    .getByLabel('Contact line (optional, not sent to AI)')
    .fill('candidate@example.test');
  await page.getByLabel(/I reviewed the full preview/).check();
  await page.getByText('Compare master resume', { exact: true }).click();
  const before = calls.length;
  await navigate(page, 'Career history');
  await navigate(page, 'Resumes');
  await navigate(page, 'Discovery');
  await expect(page.getByLabel('Keywords')).toHaveValue('Frontend');
  await expect(page.getByLabel('Posted within')).toHaveValue('72');
  await expect(page.getByLabel('Repeat')).toHaveValue('360');
  await navigate(page, 'Profile');
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(
    'Unsaved candidate'
  );
  await expect(page.getByLabel('Phone country / calling code')).toHaveValue(
    'US'
  );
  await expect(page.getByLabel('Country of residence')).toHaveValue('CA');
  await expect(
    page
      .getByRole('group', { name: 'Currently authorized to work' })
      .getByRole('radio', { name: 'Yes', exact: true })
  ).toBeChecked();
  await expect(
    page
      .getByRole('group', { name: 'Requires visa sponsorship in the future' })
      .getByRole('radio', { name: 'Unspecified', exact: true })
  ).toBeChecked();
  await expect(page.getByLabel('Primary Skills (one per line)')).toHaveValue(
    'React\nType Script\n\n'
  );
  await navigate(page, 'Discovery');
  await expect(page.getByText('Senior Engineer 24h')).toBeVisible();
  await expect(page.getByText(/COMPLETED/)).toBeVisible();
  await expect(
    page.getByText('101 available jobs — page 2 of 2')
  ).toBeVisible();
  await expect(page.getByLabel('Show excluded jobs')).toBeChecked();
  await expect(
    page.getByText('Evidence coverage: 80% of scoring weight assessed.')
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Refresh requirements' })
  ).toBeVisible();
  await expect(
    page.getByLabel('Use this wording instead of the original')
  ).toBeChecked();
  await expect(
    page.getByLabel('Contact line (optional, not sent to AI)')
  ).toHaveValue('candidate@example.test');
  await expect(page.getByLabel(/I reviewed the full preview/)).toBeChecked();
  await expect(page.getByText(master.content, { exact: true })).toBeVisible();
  expect(calls.length).toBe(before);
  await page.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect(page.getByText('Job page 1', { exact: true })).toBeVisible();
  expect(calls.length).toBe(before);
  // Explicit refresh still performs a GET and flags cached tailoring.
  await page.getByRole('button', { name: 'Refresh jobs' }).click();
  await expect(page.getByText('Jobs refreshed', { exact: true })).toBeVisible();
  await expect.poll(() => calls.length).toBe(before + 1);
});

test('career/master editing and import review persist; successful mutations invalidate dependent drafts', async ({
  page,
}) => {
  const calls = await mockApi(page);
  await authenticate(page);
  await page.getByRole('button', { name: 'Refresh jobs' }).click();
  await expect(page.getByText('Job page 1', { exact: true })).toBeVisible();
  await page.getByText('Tailor resume', { exact: true }).click();
  await page.getByRole('button', { name: 'Load tailoring workspace' }).click();
  await expect(
    page.getByRole('button', { name: 'Generate tailored resume (AI)' })
  ).toBeEnabled();
  await navigate(page, 'Career history');
  await page.getByRole('button', { name: 'Load records' }).click();
  await expect(page.getByText('Test Employer', { exact: false })).toBeVisible();
  const work = page
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: /^Work experience$/ }) });
  await work.getByRole('button', { name: 'Delete', exact: true }).click();
  const recordDialog = page.getByRole('dialog', { name: 'Delete record?' });
  await expect(recordDialog).toContainText('Test Employer');
  await expect(recordDialog).toContainText('all its accomplishments');
  await page.mouse.click(5, 5);
  await expect(recordDialog).not.toBeVisible();
  expect(calls.some((c) => c.startsWith('DELETE '))).toBe(false);
  await work.getByRole('button', { name: 'Edit' }).click();
  await work.getByLabel('Employer', { exact: true }).fill('Unsaved employer');
  await page.getByText('Education', { exact: true }).click();
  await navigate(page, 'Resumes');
  await page.getByRole('button', { name: 'Load records' }).click();
  await expect(
    page.getByText('Frontend master', { exact: false })
  ).toBeVisible();
  const masterSection = page
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: /^Master resumes$/ }) });
  await masterSection.getByRole('button', { name: 'Edit' }).click();
  await masterSection
    .getByLabel('Master resume text (Markdown or plain text)')
    .fill('Unsaved master text');
  await page.locator('input[type=file]').setInputFiles({
    name: 'example.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('dummy file'),
  });
  await page.getByRole('button', { name: 'Extract career records' }).click();
  await expect(page.getByText(/Extracted 1 records/)).toBeVisible();
  const importEditor = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Import resume' }) })
    .locator('textarea');
  await importEditor.fill(
    JSON.stringify({ ...experience, employer: 'Edited import' })
  );
  const before = calls.length;
  await navigate(page, 'Career history');
  await expect(work.getByLabel('Employer', { exact: true })).toHaveValue(
    'Unsaved employer'
  );
  await expect(
    page
      .locator('details')
      .filter({ has: page.locator('summary', { hasText: /^Education$/ }) })
  ).not.toHaveAttribute('open', '');
  await navigate(page, 'Resumes');
  await expect(
    masterSection.getByLabel('Master resume text (Markdown or plain text)')
  ).toHaveValue('Unsaved master text');
  await expect(importEditor).toHaveValue(
    JSON.stringify({ ...experience, employer: 'Edited import' })
  );
  await expect(page.getByText('Selected file: example.pdf')).toBeVisible();
  expect(calls.length).toBe(before);
  await page.getByRole('button', { name: 'Approve and create' }).click();
  await expect(
    page.getByRole('button', { name: 'Saved', exact: true })
  ).toBeDisabled();
  // Wait for refresh of career data even though this route isn't the career page.
  await expect
    .poll(() => calls.filter((c) => c === 'GET /api/career/experience').length)
    .toBe(2);
  await navigate(page, 'Career history');
  await expect(page.getByText('Edited import', { exact: false })).toBeVisible();
  await expect(work.getByLabel('Employer', { exact: true })).toHaveValue(
    'Unsaved employer'
  );
  await work.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    work.getByText('Unsaved employer', { exact: false })
  ).toBeVisible();
  await navigate(page, 'Discovery');
  await expect(
    page.getByText(/Tailoring inputs may have changed/)
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Generate tailored resume (AI)' })
  ).toBeDisabled();
  await page
    .getByRole('button', { name: 'Refresh tailoring workspace' })
    .click();
  await expect(
    page.getByRole('heading', { name: /Resume draft \(stale\)/ })
  ).toBeVisible();
});

test('token changes clear data and UI without automatic requests', async ({
  page,
}) => {
  const calls = await mockApi(page);
  await authenticate(page);
  await navigate(page, 'Profile');
  await page.getByRole('button', { name: 'Load profile' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(
    'Test Candidate'
  );
  await navigate(page, 'Discovery');
  await page.getByRole('button', { name: 'Load saved searches' }).click();
  await expect(page.getByText('Senior Engineer 24h')).toBeVisible();
  await navigate(page, 'Career history');
  await page.getByRole('button', { name: 'Load records' }).click();
  await expect(page.getByText(/Test Employer/)).toBeVisible();
  const before = calls.length;
  await page.getByLabel('API token').fill('different-token');
  await expect(
    page.getByRole('button', { name: 'Load records' })
  ).toBeVisible();
  await expect(page.getByText(/Test Employer/)).toHaveCount(0);
  await navigate(page, 'Discovery');
  await expect(page.getByText('Senior Engineer 24h')).toHaveCount(0);
  await navigate(page, 'Profile');
  await expect(
    page.getByRole('button', { name: 'Load profile' })
  ).toBeVisible();
  expect(calls.length).toBe(before);
});

test('an in-flight request survives internal navigation but cannot repopulate a different token session', async ({
  page,
}) => {
  let release: (() => void) | undefined;
  let started = false;
  await mockApi(page, {
    slow: () =>
      new Promise<void>((resolve) => {
        started = true;
        release = resolve;
      }),
  });
  await authenticate(page);
  await navigate(page, 'Profile');
  await page.getByRole('button', { name: 'Load profile' }).click();
  await expect.poll(() => started).toBe(true);
  await navigate(page, 'Career history');
  release?.();
  await navigate(page, 'Profile');
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(
    'Test Candidate'
  );

  await page.getByLabel('Name', { exact: true }).fill('Unsaved name');
  started = false;
  const refresh = page.getByRole('button', { name: 'Refresh profile' });
  await refresh.click();
  const dialog = page.getByRole('dialog', { name: 'Reload profile?' });
  await expect(dialog).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(dialog).not.toBeVisible();
  expect(started).toBe(false);
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(
    'Unsaved name'
  );
  await refresh.click();
  await dialog.getByRole('button', { name: 'Reload profile' }).click();
  await expect.poll(() => started).toBe(true);
  release?.();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(
    'Test Candidate'
  );
  // Refresh from read-only mode so the token can be changed while loading.
  await page
    .getByRole('region', { name: 'Candidate profile' })
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  started = false;
  await refresh.click();
  await expect.poll(() => started).toBe(true);
  await page.getByLabel('API token').fill('replacement');
  release?.();
  await expect(
    page.getByRole('button', { name: 'Load profile' })
  ).toBeVisible();
  await expect(page.getByLabel('Name', { exact: true })).toHaveCount(0);
});

test('profile and saved-search mutations update cached data; manual refresh clears stale flags', async ({
  page,
}) => {
  const calls = await mockApi(page);
  await authenticate(page);
  await page.getByRole('button', { name: 'Load saved searches' }).click();
  await expect(page.getByText('Senior Engineer 24h')).toBeVisible();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Resume', exact: true })
  ).toBeVisible();
  const before = calls.length;
  await navigate(page, 'Career history');
  await navigate(page, 'Discovery');
  await expect(
    page.getByRole('button', { name: 'Resume', exact: true })
  ).toBeVisible();
  expect(calls.length).toBe(before);

  await navigate(page, 'Profile');
  await page.getByRole('button', { name: 'Load profile' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(
    'Test Candidate'
  );
  await navigate(page, 'Discovery');
  await page.getByRole('button', { name: 'Refresh jobs' }).click();
  await expect(page.getByText('Job page 1', { exact: true })).toBeVisible();
  await page.getByText('Tailor resume', { exact: true }).click();
  await page.getByRole('button', { name: 'Load tailoring workspace' }).click();
  await expect(
    page.getByRole('button', { name: 'Generate tailored resume (AI)' })
  ).toBeEnabled();
  await navigate(page, 'Profile');
  await page.getByLabel('Name', { exact: true }).fill('Updated candidate');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(
    page.getByRole('button', { name: 'Edit profile' })
  ).toBeVisible();
  await navigate(page, 'Discovery');
  await expect(page.getByText(/Job results may be outdated/)).toBeVisible();
  await expect(
    page.getByText(/Tailoring inputs may have changed/)
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Approve resume' })
  ).toBeDisabled();
  await navigate(page, 'Profile');
  await page.getByRole('button', { name: 'Edit profile' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(
    'Updated candidate'
  );
  await navigate(page, 'Discovery');
  await page.getByRole('button', { name: 'Refresh jobs' }).click();
  await expect(page.getByText(/Job results may be outdated/)).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Refresh tailoring workspace' })
    .click();
  await expect(
    page.getByRole('heading', { name: /Resume draft \(stale\)/ })
  ).toBeVisible();

  const deleteSearch = page.getByRole('button', {
    name: 'Delete',
    exact: true,
  });
  await deleteSearch.click();
  const dialog = page.getByRole('dialog', { name: 'Delete saved search?' });
  await expect(dialog).toContainText('Senior Engineer 24h');
  await expect(dialog).toContainText('search history will be retained');
  await page.mouse.click(5, 5);
  await expect(dialog).not.toBeVisible();
  await expect(deleteSearch).toBeFocused();
  expect(calls.filter((c) => c === 'DELETE /api/searches/s1')).toHaveLength(0);
  await deleteSearch.click();
  await dialog.getByRole('button', { name: 'Delete search' }).click();
  await expect(page.getByText('Senior Engineer 24h')).toHaveCount(0);
  expect(calls.filter((c) => c === 'DELETE /api/searches/s1')).toHaveLength(1);
});
