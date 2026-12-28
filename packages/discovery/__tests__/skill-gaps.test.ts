import { describe, expect, it } from 'vitest';
import { compareJobSkills, type SkillResume } from '../src/skill-gaps';

const resume = (id: string, content: string, summary = ''): SkillResume => ({
  id,
  name: 'Master ' + id,
  targetRole: 'Docker engineer',
  content,
  summary,
});

describe('reverse skill comparison', () => {
  it('compares JD mentions independently against profile and master resumes', () => {
    const result = compareJobSkills({
      description:
        'Build with React and TypeScript. GraphQL and Docker preferred. Docker is useful.',
      profile: {
        primary: ['React', 'TypeScript', 'Python'],
        secondary: ['React', 'GraphQL'],
      },
      resumes: [
        resume('a', 'React, GraphQL', 'TypeScript engineer'),
        resume('b', 'Docker'),
      ],
    });
    expect(
      result.skills.map(({ skill, profile, resumeIds }) => ({
        skill,
        profile,
        resumeIds,
      }))
    ).toEqual([
      { skill: 'Docker', profile: 'not_listed', resumeIds: ['b'] },
      { skill: 'GraphQL', profile: 'secondary', resumeIds: ['a'] },
      { skill: 'React', profile: 'primary', resumeIds: ['a'] },
      { skill: 'TypeScript', profile: 'primary', resumeIds: ['a'] },
    ]);
    expect(result.skills[0].evidence).toContain('Docker preferred');
    expect(result.resumes[0]).not.toHaveProperty('content');
    expect(result.resumes[0]).not.toHaveProperty('summary');
    expect(JSON.stringify(result)).not.toContain('TypeScript engineer');
  });

  it('handles aliases and punctuation', () => {
    const result = compareJobSkills({
      description:
        'Use HTML5, CSS3, NodeJS, RESTful APIs, Postgres, C#, C++, .NET, MongoDB and CI/CD.',
      profile: {
        primary: [
          'HTML',
          'CSS',
          'Node.js',
          'REST APIs',
          'PostgreSQL',
          'C#',
          'C++',
          '.NET',
          'MongoDB',
          'Continuous integration and continuous delivery',
        ],
        secondary: [],
      },
      resumes: [
        resume(
          'a',
          'HTML5 CSS3 Node.js REST APIs PostgreSQL C# C++ .NET MongoDB CI / CD.'
        ),
      ],
    });
    expect(result.skills).toHaveLength(10);
    expect(
      result.skills.every(
        (s) => s.profile === 'primary' && s.resumeIds.includes('a')
      )
    ).toBe(true);
  });

  it('does not confuse common related technologies or a generic go verb', () => {
    const result = compareJobSkills({
      description:
        'JavaScript, NoSQL, PostgreSQL, GitHub Actions, React Native. We go above and beyond.',
      profile: {
        primary: ['Java', 'SQL', 'Git', 'React', 'Go'],
        secondary: [],
      },
      resumes: [resume('a', 'Java SQL Git React Go')],
    });
    expect(result.skills.map((s) => s.skill)).toEqual([
      'GitHub Actions',
      'JavaScript',
      'NoSQL',
      'PostgreSQL',
      'React Native',
    ]);
    expect(
      result.skills.every(
        (s) => s.profile === 'not_listed' && !s.resumeIds.length
      )
    ).toBe(true);
  });

  it('distinguishes unavailable sources from empty saved skill lists', () => {
    const unavailable = compareJobSkills({
      description: 'React',
      profile: null,
      resumes: [],
    });
    expect(unavailable.profileConfigured).toBe(false);
    expect(unavailable.skills[0].profile).toBe('unavailable');
    const empty = compareJobSkills({
      description: 'React',
      profile: { primary: [], secondary: [] },
      resumes: [resume('a', '')],
    });
    expect(empty.profileConfigured).toBe(true);
    expect(empty.skills[0].profile).toBe('not_listed');
    expect(empty.skills[0].resumeIds).toEqual([]);
  });

  it('distinguishes absent descriptions from unrecognized skills', () => {
    expect(
      compareJobSkills({ description: '   ', profile: null, resumes: [] })
    ).toMatchObject({ descriptionAvailable: false, skills: [] });
    expect(
      compareJobSkills({
        description: 'Unfamiliar technology XYZ',
        profile: null,
        resumes: [],
      })
    ).toMatchObject({ descriptionAvailable: true, skills: [] });
  });
});
