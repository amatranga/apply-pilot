import { describe, expect, it } from 'vitest';
import { matchJob, type MatchProfile } from '../src/matching';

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
      profile
    );

    expect(result.score).toBe(100);
    expect(result.matchedSkills).toEqual(['React', 'TypeScript', 'MongoDB']);
    expect(result.factors).toHaveLength(4);
  });
  it('does not treat substrings as skill matches', () => {
    const result = matchJob(
      {
        title: 'Engineer',
        company: 'Example',
        description: 'Reactive UI and JavaScript.',
      },
      profile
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
      profile
    );
    expect(result.warnings).toContain(
      'Job description unavailable; skill alignment cannot be evaluated.'
    );
    expect(
      result.factors.find((factor) => factor.code === 'EXPERIENCE')?.points
    ).toBe(0);
  });
  it('handles empty preferences without dividing by zero', () => {
    const result = matchJob(
      { title: 'Engineer', company: 'Example', description: '' },
      {
        skills: { primary: [], secondary: [] },
        yearsOfExperience: null,
        preferences: { targetTitles: [], preferredIndustries: [] },
      }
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
      profile
    );
    expect(
      result.factors.find((factor) => factor.code === 'EXPERIENCE')?.points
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
      }
    );

    expect(result.matchedSkills).toEqual(['React', 'TypeScript', 'MongoDB']);

    expect(
      result.factors.find((factor) => factor.code === 'SKILL_ALIGNMENT')?.points
    ).toBe(40);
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
      }
    );

    expect(result.matchedSkills).toEqual(['React', 'Node.js', 'MongoDB']);

    expect(
      result.factors.find((factor) => factor.code === 'SKILL_ALIGNMENT')?.points
    ).toBe(40);
  });
  it('uses the lower bound of a stated experience range', () => {
    const result = matchJob(
      {
        title: 'Engineer',
        company: 'Example',
        description: '5–10 years of experience required.',
      },
      profile
    );
    expect(
      result.factors.find((factor) => factor.code === 'EXPERIENCE')?.points
    ).toBe(10);
  });
  it('does not score preferred-only experience as a required minimum', () => {
    const result = matchJob(
      {
        title: 'Engineer',
        company: 'Example',
        description: '10+ years of experience preferred.',
      },
      profile
    );
    expect(
      result.factors.find((factor) => factor.code === 'EXPERIENCE')?.applicable
    ).toBe(false);
  });
});

const job = (description: string | null) => ({
  title: 'Senior Software Engineer',
  company: 'Example',
  description,
});
const skillFactor = (result: ReturnType<typeof matchJob>) =>
  result.factors.find((factor) => factor.code === 'SKILL_ALIGNMENT')!;
const industryFactor = (result: ReturnType<typeof matchJob>) =>
  result.factors.find((factor) => factor.code === 'INDUSTRY')!;

