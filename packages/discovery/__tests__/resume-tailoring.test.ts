import { describe, expect, it } from 'vitest';
import {
  buildResumeSnapshot,
  tailoringInputHash,
  tailoringPromptInput,
  validateTailoringPlan,
  renderTailoredResume,
  TailoringInputs,
  TailoringPlanSchema,
} from '../src/resume-tailoring';

const fixture: TailoringInputs = {
  candidate: {
    name: 'Candidate Name',
    headline: 'Developer',
    location: 'Candidate City',
    skills: { primary: ['React', 'TypeScript'], secondary: ['SQL', 'react'] },
  },
  template: {
    id: 'master',
    name: 'Product frontend',
    targetRole: 'Frontend Engineer',
    summary: 'Builds user-facing applications.',
    content: 'Master-only contact secret',
  },
  job: {
    id: 'job',
    title: 'Senior Frontend Engineer',
    company: 'Example',
    descriptionHash: 'jdHash',
    workplaceType: 'REMOTE',
    employmentType: 'FULL_TIME',
    requirementVersion: '1',
    requirementModel: 'model',
  },
  requirements: [
    {
      id: 'r1',
      category: 'required_skill',
      requirement: 'React',
      evidence: 'Experience with React',
    },
    {
      id: 'r2',
      category: 'required_skill',
      requirement: 'Kubernetes',
      evidence: 'Kubernetes required',
    },
  ],
  experience: [
    {
      id: 'older',
      title: 'Developer',
      employer: 'Older Co',
      startDate: '2018-02',
      endDate: '2021-05',
      responsibilities: 'Maintained web services.',
    },
    {
      id: 'current',
      title: 'Software Engineer II',
      employer: 'Current Co',
      startDate: '2021-06',
      endDate: null,
      responsibilities: 'Built React forms.\nSupported accessibility.',
    },
  ],
  accomplishments: [
    {
      id: 'a',
      workExperienceId: 'current',
      title: 'Refactor',
      context: 'Team project',
      contribution: 'Reduced duplication in 155 files.',
      outcome: 'Removed 6000 lines.',
      technologies: ['React', 'C#'],
    },
  ],
  projects: [
    {
      id: 'p',
      name: 'Side project',
      description: 'A web tool',
      contribution: 'Implemented an API.',
      technologies: ['Node.js'],
      url: 'https://example.com',
    },
  ],
  education: [
    {
      id: 'e',
      institution: 'University',
      degree: 'Computer Science',
      fieldOfStudy: '',
      startDate: '2025-01',
      endDate: null,
    },
  ],
  certifications: [
    {
      id: 'c',
      name: 'Credential',
      issuer: 'Issuer',
      issuedDate: '2024-01',
      expirationDate: null,
    },
  ],
};
const snap = () => buildResumeSnapshot(fixture);
const propose = (
  factId: string,
  rewrite: string | null = null,
  requirementIds: string[] = []
) => ({ factId, rewrite, requirementIds });
const plan = (selections: ReturnType<typeof propose>[]) =>
  validateTailoringPlan(snap(), { selections });
