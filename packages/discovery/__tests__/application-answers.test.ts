import { describe, expect, it } from 'vitest';
import {
  ANSWER_VERSION,
  AnswerReviewSchema,
  planAnswerReview,
  answerInputHash,
  answerText,
  ModelAnswerSchema,
  QuestionInputSchema,
  requiresManualAnswer,
  validateAnswerProposal,
  type AnswerSnapshot,
} from '../src/application-answers';

const snapshot: AnswerSnapshot = {
  question: {
    question: 'Describe a successful project.',
    mode: 'NARRATIVE',
    maxCharacters: 200,
  },
  job: {
    title: 'Engineer',
    company: 'Example',
    descriptionHash: 'hash',
    description: 'We use Kubernetes and handle 10 million users.',
  },
  facts: [
    {
      id: 'work:1',
      label: 'Engineer — Previous employer',
      source: 'WorkExperience.responsibilities',
      text: 'Built React forms.',
    },
    {
      id: 'accomplishment:1',
      label: 'Refactor',
      source: 'Accomplishment',
      text: 'Removed 6,000 lines of duplicate code.',
    },
  ],
};
const proposal = {
  segments: [
    {
      text: 'I removed 6,000 lines of duplicate code.',
      citations: [
        {
          factId: 'accomplishment:1',
          quote: 'Removed 6,000 lines of duplicate code.',
        },
      ],
    },
  ],
  gaps: [],
};

describe('application answer evidence policy', () => {
  it('accepts a grounded proposal, preserves citations and renders only prose', () => {
    const result = validateAnswerProposal(snapshot, proposal);
    expect(result.warnings).toEqual([]);
    expect(result.segments).toEqual(proposal.segments);
    expect(answerText(result)).toBe(proposal.segments[0].text);
  });
  it('normalizes case, Unicode and whitespace in quotes', () => {
    const raw = structuredClone(proposal);
    raw.segments[0].citations[0].quote =
      'REMOVED 6,000\nlines of duplicate code.';
    expect(validateAnswerProposal(snapshot, raw).warnings).toEqual([]);
  });
  it('drops the whole proposal when an ID is invented', () => {
    const raw = structuredClone(proposal);
    raw.segments[0].citations[0].factId = 'job:description';
    expect(validateAnswerProposal(snapshot, raw).segments).toEqual([]);
  });
  it('does not let job requirements serve as candidate evidence', () => {
    const raw = {
      segments: [
        {
          text: 'I managed Kubernetes.',
          citations: [{ factId: 'work:1', quote: 'We use Kubernetes' }],
        },
      ],
      gaps: [],
    };
    expect(validateAnswerProposal(snapshot, raw).warnings).not.toHaveLength(0);
    expect(validateAnswerProposal(snapshot, raw).segments).toEqual([]);
  });
  it('drops unsupported numeric claims even with a valid quote', () => {
    const raw = structuredClone(proposal);
    raw.segments[0].text = 'I removed 60,000 lines of duplicate code.';
    expect(validateAnswerProposal(snapshot, raw).warnings).toContain(
      'A numeric claim was not present in the cited evidence.'
    );
  });
  it('does not borrow numbers from another uncited candidate fact', () => {
    const raw = {
      segments: [
        {
          text: 'I built 6,000 React forms.',
          citations: [{ factId: 'work:1', quote: 'Built React forms.' }],
        },
      ],
      gaps: [],
    };
    expect(validateAnswerProposal(snapshot, raw).segments).toEqual([]);
  });
  it('rejects citation-free text and unexpected model fields', () => {
    expect(
      ModelAnswerSchema.safeParse({
        segments: [{ text: 'I did it.', citations: [] }],
        gaps: [],
      }).success
    ).toBe(false);
    expect(
      ModelAnswerSchema.safeParse({ ...proposal, approved: true }).success
    ).toBe(false);
  });
  it('accepts abstention with explicit missing evidence', () => {
    const result = validateAnswerProposal(snapshot, {
      segments: [],
      gaps: ['No project outcome recorded.'],
    });
    expect(answerText(result)).toBe('');
    expect(result.gaps).toEqual(['No project outcome recorded.']);
    expect(result.warnings).toEqual([]);
  });
  it('enforces the character limit instead of silently truncating', () => {
    const result = validateAnswerProposal(
      { ...snapshot, question: { ...snapshot.question, maxCharacters: 10 } },
      proposal
    );
    expect(result.segments).toEqual([]);
    expect(result.warnings).toContain(
      'The proposal exceeded the answer character limit.'
    );
  });
  it('validates question input', () => {
    expect(QuestionInputSchema.safeParse(snapshot.question).success).toBe(true);
    expect(
      QuestionInputSchema.safeParse({ ...snapshot.question, maxCharacters: 0 })
        .success
    ).toBe(false);
    expect(
      QuestionInputSchema.safeParse({ ...snapshot.question, question: '  ' })
        .success
    ).toBe(false);
  });
  it('hashes candidate evidence, question, limit, job context and model', () => {
    const base = answerInputHash(snapshot, 'model');
    expect(answerInputHash(structuredClone(snapshot), 'model')).toBe(base);
    expect(answerInputHash(snapshot, 'new-model')).not.toBe(base);
    expect(answerInputHash({ ...snapshot, facts: [] }, 'model')).not.toBe(base);
    expect(
      answerInputHash(
        { ...snapshot, job: { ...snapshot.job, descriptionHash: 'changed' } },
        'model'
      )
    ).not.toBe(base);
    expect(
      answerInputHash(
        { ...snapshot, question: { ...snapshot.question, maxCharacters: 100 } },
        'model'
      )
    ).not.toBe(base);
  });
  it.each([
    'Are you authorized to work in the US?',
    'Will you require sponsorship?',
    'What are your salary expectations?',
    'Please agree to the declaration.',
    'Enter your social security number.',
    'How many years of experience do you have with React?',
    'What is your gender?',
  ])('requires a manual answer for %s', (question) => {
    expect(requiresManualAnswer(question)).toBe(true);
  });
  it('allows explicitly selected career narratives', () => {
    expect(
      requiresManualAnswer(
        'Describe a project in which you improved performance.'
      )
    ).toBe(false);
  });
});