describe('JD-first skill alignment and evidence coverage', () => {
  it('does not dilute coverage when unrelated profile skills are added', () => {
    const posting = job(
      'Required skills: React and TypeScript. Preferred skills: MongoDB.'
    );
    const original = matchJob(posting, profile);
    const broader = matchJob(posting, {
      ...profile,
      skills: {
        primary: [...profile.skills.primary, 'C#', 'Python', 'AWS'],
        secondary: [...profile.skills.secondary, 'Docker', 'Angular'],
      },
    });
    expect(skillFactor(original).points).toBe(40);
    expect(broader.score).toBe(original.score);
    expect(broader.skillAlignment).toEqual(original.skillAlignment);
    expect(broader.missingSkills).toEqual([]);
  });

  it('weights required skills twice and shows JD gaps rather than unused candidate skills', () => {
    const result = matchJob(
      job('Required skills:\n- React\n- Docker\nPreferred skills:\n- MongoDB'),
      profile
    );
    expect(
      result.skillAlignment.items.map(
        ({ skill, preference, profile, weight }) => ({
          skill,
          preference,
          profile,
          weight,
        })
      )
    ).toEqual([
      { skill: 'React', preference: 'required', profile: 'primary', weight: 2 },
      {
        skill: 'Docker',
        preference: 'required',
        profile: 'not_listed',
        weight: 2,
      },
      {
        skill: 'MongoDB',
        preference: 'preferred',
        profile: 'secondary',
        weight: 1,
      },
    ]);
    expect(skillFactor(result).points).toBe(24);
    expect(result.missingSkills).toEqual(['Docker']);
    expect(result.matchedSkills).toEqual(['React', 'MongoDB']);
  });

  it('credits preferred gaps less than required gaps', () => {
    const earlier = matchJob(
      job('Required: React. Preferred: Docker.'),
      profile
    );
    const latter = matchJob(
      job('Required: Docker. Preferred: React.'),
      profile
    );
    expect(skillFactor(earlier).points).toBe(27);
    expect(skillFactor(latter).points).toBe(13);
  });

  it('recognizes aliases using the same vocabulary as skill gaps', () => {
    const result = matchJob(
      job('NodeJS and RESTful APIs required. Postgres preferred.'),
      {
        ...profile,
        skills: {
          primary: ['Node.js', 'REST APIs'],
          secondary: ['PostgreSQL'],
        },
      }
    );
    expect(result.matchedSkills).toEqual([
      'Node.js',
      'REST APIs',
      'PostgreSQL',
    ]);
    expect(skillFactor(result).points).toBe(40);
  });

  it('counts repeated mentions once, retaining strongest explicit evidence', () => {
    const result = matchJob(
      job(
        'We use React.\nPreferred: React.\nRequired: React.\nResponsibilities:\nUse Docker.'
      ),
      profile
    );
    expect(result.skillAlignment.items).toMatchObject([
      { skill: 'React', preference: 'required', weight: 2 },
      { skill: 'Docker', preference: 'unspecified', weight: 1 },
    ]);
    expect(skillFactor(result).points).toBe(27);
  });

  it('recognizes separate inline qualifiers and does not treat negated requirements as mandatory', () => {
    const result = matchJob(
      job(
        'React required, MongoDB preferred. Docker is not required. No Angular required.'
      ),
      profile
    );
    expect(result.skillAlignment.items).toMatchObject([
      { skill: 'React', preference: 'required' },
      { skill: 'MongoDB', preference: 'preferred' },
    ]);
    expect(result.missingSkills).toEqual([]);
  });

  it('counts explicit alternatives once and treats either skill as sufficient evidence', () => {
    const result = matchJob(
      job('Required: React or Vue.js. Preferred: MongoDB.'),
      profile
    );
    expect(result.skillAlignment.items).toMatchObject([
      {
        skill: 'React or Vue.js',
        alternatives: ['React', 'Vue.js'],
        preference: 'required',
        profile: 'primary',
      },
      { skill: 'MongoDB', preference: 'preferred', profile: 'secondary' },
    ]);
    expect(skillFactor(result).points).toBe(40);
    expect(result.missingSkills).toEqual([]);
  });

  it('does not erase a required alternative group when one member is merely preferred', () => {
    const result = matchJob(
      job('Required: React or Vue.js. Preferred: React.'),
      {
        ...profile,
        skills: { primary: ['Vue.js'], secondary: [] },
      }
    );
    expect(result.skillAlignment.items).toMatchObject([
      { skill: 'React or Vue.js', preference: 'required', profile: 'primary' },
      { skill: 'React', preference: 'preferred', profile: 'not_listed' },
    ]);
    expect(skillFactor(result).points).toBe(27);
  });

  it('does not turn a mixed alternative into unrelated mandatory gaps', () => {
    const result = matchJob(
      job('Required: React and Docker or Angular.'),
      profile
    );
    expect(result.skillAlignment.ambiguousAlternatives).toBe(true);
    expect(skillFactor(result).applicable).toBe(false);
    expect(result.missingSkills).toEqual([]);
  });

  it('marks an unrecognized or absent JD as unassessed, not a full match', () => {
    const unrecognized = matchJob(
      job('Work on an unfamiliar proprietary platform.'),
      profile
    );
    const absent = matchJob(job(null), profile);
    for (const result of [unrecognized, absent]) {
      expect(skillFactor(result)).toMatchObject({
        points: 0,
        applicable: false,
      });
      expect(result.missingSkills).toEqual([]);
      expect(result.score).toBe(40);
      expect(result.evidenceCoverage).toBe(40);
    }
  });

  it('does not invent gaps when candidate skills are not entered', () => {
    const result = matchJob(job('React required.'), {
      ...profile,
      skills: { primary: [], secondary: [] },
    });
    expect(skillFactor(result).applicable).toBe(false);
    expect(result.skillAlignment.items[0].profile).toBe('unavailable');
    expect(result.missingSkills).toEqual([]);
  });

  it('differentiates equal title matches by strength and amount of JD evidence', () => {
    const sparse = matchJob(job('React.'), profile);
    const complete = matchJob(
      job(
        'React, TypeScript, MongoDB. 5+ years of experience.\nIndustry: Healthcare.'
      ),
      profile
    );
    expect(sparse.score).toBe(80);
    expect(sparse.evidenceCoverage).toBe(80);
    expect(sparse.warnings).toContain(
      'Limited skill evidence: few job skill items were recognized.'
    );
    expect(complete.score).toBe(100);
    expect(complete.evidenceCoverage).toBe(100);
  });

  it('treats preferred industries as alternatives', () => {
    const posting = job('Industry: Healthcare\nReact');
    const one = matchJob(posting, profile);
    const many = matchJob(posting, {
      ...profile,
      preferences: {
        ...profile.preferences,
        preferredIndustries: ['Healthcare', 'Gaming', 'Fintech', 'Retail'],
      },
    });
    expect(industryFactor(one)).toMatchObject({ points: 10, applicable: true });
    expect(industryFactor(many)).toMatchObject({
      points: 10,
      applicable: true,
    });
    expect(one.score).toBe(many.score);
  });

  it('distinguishes explicitly nonpreferred industry from unknown industry and incidental benefits', () => {
    const explicit = matchJob(job('Industry: Manufacturing\nReact'), profile);
    expect(industryFactor(explicit)).toMatchObject({
      points: 0,
      applicable: true,
    });
    for (const description of [
      'Industry: Unknown\nReact',
      'Industry: Not disclosed\nReact',
      'Healthcare benefits offered. React.',
      'React.',
    ]) {
      expect(industryFactor(matchJob(job(description), profile))).toMatchObject(
        { points: 0, applicable: false }
      );
    }
  });

  it('does not override an explicit nonpreferred industry with a stray preferred industry mention', () => {
    const result = matchJob(
      job(
        'Industry: Manufacturing\nWe sell healthcare products to one customer.'
      ),
      profile
    );
    expect(industryFactor(result)).toMatchObject({
      points: 0,
      applicable: true,
    });
  });
});