describe('evidence-grounded resume tailoring', () => {
  it('produces stable evidence and a hash independent of database row order', () => {
    const a = snap();
    const b = buildResumeSnapshot({
      ...fixture,
      experience: [...fixture.experience].reverse(),
    });
    expect(a).toEqual(b);
    expect(tailoringInputHash(a, 'model')).toBe(tailoringInputHash(b, 'model'));
    expect(
      a.facts.filter(
        (f) => f.kind === 'skill' && f.text.toLowerCase() === 'react'
      )
    ).toHaveLength(1);
  });
  it('invalidates on master, career, job, model, or target evidence changes', () => {
    const a = snap();
    const hash = tailoringInputHash(a, 'model');
    expect(tailoringInputHash(a, 'other-model')).not.toBe(hash);
    expect(
      tailoringInputHash(
        { ...a, template: { ...a.template, content: 'changed' } },
        'model'
      )
    ).not.toBe(hash);
    expect(
      tailoringInputHash(
        { ...a, job: { ...a.job, descriptionHash: 'changed' } },
        'model'
      )
    ).not.toBe(hash);
    expect(
      tailoringInputHash(
        {
          ...a,
          facts: a.facts.map((f) => ({ ...f, text: f.text + ' changed' })),
        },
        'model'
      )
    ).not.toBe(hash);
    expect(
      tailoringInputHash(
        { ...a, requirements: a.requirements.slice(1) },
        'model'
      )
    ).not.toBe(hash);
  });
  it('keeps identifying header and master body out of the model payload', () => {
    const prompt = tailoringPromptInput(snap());
    expect(prompt).not.toContain('Candidate Name');
    expect(prompt).not.toContain('Candidate City');
    expect(prompt).not.toContain('Master-only contact secret');
    expect(prompt).toContain('Experience with React');
    expect(prompt).toContain('Reduced duplication in 155 files.');
  });
  it('rejects unknown IDs, duplicate facts, and unknown requirement links', () => {
    expect(() => plan([propose('invented')])).toThrow(/unknown candidate fact/);
    expect(() =>
      plan([propose('skill:primary:0', null, ['invented'])])
    ).toThrow(/unknown job requirement/);
    expect(() =>
      plan([propose('skill:primary:0'), propose('skill:primary:0')])
    ).toThrow(/duplicate/);
  });
  it.each([
    'work:current',
    'education:e',
    'certification:c',
    'skill:primary:0',
  ])('protects locked field %s', (id) => {
    expect(() => plan([propose(id, 'Fabricated')])).toThrow(
      /Protected resume field/
    );
  });
  it('drops proposals with invented numeric values or line breaks', () => {
    for (const rewrite of [
      'Reduced duplication in 999 files.',
      'Reduced duplication.\nNew line.',
    ]) {
      const result = plan([propose('accomplishment:a', rewrite)]);
      expect(result.selections[0].rewrite).toBeNull();
      expect(result.warnings).toHaveLength(1);
    }
  });
  it('renders original facts until the user explicitly accepts a proposal', () => {
    const result = plan([
      propose('work:current:responsibility:0', 'Developed React forms.', [
        'r1',
      ]),
    ]);
    const draft = renderTailoredResume(snap(), result);
    expect(draft).toContain('Built React forms.');
    expect(draft).not.toContain('Developed React forms.');
    expect(draft).not.toContain('Kubernetes');
    const approved = renderTailoredResume(
      snap(),
      result,
      ['work:current:responsibility:0'],
      'me@example.com'
    );
    expect(approved).toContain('Developed React forms.');
    expect(approved).toContain('me@example.com');
    expect(approved).not.toContain('Built React forms.');
    expect(() =>
      renderTailoredResume(snap(), result, ['work:current'])
    ).toThrow(/not available/);
  });
  it('retains actual titles, chronological roles, education and credentials even with empty model selections', () => {
    const result = plan([]);
    expect(TailoringPlanSchema.safeParse(result).success).toBe(true);
    const text = renderTailoredResume(snap(), result);
    expect(text).toContain(
      'Software Engineer II | Current Co | 2021-06 – Present'
    );
    expect(text.indexOf('Current Co')).toBeLessThan(text.indexOf('Older Co'));
    expect(text).toContain('Maintained web services.');
    expect(text).toContain('Reduced duplication in 155 files.');
    expect(text).toContain('Removed 6000 lines.');
    expect(text).toContain('University');
    expect(text).toContain('Credential');
    expect(text).not.toContain('Senior Frontend Engineer');
  });
  it('keeps project name and URL fixed when contribution wording is approved', () => {
    const result = plan([propose('project:p', 'Built an API.')]);
    const text = renderTailoredResume(snap(), result, ['project:p']);
    expect(text).toContain('Side project');
    expect(text).toContain('Built an API.');
    expect(text).toContain('https://example.com');
  });
});
