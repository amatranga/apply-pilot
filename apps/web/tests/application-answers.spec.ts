import { expect, test, type Page } from '@playwright/test';

type Draft = {
  id: string;
  revision: number;
  model: string | null;
  proposal: {
    segments: {
      text: string;
      citations: { factId: string; quote: string }[];
    }[];
    gaps: string[];
    warnings: string[];
  } | null;
  snapshot: {
    facts: { id: string; label: string; source: string; text: string }[];
  };
  answerText: string;
  approvedAt: string | null;
  updatedAt: string;
};
type Question = {
  id: string;
  question: string;
  mode: 'MANUAL' | 'NARRATIVE';
  maxCharacters: number | null;
  current: boolean;
  historyCount: number;
  generationIssue: string | null;
  draft: Draft | null;
};

async function setup(page: Page) {
  const calls: { method: string; path: string; action?: string }[] = [];
  const questions: Question[] = [];
  let aiCalls = 0;
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    const body = req.postData() ? req.postDataJSON() : {};
    calls.push({ method, path, action: body.action });
    const done = (json: unknown, status = 200) =>
      route.fulfill({ status, json });
    if (path === '/api/jobs')
      return done({
        jobs: [
          {
            id: 'job1',
            title: 'Test Engineer',
            company: 'Example',
            location: 'Remote',
            postedAt: null,
            employmentType: 'FULL_TIME',
            salaryMaxUsd: null,
            canonicalApplyUrl: null,
          },
        ],
        page: 1,
        total: 1,
        pendingCount: 0,
        profileConfigured: true,
      });
    if (path === '/api/jobs/job1/answers') {
      if (method === 'GET')
        return done({ ready: true, issue: null, questions });
      if (method === 'POST' && body.action === 'create') {
        questions.push({
          ...body.input,
          id: `q${questions.length + 1}`,
          current: false,
          draft: null,
          historyCount: 0,
          generationIssue: null,
        });
        return done({ question: questions.at(-1) }, 201);
      }
      if (method === 'POST') {
        const q = questions.find((q) => q.id === body.questionId)!;
        if (q.current) return done({ draft: q.draft, cached: true });
        const generated = body.action === 'generate';
        if (generated) aiCalls++;
        q.current = true;
        q.historyCount++;
        q.draft = {
          id: `draft:${q.id}:${q.historyCount}`,
          revision: 0,
          model: generated ? 'mock-model' : null,
          proposal: generated
            ? {
                segments: [
                  {
                    text: 'I built React forms.',
                    citations: [
                      { factId: 'fact', quote: 'Built React forms.' },
                    ],
                  },
                ],
                gaps: [],
                warnings: [],
              }
            : null,
          snapshot: {
            facts: generated
              ? [
                  {
                    id: 'fact',
                    label: 'Previous role',
                    text: 'Built React forms.',
                    source: 'WorkExperience.responsibilities',
                  },
                ]
              : [],
          },
          answerText: generated ? 'I built React forms.' : '',
          approvedAt: null,
          updatedAt: new Date().toISOString(),
        };
        return done({ draft: q.draft, cached: false }, 201);
      }
      if (method === 'PATCH') {
        const q = questions.find((q) => q.draft?.id === body.draftId)!;
        if (!q.current || q.draft!.revision !== body.revision)
          return done({ error: 'Answer changed.' }, 409);
        if (body.action !== 'reopen') q.draft!.answerText = body.answerText;
        q.draft!.approvedAt =
          body.action === 'approve' ? new Date().toISOString() : null;
        q.draft!.revision++;
        return done({ draft: q.draft });
      }
      if (method === 'DELETE') {
        questions.splice(
          questions.findIndex(
            (q) => q.id === url.searchParams.get('questionId')
          ),
          1
        );
        return done({ deleted: true });
      }
    }
    return done({ error: `Unexpected ${method} ${path}` }, 500);
  });
  await page.goto('/discover');
  await page.getByLabel('API token').fill('mock-token');
  await page.getByRole('button', { name: 'Refresh jobs' }).click();
  await page.getByText('Application answers', { exact: true }).click();
  await page.getByRole('button', { name: 'Load answers', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Add question' })
  ).toBeVisible();
  return { calls, questions, aiCalls: () => aiCalls };
}

async function navigateAwayAndBack(page: Page) {
  await page.getByRole('link', { name: 'Career history', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'ApplyPilot — Career history' })
  ).toBeVisible();
  await page.getByRole('link', { name: 'Discovery', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'ApplyPilot — Discovery' })
  ).toBeVisible();
}

