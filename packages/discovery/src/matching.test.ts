import { describe, expect, it } from 'vitest';
import { matchJob, type MatchProfile } from './matching';

const profile: MatchProfile = {
  skills: { primary: ['React', 'TypeScript'], secondary: ['MongoDB'] },
  yearsOfExperience: 8,
  preferences: {
    targetTitles: ['Senior Software Engineer'],
    preferredIndustries: ['healthcare'],
  },
};

describe('matchJob', () => {
  it('scores an aligned role with explainable factors', () => {
    const result = matchJob(
      {
        title: 'Senior Software Engineer',
        company: 'Example',
        description:
          'React, TypeScript, MongoDB. 5+ years of experience. Healthcare products.',
      },
      profile,
    );

    expect(result.score).toBe(100);
    expect(result.matchedSkills).toEqual(['React', 'TypeScript', 'MongoDB']);
    expect(result.factors).toHaveLength(5);
  });
  it('does not treat substrings as skill matches', () => {
    const result = matchJob(
      {
        title: 'Engineer',
        company: 'Example',
        description: 'Reactive UI and JavaScript.',
      },
      profile,
    );
    expect(result.matchedSkills).toEqual([]);
  });
  it('does not invent evidence for missing descriptions', () => {
    const result = matchJob(
      {
        title: 'Senior Software Engineer',
        company: 'Example',
        description: null,
      },
      profile,
    );
    expect(result.warnings).toContain(
      'Job description unavailable; skill evidence is limited to the title.',
    );
    expect(
      result.factors.find((factor) => factor.code === 'EXPERIENCE')?.points,
    ).toBe(0);
  });
  it('handles empty preferences without dividing by zero', () => {
    const result = matchJob(
      { title: 'Engineer', company: 'Example', description: '' },
      {
        skills: { primary: [], secondary: [] },
        yearsOfExperience: null,
        preferences: { targetTitles: [], preferredIndustries: [] },
      },
    );
    expect(result.score).toBe(0);
    expect(Number.isFinite(result.score)).toBe(true);
  });
  it('does not award experience points below explicit requirement', () => {
    const result = matchJob(
      {
        title: 'Engineer',
        company: 'Example',
        description: '10+ years of experience required',
      },
      profile,
    );
    expect(
      result.factors.find((factor) => factor.code === 'EXPERIENCE')?.points,
    ).toBe(0);
  });
  it('matches skills followed by punctuation', () => {
    const result = matchJob(
      {
        title: 'Software Engineer',
        company: 'Example Company',
        description: 'Experience with React, TypeScript, and MongoDB.',
      },
      {
        skills: {
          primary: ['React', 'TypeScript'],
          secondary: ['MongoDB'],
        },
        yearsOfExperience: null,
        preferences: {
          targetTitles: ['Software Engineer'],
          preferredIndustries: [],
        },
      },
    );

    expect(result.matchedSkills).toEqual(['React', 'TypeScript', 'MongoDB']);

    expect(
      result.factors.find((factor) => factor.code === 'SECONDARY_SKILLS')
        ?.points,
    ).toBe(10);
  });
  it('matches skills with periods between alphanumeric characters', () => {
    const result = matchJob(
      {
        title: 'Software Engineer',
        company: 'Example Company',
        description: 'Experience with React, Node.js, and MongoDB.',
      },
      {
        skills: {
          primary: ['React', 'Typescript'],
          secondary: ['MongoDB', 'Node.js'],
        },
        yearsOfExperience: null,
        preferences: {
          targetTitles: ['Software Engineer'],
          preferredIndustries: [],
        },
      },
    );

    expect(result.matchedSkills).toEqual(['React', 'MongoDB', 'Node.js']);

    expect(
      result.factors.find((factor) => factor.code === 'SECONDARY_SKILLS')
        ?.points,
    ).toBe(10);
  });
  it('uses the lower bound of a stated experience range', () => {
    const result = matchJob(
      {
        title: 'Engineer',
        company: 'Example',
        description: '5–10 years of experience required.',
      },
      profile,
    );
    expect(
      result.factors.find((factor) => factor.code === 'EXPERIENCE')?.points,
    ).toBe(10);
  });
  it('does not score preferred-only experience as a required minimum', () => {
    const result = matchJob(
      {
        title: 'Engineer',
        company: 'Example',
        description: '10+ years of experience preferred.',
      },
      profile,
    );
    expect(
      result.factors.find((factor) => factor.code === 'EXPERIENCE')?.applicable,
    ).toBe(false);
  });
});