describe('application answer review policy', () => {
  const draft = {
    revision: 0,
    approvedAt: null,
    answerText: 'Draft',
    inputHash: 'current',
    generatorVersion: ANSWER_VERSION,
  };
  const action = {
    action: 'approve' as const,
    draftId: 'draft',
    revision: 0,
    answerText: 'Reviewed',
    acknowledge: true as const,
  };
  it('requires explicit acknowledgement in the request', () => {
    expect(AnswerReviewSchema.safeParse(action).success).toBe(true);
    expect(
      AnswerReviewSchema.safeParse({ ...action, acknowledge: false }).success
    ).toBe(false);
  });
  it('approves nonempty reviewed text with the current revision and hash', () => {
    expect(planAnswerReview(draft, 'current', 200, action)).toEqual({
      ok: true,
      answerText: 'Reviewed',
      approve: true,
    });
  });
  it('rejects stale input and outdated revision', () => {
    expect(planAnswerReview(draft, 'changed', null, action)).toMatchObject({
      ok: false,
      status: 409,
    });
    expect(
      planAnswerReview(draft, 'current', null, { ...action, revision: 1 })
    ).toMatchObject({ ok: false, status: 409 });
  });
  it('rejects empty approval and character limit violations', () => {
    expect(
      planAnswerReview(draft, 'current', null, { ...action, answerText: '  ' })
    ).toMatchObject({ ok: false, status: 400 });
    expect(planAnswerReview(draft, 'current', 4, action)).toMatchObject({
      ok: false,
      status: 400,
    });
  });
  it('requires reopening approved drafts before edits', () => {
    const approved = { ...draft, approvedAt: new Date() };
    expect(
      planAnswerReview(approved, 'current', null, {
        action: 'save',
        draftId: 'draft',
        revision: 0,
        answerText: 'Edit',
      })
    ).toMatchObject({ ok: false, status: 409 });
    expect(
      planAnswerReview(approved, 'current', null, {
        action: 'reopen',
        draftId: 'draft',
        revision: 0,
      })
    ).toEqual({ ok: true, answerText: 'Draft', approve: false });
  });
});