test('narrative answer evidence, review and unsaved edits survive navigation', async ({
  page,
}) => {
  const { calls, aiCalls, questions } = await setup(page);
  await page
    .getByLabel('Question', { exact: true })
    .fill('Describe your React experience.');
  await page.getByLabel('Answer mode').selectOption('NARRATIVE');
  await page.getByLabel('Character limit (optional)').fill('200');
  const beforeAdd = calls.length;
  await navigateAwayAndBack(page);
  expect(calls.length).toBe(beforeAdd);
  await expect(page.getByLabel('Question', { exact: true })).toHaveValue(
    'Describe your React experience.'
  );
  await expect(page.getByLabel('Answer mode')).toHaveValue('NARRATIVE');
  await expect(page.getByLabel('Character limit (optional)')).toHaveValue(
    '200'
  );
  await page.getByRole('button', { name: 'Add question' }).click();
  await page
    .getByRole('button', { name: 'Generate answer (AI)', exact: true })
    .click();
  await expect(page.getByLabel('Answer text')).toHaveValue(
    'I built React forms.'
  );
  await expect(
    page.getByRole('blockquote').filter({ hasText: 'Built React forms.' })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Approve answer' })
  ).toBeDisabled();
  await page
    .getByLabel('Answer text')
    .fill('I built and maintained React forms.');
  await page.getByLabel(/I reviewed the evidence/).check();
  const beforeReview = calls.length;
  await navigateAwayAndBack(page);
  expect(calls.length).toBe(beforeReview);
  expect(aiCalls()).toBe(1);
  await expect(page.getByLabel('Answer text')).toHaveValue(
    'I built and maintained React forms.'
  );
  await expect(page.getByLabel(/I reviewed the evidence/)).toBeChecked();
  await page.getByRole('button', { name: 'Approve answer' }).click();
  await expect(
    page.getByRole('button', { name: 'Copy approved answer' })
  ).toBeEnabled();
  expect(questions[0].draft?.answerText).toBe(
    'I built and maintained React forms.'
  );
  await page.getByRole('button', { name: 'Reopen answer' }).click();
  await expect(
    page.getByRole('button', { name: 'Approve answer' })
  ).toBeDisabled();
  await expect(page.getByLabel('Answer text')).toHaveValue(
    'I built and maintained React forms.'
  );
  expect(aiCalls()).toBe(1);

  const deleteQuestion = page.getByRole('button', { name: 'Delete question' });
  await deleteQuestion.click();
  const dialog = page.getByRole('dialog', { name: 'Delete question?' });
  await expect(dialog).toContainText('Describe your React experience.');
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  expect(questions).toHaveLength(1);
  expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(0);
  await deleteQuestion.click();
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(dialog).not.toBeVisible();
  await expect(deleteQuestion).toHaveCount(0);
  expect(questions).toHaveLength(0);
  expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
});

test('manual answers never generate, and stale cache and token changes block review', async ({
  page,
}) => {
  const { aiCalls, questions } = await setup(page);
  await page
    .getByLabel('Question', { exact: true })
    .fill('Will you require sponsorship?');
  await expect(page.getByLabel('Answer mode')).toHaveValue('MANUAL');
  await page.getByRole('button', { name: 'Add question' }).click();
  await expect(
    page.getByRole('button', { name: 'Generate answer (AI)' })
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Start manual draft' }).click();
  await page.getByLabel('Answer text').fill('A user-entered answer');
  await page.getByRole('button', { name: 'Save answer draft' }).click();
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
  expect(questions[0].draft?.answerText).toBe('A user-entered answer');
  await page.getByRole('button', { name: 'Refresh jobs' }).click();
  await expect(page.getByText(/Answers may be outdated/)).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Approve answer' })
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Refresh answers' }).click();
  await expect(page.getByLabel('Answer text')).toHaveValue(
    'A user-entered answer'
  );
  await page.getByLabel(/I reviewed the evidence/).check();
  await page.getByRole('button', { name: 'Approve answer' }).click();
  await expect(
    page.getByRole('button', { name: 'Copy approved answer' })
  ).toBeEnabled();
  expect(aiCalls()).toBe(0);
  // An out-of-band database change must not let the cached approval be copied.
  questions[0].current = false;
  await page.getByRole('button', { name: 'Copy approved answer' }).click();
  await expect(
    page.getByText(/Approved answer is no longer current/)
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Copy approved answer' })
  ).toBeDisabled();
  await page.getByLabel('API token').fill('second-token');
  await expect(
    page.getByText('A user-entered answer', { exact: true })
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Copy approved answer' })
  ).toHaveCount(0);
});

test('demographic questions are manual-only and cannot be added in the answer editor', async ({
  page,
}) => {
  const { calls, questions } = await setup(page);
  const before = calls.length;
  await page
    .getByLabel('Question', { exact: true })
    .fill('Do you identify as transgender?');
  await expect(page.getByText(/Manual only — complete directly/)).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Add question' })
  ).toBeDisabled();
  expect(calls.length).toBe(before);
  expect(questions).toHaveLength(0);
});
