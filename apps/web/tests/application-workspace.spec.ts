import { expect, test } from '@playwright/test';

test('application workspace preserves drafts, prepares with consent, reviews and tracks a versioned package', async ({
  page,
}) => {
  const time = '2026-12-23T18:00:00Z';
  const job = {
    id: 'job1',
    title: 'Senior Software Engineer',
    company: 'Example Labs',
    description: 'Required skills: React, Docker.',
    location: 'Remote',
    workplaceType: 'REMOTE',
    employmentType: 'FULL_TIME',
    canonicalApplyUrl: 'https://example.test/jobs/1',
    metadata: {
      version: '1',
      employment: { value: 'FULL_TIME', evidence: [] },
      workplace: { value: 'REMOTE', evidence: [] },
      salary: {
        min: 150000,
        max: 190000,
        currency: null,
        period: 'YEAR',
        comparable: false,
        currencyInferred: false,
        evidence: [],
      },
      seniority: null,
      experience: [],
      industries: [],
      skills: [],
      warnings: [],
    },
    postedAt: time,
    salaryMinUsd: null,
    salaryMaxUsd: null,
  };
  const evaluation = {
    eligible: true,
    reasons: [],
    unknowns: [
      {
        code: 'SALARY_UNKNOWN',
        message: 'Comparable annual USD base salary is not available.',
      },
    ],
  };
  const match = {
    score: 60,
    evidenceCoverage: 80,
    factors: [
      {
        code: 'TITLE',
        points: 40,
        maximum: 40,
        applicable: true,
        explanation: 'Best target-title alignment: 100%.',
      },
      {
        code: 'SKILL_ALIGNMENT',
        points: 20,
        maximum: 40,
        applicable: true,
        explanation: '1/2 recognized job skill items evidenced.',
      },
      {
        code: 'EXPERIENCE',
        points: 0,
        maximum: 10,
        applicable: false,
        explanation: 'No explicit experience requirement.',
      },
      {
        code: 'INDUSTRY',
        points: 0,
        maximum: 10,
        applicable: false,
        explanation: 'No explicit industry evidence.',
      },
    ],
    skillAlignment: {
      items: [
        {
          skill: 'React',
          alternatives: ['React'],
          preference: 'required',
          profile: 'primary',
          evidence: 'React, Docker',
          weight: 2,
        },
        {
          skill: 'Docker',
          alternatives: ['Docker'],
          preference: 'required',
          profile: 'not_listed',
          evidence: 'React, Docker',
          weight: 2,
        },
      ],
      total: 2,
      matched: 1,
      weightedTotal: 4,
      weightedMatched: 2,
      ambiguousAlternatives: false,
    },
    matchedSkills: ['React'],
    missingSkills: ['Docker'],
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
  let formReads = 0;
  let formInspectCalls = 0;
  let formSaveCalls = 0;
  let inspectionState: 'QUEUED' | 'COMPLETED' | null = null;
  const fieldId = 'a'.repeat(64);
  const authId = 'b'.repeat(64),
    visaId = 'c'.repeat(64),
    demoId = 'd'.repeat(64);
  const authQuestion =
    'Are you currently eligible to work in the United States?';
  const visaQuestion =
    'Do you now, or in the future, require visa sponsorship to continue working in the United States?';
  const questionFields = [
    {
      id: authId,
      label: authQuestion,
      required: true,
      optionsUnknown: false,
      options: [
        { label: 'Yes', value: 'y' },
        { label: 'No', value: 'n' },
      ],
    },
    {
      id: visaId,
      label: visaQuestion,
      required: true,
      optionsUnknown: true,
      options: [],
    },
    {
      id: demoId,
      label: 'Gender identity',
      required: false,
      optionsUnknown: true,
      options: [],
      manualOnly: true,
    },
  ].map((f, i) => ({
    ...f,
    kind: 'SELECT',
    optionsTruncated: false,
    existing: false,
    selected: [],
    maxLength: null,
    locator: {
      frame: job.canonicalApplyUrl,
      ordinal: i + 1,
      name: '',
      elementId: '',
      autocomplete: '',
    },
  }));
  const records: {
    id: string;
    question: string;
    draft: {
      id: string;
      revision: number;
      answerText: string;
      approvedAt: string | null;
      snapshot: { facts: unknown[] };
      model: null;
      proposal: null;
      updatedAt: string;
    } | null;
    current: boolean;
    historyCount: number;
    mode: string;
    maxCharacters: null;
    generationIssue: null;
    authorizationSuggestion: string;
  }[] = [];
  let importCalls = 0;
  let answerAI = 0;
  let formRevision = 0;
  let formOverrides: Record<string, { mode: string; values: string[] }> = {};
  const formDetail = () => ({
    canEdit: true,
    jobUrl: job.canonicalApplyUrl,
    inspection: inspectionState
      ? {
          status: inspectionState,
          runId: 'form-run',
          requestedUrl: job.canonicalApplyUrl,
          revision: formRevision,
          stale: inspectionState !== 'COMPLETED',
          error: null,
          inspectedAt:
            inspectionState === 'COMPLETED' ? new Date().toISOString() : null,
          result:
            inspectionState === 'COMPLETED'
              ? {
                  version: '3',
                  provider: 'GENERIC',
                  finalUrl: job.canonicalApplyUrl,
                  partial: false,
                  warnings: [],
                  controls: [{ label: 'Submit application', kind: 'SUBMIT' }],
                  fields: [
                    {
                      id: fieldId,
                      label: 'Phone number',
                      kind: 'PHONE',
                      required: true,
                      options: [],
                      optionsTruncated: false,
                      existing: false,
                      selected: [],
                      maxLength: null,
                      locator: {
                        frame: job.canonicalApplyUrl,
                        ordinal: 0,
                        name: 'phone',
                        elementId: 'phone',
                        autocomplete: 'tel',
                      },
                    },
                    ...questionFields,
                  ],
                }
              : null,
        }
      : null,
    overrides: formOverrides,
    questionLinks:
      inspectionState === 'COMPLETED'
        ? questionFields.slice(0, 2).map((f) => ({
            fieldId: f.id,
            questionId: records.find((q) => q.question === f.label)?.id ?? null,
            ambiguous: false,
            canUseAI: false,
          }))
        : [],
    mappings:
      inspectionState === 'COMPLETED'
        ? [
            formOverrides[fieldId]
              ? {
                  fieldId,
                  status: 'MAPPED',
                  source: 'MANUAL',
                  values: formOverrides[fieldId].values,
                  message: 'User-saved mapping.',
                }
              : {
                  fieldId,
                  status: 'MISSING',
                  source: null,
                  values: [],
                  message: 'No unambiguous saved profile value.',
                },
            ...questionFields.map((f) => {
              const approved = records.find((q) => q.question === f.label)
                ?.draft?.approvedAt;
              return f.id === demoId
                ? {
                    fieldId: f.id,
                    status: 'MANUAL_ONLY',
                    values: [],
                    source: null,
                    message: 'Manual only',
                  }
                : {
                    fieldId: f.id,
                    status: approved && !f.optionsUnknown ? 'MAPPED' : 'REVIEW',
                    values: approved && !f.optionsUnknown ? ['y'] : [],
                    source: approved ? 'ANSWER' : 'PROFILE',
                    message: f.optionsUnknown
                      ? 'Available choices are unknown'
                      : 'Review answer',
                    answerSuggestion:
                      approved && !f.optionsUnknown
                        ? undefined
                        : {
                            text: f.id === authId ? 'Yes' : 'No',
                            source: approved ? 'ANSWER' : 'PROFILE',
                            ...(approved
                              ? { referenceId: 'draft-' + f.id }
                              : {}),
                          },
                  };
            }),
          ]
        : [],
  });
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
                  score: 60,
                  evidenceCoverage: 80,
                  createdAt: time,
                  updatedAt: time,
                },
              ]
            : [],
        },
      });
    if (path === '/api/jobs/job1/answers') {
      if (method === 'POST') {
        const a = route.request().postDataJSON();
        if (a.action === 'generate') answerAI++;
        expect(a.action).toBe('manual');
        const q = records.find((q) => q.id === a.questionId)!;
        q.draft = {
          id: 'draft-' + q.id,
          revision: 0,
          answerText: '',
          approvedAt: null,
          snapshot: { facts: [] },
          model: null,
          proposal: null,
          updatedAt: time,
        };
        q.current = true;
        q.historyCount = 1;
        return route.fulfill({ json: { draft: q.draft } });
      }
      if (method === 'PATCH') {
        const a = route.request().postDataJSON();
        const q = records.find((q) => q.draft?.id === a.draftId)!;
        if (!q.draft) throw new Error('No answer draft');
        expect(['approve', 'reopen']).toContain(a.action);
        q.draft = {
          ...q.draft,
          revision: q.draft.revision + 1,
          answerText:
            a.action === 'approve' ? a.answerText : q.draft.answerText,
          approvedAt: a.action === 'approve' ? time : null,
        };
        return route.fulfill({ json: { draft: q.draft } });
      }
      return route.fulfill({
        json: { questions: records, ready: true, issue: null },
      });
    }
    if (path === '/api/applications/app1/form') {
      if (method === 'GET') {
        formReads++;
        if (inspectionState === 'QUEUED') {
          inspectionState = 'COMPLETED';
          formRevision++;
        }
      } else {
        const payload = route.request().postDataJSON();
        if (payload.action === 'inspect') {
          expect(payload.acknowledge).toBe(true);
          expect(payload.url).toBe(job.canonicalApplyUrl);
          formInspectCalls++;
          inspectionState = 'QUEUED';
        } else if (payload.action === 'import-questions') {
          expect(payload.runId).toBe('form-run');
          expect(payload.revision).toBe(formRevision);
          expect(payload.fieldIds).toEqual([authId, visaId]);
          importCalls++;
          for (const f of questionFields.filter((f) =>
            payload.fieldIds.includes(f.id)
          ))
            if (!records.some((q) => q.question === f.label))
              records.push({
                id: f.id,
                question: f.label,
                mode: 'MANUAL',
                maxCharacters: null,
                generationIssue: null,
                draft: null,
                current: false,
                historyCount: 0,
                authorizationSuggestion: f.id === authId ? 'Yes' : 'No',
              });
          return route.fulfill({
            json: { ...formDetail(), imported: { created: 2, reused: 0 } },
          });
        } else if (payload.action === 'save') {
          expect(payload.runId).toBe('form-run');
          expect(payload.revision).toBe(formRevision);
          formSaveCalls++;
          formOverrides = payload.overrides;
          formRevision++;
        }
      }
      return route.fulfill({ json: formDetail() });
    }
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
  const salary = '150,000–190,000 / year (currency unverified)';
  await expect(page.locator('.job-salary')).toHaveText(salary);
  await expect(
    page.getByText(
      'Unverified: Comparable annual USD base salary is not available.'
    )
  ).toBeVisible();
  await page.getByText('Job metadata and evidence', { exact: true }).click();
  await expect(
    page.getByText('Reported compensation: ' + salary, { exact: false })
  ).toBeVisible();
  await page.getByText('Match breakdown (60/100)', { exact: true }).click();
  await expect(
    page.getByText('Evidence coverage: 80% of scoring weight assessed.')
  ).toBeVisible();
  await expect(
    page.getByText('Docker · required', { exact: true })
  ).toBeVisible();
  await expect(
    page.getByText('Profile skills not mentioned in the JD')
  ).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Prepare application', exact: true })
    .click();
  await expect(page).toHaveURL(/\/applications\/app1$/);
  await expect(page.getByRole('heading', { name: job.title })).toBeVisible();
  await expect(page.locator('.job-salary')).toHaveText(salary);
  // The same job disclosure preserves its expanded state across both routes.
  await expect(
    page.getByText('Docker · required', { exact: true })
  ).toBeVisible();
  await expect(
    page.getByText('Evidence coverage: 80% of scoring weight assessed.')
  ).toBeVisible();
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
  const form = page.getByRole('region', {
    name: 'Application form inspection',
  });
  await form.getByRole('button', { name: 'Load inspection' }).click();
  await expect(form.getByText('No saved inspection yet.')).toBeVisible();
  await form.getByRole('button', { name: 'Inspect application form' }).click();
  const inspectDialog = page.getByRole('dialog', {
    name: 'Inspect application form?',
  });
  await expect(inspectDialog).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(inspectDialog).not.toBeVisible();
  expect(formInspectCalls).toBe(0);
  await form.getByRole('button', { name: 'Inspect application form' }).click();
  await inspectDialog
    .getByRole('button', { name: 'Inspect form', exact: true })
    .click();
  await expect(form.getByText('Completed', { exact: true })).toBeVisible({
    timeout: 10000,
  });
  await expect(form.getByText('Phone number *')).toBeVisible();
  await form.getByLabel('Mapping for Phone number').selectOption('manual');
  await form.getByLabel('Value for Phone number').fill('312-555-0100');
  const formReadsBefore = formReads;
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Applications' })
    .click();
  await page.getByRole('link', { name: 'Open workspace' }).click();
  await expect(form.getByLabel('Value for Phone number')).toHaveValue(
    '312-555-0100'
  );
  expect(formReads).toBe(formReadsBefore);
  await form.getByRole('button', { name: 'Save mappings' }).click();
  await expect(
    form.getByText('Field mappings saved.', { exact: true })
  ).toBeVisible();
  expect(formSaveCalls).toBe(1);
  expect(formOverrides[fieldId]).toEqual({
    mode: 'manual',
    values: ['312-555-0100'],
  });
  await form.getByRole('button', { name: 'Refresh inspection' }).click();
  await expect(
    form.getByText('User-saved mapping.', { exact: false })
  ).toBeVisible();
  expect(formInspectCalls).toBe(1);
  await expect(
    page.getByText('2 of 3 detected required fields need attention.', {
      exact: false,
    })
  ).toBeVisible();
  await expect(
    form.getByText('Inspection requested. Waiting for the worker.', {
      exact: true,
    })
  ).toHaveCount(0);
  await expect(
    form.getByText('Suggested answer: No', { exact: true })
  ).toBeVisible();
  await expect(
    form.getByRole('button', { name: 'Import question', exact: true })
  ).toHaveCount(2);
  await form.getByRole('button', { name: 'Import all questions (2)' }).click();
  await expect(
    form.getByText(
      '2 question(s) imported; 0 already recorded. No AI request was made.'
    )
  ).toBeVisible();
  await expect(
    form.getByRole('button', { name: 'Import all questions (2)' })
  ).toHaveCount(0);
  expect(importCalls).toBe(1);
  await form
    .locator('article')
    .filter({ hasText: authQuestion })
    .getByRole('button', { name: 'Review answer' })
    .click();
  const auth = page.locator('#application-answer-' + authId);
  await expect(auth.getByText(authQuestion + ' — Not prepared')).toBeVisible();
  await auth.getByRole('button', { name: 'Start manual draft' }).click();
  await auth.getByRole('button', { name: 'Use profile suggestion' }).click();
  await expect(auth.getByLabel('Answer text')).toHaveValue('Yes');
  await auth.getByLabel('I reviewed the evidence', { exact: false }).check();
  await auth.getByRole('button', { name: 'Approve answer' }).click();
  await expect(
    form
      .locator('article')
      .filter({ hasText: authQuestion })
      .getByText('Mapped', { exact: true })
  ).toBeVisible();
  await expect(
    page.getByText('1 of 3 detected required fields need attention.', {
      exact: false,
    })
  ).toBeVisible();
  const visaRow = form.locator('article').filter({ hasText: visaQuestion });
  const mappedCount = form
    .locator('.form-inspection-metrics > div')
    .filter({ hasText: 'Mapped (saved)' })
    .locator('strong');
  const attentionCount = form
    .locator('.form-inspection-metrics > div')
    .filter({ hasText: 'Needs attention' })
    .locator('strong');
  await expect(mappedCount).toHaveText('2');
  await expect(attentionCount).toHaveText('1');
  await visaRow.getByRole('button', { name: 'Review answer' }).click();
  const visa = page.locator('#application-answer-' + visaId);
  await visa.getByRole('button', { name: 'Start manual draft' }).click();
  await visa.getByRole('button', { name: 'Use profile suggestion' }).click();
  await expect(visa.getByLabel('Answer text')).toHaveValue('No');
  await visa.getByLabel('I reviewed the evidence', { exact: false }).check();
  await visa.getByRole('button', { name: 'Approve answer' }).click();
  await expect(visaRow.getByText('Mapped', { exact: true })).toBeVisible();
  await expect(
    visaRow.getByText('Approved answer: No', { exact: true })
  ).toBeVisible();
  await expect(
    visaRow.getByText('Control unverified — verify before filling.', {
      exact: false,
    })
  ).toBeVisible();
  await expect(mappedCount).toHaveText('3');
  await expect(attentionCount).toHaveText('0');
  await expect(
    page.getByText('0 of 3 detected required fields need attention.', {
      exact: false,
    })
  ).toBeVisible();
  await expect(
    page.getByText(
      '1 required field(s) have approved answers; verify their controls before filling.',
      { exact: true }
    )
  ).toBeVisible();
  await visa.getByRole('button', { name: 'Reopen answer' }).click();
  await expect(visaRow.getByText('Review', { exact: true })).toBeVisible();
  await expect(mappedCount).toHaveText('2');
  await expect(attentionCount).toHaveText('1');
  expect(answerAI).toBe(0);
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
      path: '/tmp/applypilot-v121-desktop.png',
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
      path: '/tmp/applypilot-v121-mobile.png',
      fullPage: true,
    });
  }
  await page.getByLabel('Update status').selectOption('SUBMITTED');
  await page.getByRole('button', { name: 'Confirm status change' }).click();
  const transitionDialog = page.getByRole('dialog', {
    name: 'Confirm status change?',
  });
  await expect(transitionDialog).toContainText(
    'ApplyPilot will not submit anything.'
  );
  await transitionDialog
    .getByRole('button', { name: 'Confirm change' })
    .click();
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
