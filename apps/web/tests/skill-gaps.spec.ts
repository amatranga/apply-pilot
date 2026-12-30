import { expect, test } from '@playwright/test';

test('skill comparison is explicit, per resume, navigation persistent and invalidated by refresh', async ({
  page,
}) => {
  let requests = 0;
  const profile = {
    name: 'Example Candidate',
    headline: 'Software Engineer',
    location: 'Chicago',
    yearsOfExperience: 8,
    skills: { primary: ['React'], secondary: ['GraphQL'] },
    preferences: {
      targetTitles: ['Senior Full Stack Engineer'],
      workplaceTypes: ['REMOTE'],
      employmentTypes: ['FULL_TIME'],
      minimumBaseSalary: null,
      preferredIndustries: [],
      excludedCompanies: [],
    },
  };
  let master = {
    id: 'full',
    name: 'Full stack master',
    targetRole: 'Full Stack Engineer',
    summary: 'Software engineer',
    content: 'React and Docker',
  };
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/profile')
      return route.fulfill({
        json: {
          profile:
            route.request().method() === 'PUT'
              ? route.request().postDataJSON()
              : profile,
          evaluationQueued: true,
        },
      });
    if (path === '/api/searches')
      return route.fulfill({
        json: {
          searches: [
            {
              id: 's1',
              name: 'Senior Software Engineer – 24h',
              enabled: true,
              intervalMinutes: 1440,
              nextRunAt: null,
            },
          ],
        },
      });
    if (path === '/api/career/resumes') {
      if (route.request().method() === 'PUT')
        master = { ...master, ...route.request().postDataJSON() };
      return route.fulfill({ json: { records: [master] } });
    }
    if (path === '/api/jobs')
      return route.fulfill({
        json: {
          jobs: [
            {
              id: 'job1',
              title: 'Senior Full Stack Engineer',
              company: 'Example Labs',
              location: 'Remote',
              workplaceType: 'REMOTE',
              employmentType: 'FULL_TIME',
              postedAt: '2026-12-22T12:00:00Z',
              description:
                'Build scalable products with React, GraphQL and Docker.',
              canonicalApplyUrl: 'https://example.test/jobs/1',
              evaluation: {
                eligible: true,
                reasons: [],
                unknowns: [
                  { code: 'SALARY_UNKNOWN', message: 'Salary not disclosed.' },
                ],
              },
              match: {
                score: 86,
                factors: [
                  {
                    code: 'TITLE',
                    points: 36,
                    maximum: 40,
                    applicable: true,
                    explanation: 'Strong title alignment.',
                  },
                ],
                matchedSkills: ['React'],
                missingSkills: ['TypeScript'],
                warnings: [],
              },
              evidenceCoverage: 80,
            },
          ],
          page: 1,
          total: 1,
          pendingCount: 0,
          profileConfigured: true,
        },
      });
    if (path === '/api/jobs/job1/skill-gaps') {
      requests++;
      return route.fulfill({
        json: {
          descriptionAvailable: true,
          profileConfigured: true,
          resumes: [
            {
              id: 'front',
              name: 'Frontend master',
              targetRole: 'Frontend Engineer',
            },
            {
              id: 'full',
              name: 'Full stack master',
              targetRole: 'Full Stack Engineer',
            },
          ],
          skills: [
            {
              skill: 'Docker',
              profile: 'not_listed',
              resumeIds: ['full'],
              evidence:
                'Build scalable products with React, GraphQL and Docker.',
            },
            {
              skill: 'GraphQL',
              profile: 'secondary',
              resumeIds: [],
              evidence:
                'Build scalable products with React, GraphQL and Docker.',
            },
            {
              skill: 'React',
              profile: 'primary',
              resumeIds: ['front', 'full'],
              evidence:
                'Build scalable products with React, GraphQL and Docker.',
            },
          ],
        },
      });
    }
    return route.fulfill({
      status: 500,
      json: { error: 'Unexpected request: ' + path },
    });
  });
  await page.goto('/discover');
  await page.getByLabel('API token').fill('mock-token');
  await page.getByRole('button', { name: 'Refresh jobs' }).click();
  await expect(
    page.getByRole('heading', { name: 'Senior Full Stack Engineer' })
  ).toBeVisible();
  await page
    .locator('summary')
    .filter({ hasText: /^Skill gaps$/ })
    .click();
  expect(requests).toBe(0);
  await page.getByRole('button', { name: 'Analyze skill gaps' }).click();
  const table = page.getByRole('table', {
    name: 'Job description skill comparison',
  });
  await expect(table.getByRole('rowheader', { name: 'Docker' })).toBeVisible();
  await expect(table.getByRole('rowheader', { name: 'React' })).toHaveCount(0);
  const select = page.getByLabel('Compare master resume');
  await select.selectOption('full');
  await expect(
    table
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: 'Docker' }) })
      .getByText('Mentioned', { exact: true })
  ).toBeVisible();
  await page.getByLabel('Show potential gaps only').uncheck();
  await expect(table.getByRole('rowheader', { name: 'React' })).toBeVisible();
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Career history' })
    .click();
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Discovery' })
    .click();
  await expect(table).toBeVisible();
  await expect(select).toHaveValue('full');
  await expect(page.getByLabel('Show potential gaps only')).not.toBeChecked();
  expect(requests).toBe(1);
  await page.getByRole('button', { name: 'Refresh jobs' }).click();
  await expect(
    page.getByText(/Skill gap results may be outdated/)
  ).toBeVisible();
  await page.getByRole('button', { name: 'Refresh skill gaps' }).click();
  await expect(page.getByText(/Skill gap results may be outdated/)).toHaveCount(
    0
  );
  expect(requests).toBe(2);
  await page.getByRole('button', { name: 'Load saved searches' }).click();
  await expect(page.getByText('Senior Software Engineer – 24h')).toBeVisible();
  await page.getByRole('link', { name: 'Profile', exact: true }).click();
  await page.getByRole('button', { name: 'Load profile' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(
    profile.name
  );
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(
    page.getByRole('button', { name: 'Edit profile' })
  ).toBeVisible();
  await page.getByRole('link', { name: 'Discovery', exact: true }).click();
  await expect(
    page.getByText(/Skill gap results may be outdated/)
  ).toBeVisible();
  await page.getByRole('button', { name: 'Refresh skill gaps' }).click();
  await expect(page.getByText(/Skill gap results may be outdated/)).toHaveCount(
    0
  );
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Resumes' })
    .click();
  await page.getByRole('button', { name: 'Load records' }).click();
  await expect(
    page.getByText('Full stack master', { exact: true })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page
    .getByLabel('Master resume text (Markdown or plain text)')
    .fill('React, Docker and GraphQL');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Edit', exact: true })
  ).toBeEnabled();
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Discovery' })
    .click();
  await expect(
    page.getByText(/Skill gap results may be outdated/)
  ).toBeVisible();
  await page.getByRole('button', { name: 'Refresh skill gaps' }).click();
  await expect(page.getByText(/Skill gap results may be outdated/)).toHaveCount(
    0
  );
  if (process.env.SKILL_GAP_SCREENSHOT) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: '/tmp/applypilot-desktop.png',
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  if (process.env.SKILL_GAP_SCREENSHOT) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: '/tmp/applypilot-mobile.png',
      fullPage: true,
    });
  }
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(390);
  await page.getByLabel('API token').fill('different');
  await expect(table).toHaveCount(0);
});
