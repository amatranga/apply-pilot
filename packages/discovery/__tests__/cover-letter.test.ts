import { describe, it, expect } from 'vitest';
import {
  COVER_LETTER_VERSION,
  CoverLetterActionSchema,
  coverLetterInputHash,
  validateCoverLetter,
  renderCoverLetter,
  planCoverLetterReview,
  canRetryCoverLetter,
  type CoverLetterSnapshot,
} from '../src/cover-letter';
import {
  mapFields,
  validateOverrides,
  isImportableQuestion,
  type FormField,
  type MappingSources,
} from '../src/form-mapping';

const snapshot: CoverLetterSnapshot = {
  job: {
    id: 'job',
    title: 'Engineer',
    company: 'Example',
    description: 'Build React products.',
  },
  resume: {
    id: 'resume',
    inputHash: 'input',
    approvedAt: 'now',
    textHash: 'text',
    body: 'Built React applications.',
  },
  candidateName: 'Example Candidate',
  facts: [
    {
      id: 'fact1',
      label: 'Past work',
      source: 'WorkExperience',
      text: 'Built React applications and reduced loading time by 20%.',
    },
  ],
};
const segment = {
  text: 'I built React applications and reduced loading time by 20%.',
  citations: [{ factId: 'fact1', quote: snapshot.facts[0].text }],
};
describe('cover letter review and generation policy', () => {
  it('renders validated paragraphs with a locally generated greeting and signature', () => {
    const proposal = validateCoverLetter(snapshot, {
      segments: [segment, { ...segment, text: 'I built React applications.' }],
      gaps: [],
    });
    expect(proposal.warnings).toEqual([]);
    expect(
      renderCoverLetter(
        proposal.segments.map((s) => s.text),
        snapshot.candidateName
      )
    ).toBe(
      'Dear Hiring Team,\n\n' +
        segment.text +
        '\n\nI built React applications.\n\nSincerely,\nExample Candidate'
    );
  });
  it.each([
    { ...segment, text: 'Reduced loading time by 80%.' },
    {
      ...segment,
      citations: [{ factId: 'job', quote: 'Build React products.' }],
    },
    { ...segment, citations: [{ factId: 'fact1', quote: 'Invented fact' }] },
  ])('rejects unsupported numeric claims and invalid citations', (invalid) => {
    const proposal = validateCoverLetter(snapshot, {
      segments: [segment, invalid],
      gaps: [],
    });
    expect(proposal.segments).toEqual([segment]);
    expect(proposal.warnings.join(' ')).toContain('Paragraph 2 omitted:');
    const entirelyInvalid = validateCoverLetter(snapshot, {
      segments: [invalid],
      gaps: [],
    });
    expect(entirelyInvalid.segments).toEqual([]);
    expect(entirelyInvalid.warnings.join(' ')).toContain(
      'No paragraphs passed evidence validation'
    );
  });
  it('recognizes legacy empty AI drafts and distinguishes them from manual or active drafts', () => {
    const failed = {
      text: '',
      approvedAt: null,
      model: 'gpt-4.1-mini',
      generationStatus: null,
    };
    expect(canRetryCoverLetter(failed)).toBe(true);
    expect(canRetryCoverLetter({ ...failed, generationStatus: 'FAILED' })).toBe(
      true
    );
    expect(
      canRetryCoverLetter({ ...failed, generationStatus: 'RUNNING' })
    ).toBe(false);
    expect(canRetryCoverLetter({ ...failed, model: null })).toBe(false);
    expect(canRetryCoverLetter({ ...failed, text: 'Saved user edits' })).toBe(
      false
    );
    expect(canRetryCoverLetter({ ...failed, approvedAt: new Date() })).toBe(
      false
    );
  });
  it('never creates a letter from missing evidence alone', () => {
    const proposal = validateCoverLetter(snapshot, {
      segments: [],
      gaps: ['More career evidence needed'],
    });
    expect(
      renderCoverLetter(
        proposal.segments.map((s) => s.text),
        snapshot.candidateName
      )
    ).toBe('');
    expect(proposal.gaps).toEqual(['More career evidence needed']);
  });
  it('hashes changes to job, approved resume, model, candidate and evidence', () => {
    const hash = coverLetterInputHash(snapshot, 'model');
    for (const value of [
      { ...snapshot, job: { ...snapshot.job, description: 'Changed' } },
      { ...snapshot, resume: { ...snapshot.resume, textHash: 'changed' } },
      { ...snapshot, candidateName: 'Changed' },
      { ...snapshot, facts: [] },
    ])
      expect(coverLetterInputHash(value, 'model')).not.toBe(hash);
    expect(coverLetterInputHash(snapshot, 'other')).not.toBe(hash);
  });
  it('requires explicit generation consent and exact human approval', () => {
    expect(
      CoverLetterActionSchema.safeParse({ action: 'generate' }).success
    ).toBe(false);
    const draft = {
      id: 'letter',
      revision: 2,
      inputHash: 'hash',
      generatorVersion: COVER_LETTER_VERSION,
      text: 'Original',
      approvedAt: null,
    };
    const approve = {
      action: 'approve' as const,
      draftId: 'letter',
      revision: 2,
      acknowledge: true as const,
      text: ' Edited text ',
    };
    expect(planCoverLetterReview(draft, 'hash', approve)).toMatchObject({
      ok: true,
      approve: true,
      text: 'Edited text',
    });
    expect(planCoverLetterReview(draft, 'new hash', approve)).toMatchObject({
      ok: false,
      status: 409,
    });
    expect(
      planCoverLetterReview(draft, 'hash', { ...approve, revision: 1 })
    ).toMatchObject({ ok: false, status: 409 });
    expect(
      planCoverLetterReview(draft, 'hash', { ...approve, text: '  ' })
    ).toMatchObject({ ok: false, status: 400 });
    expect(
      planCoverLetterReview(
        { ...draft, approvedAt: new Date() },
        'hash',
        approve
      )
    ).toMatchObject({ ok: false });
    expect(
      planCoverLetterReview(draft, null, {
        action: 'discard',
        draftId: 'letter',
        revision: 2,
        acknowledge: true,
      })
    ).toMatchObject({ ok: true, discard: true });
  });
});

const file: FormField = {
  id: 'a'.repeat(64),
  label: 'Cover Letter *',
  kind: 'FILE',
  required: true,
  options: [],
  optionsTruncated: false,
  existing: false,
  selected: [],
  maxLength: null,
  locator: {
    frame: 'https://example.test',
    ordinal: 0,
    name: '',
    elementId: '',
    autocomplete: '',
  },
};
const sources: MappingSources = {
  profile: {
    name: 'Candidate',
    yearsOfExperience: null,
    minimumBaseSalary: null,
  },
  currentWork: null,
  education: null,
  resume: null,
  answers: [],
};
const approved = {
  ...sources,
  coverLetter: {
    id: 'letter',
    text: 'Dear hiring team.\n\nI built React products.',
    label: 'Approved cover letter',
  },
};
describe('cover letter field mapping', () => {
  it('maps a file reference only for a current approved letter, never a guessed path', () => {
    expect(mapFields([file], sources)[0].status).toBe('MISSING');
    expect(mapFields([file], approved)[0]).toMatchObject({
      status: 'MAPPED',
      source: 'COVER_LETTER',
      referenceId: 'letter',
      values: ['Approved cover letter'],
    });
    expect(mapFields([{ ...file, existing: true }], approved)[0].status).toBe(
      'REVIEW'
    );
    expect(
      mapFields([{ ...file, label: 'Other file' }], approved)[0].status
    ).toBe('REVIEW');
  });
  it('maps exact approved text for recognized text areas and respects constraints', () => {
    const field = {
      ...file,
      kind: 'TEXTAREA' as const,
      label: 'Cover Letter Text',
    };
    expect(isImportableQuestion(field)).toBe(false);
    expect(mapFields([field], approved)[0]).toMatchObject({
      status: 'MAPPED',
      values: [approved.coverLetter.text],
    });
    expect(mapFields([{ ...field, maxLength: 10 }], approved)[0].status).toBe(
      'REVIEW'
    );
    expect(
      validateOverrides([field], {
        [field.id]: { mode: 'manual', values: ['Unapproved text'] },
      })
    ).toContain('approve the cover letter');
    expect(
      mapFields([field], sources, {
        [field.id]: { mode: 'manual', values: ['Unapproved'] },
      })[0].status
    ).toBe('MISSING');
    expect(
      mapFields([{ ...field, required: false }], sources, {
        [field.id]: { mode: 'skip' },
      })[0].status
    ).toBe('SKIPPED');
  });
});
