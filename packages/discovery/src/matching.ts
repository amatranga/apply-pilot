/** Deterministic, explainable ranking. Scores indicate observed evidence, not hiring probability. */
import { extractExperienceMentions } from './job-metadata';

export type MatchProfile = {
  skills: { primary: string[]; secondary: string[] };
  yearsOfExperience: number | null;
  preferences: { targetTitles: string[]; preferredIndustries: string[] };
};
export type MatchableJob = {
  title: string;
  description: string | null;
  company: string;
};
export type MatchFactor = {
  code:
    | 'TITLE'
    | 'PRIMARY_SKILLS'
    | 'SECONDARY_SKILLS'
    | 'EXPERIENCE'
    | 'INDUSTRY';
  points: number;
  maximum: number;
  applicable: boolean;
  explanation: string;
};
export type MatchResult = {
  score: number;
  factors: MatchFactor[];
  matchedSkills: string[];
  missingSkills: string[];
  warnings: string[];
};
const normalize = (text: string) =>
  text
    .toLocaleLowerCase('en-US')
    // Preserve periods between alphanumeric characters (Node.js, Next.js)
    // but remove sentence-ending punctuation.
    .replace(/\.(?![a-z0-9])/g, ' ')
    .replace(/[^a-z0-9+#.]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
const tokens = (text: string) =>
  new Set(normalize(text).split(' ').filter(Boolean));
function containsPhrase(text: string, phrase: string): boolean {
  const target = normalize(phrase);
  if (!target) return false;
  return ` ${normalize(text)} `.includes(` ${target} `);
}
function unique(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = normalize(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
function titleFit(title: string, targets: string[]): number | null {
  if (!targets.length) return null;
  const actual = tokens(title);
  return Math.max(
    ...targets.map((target) => {
      const desired = tokens(target);
      if (!desired.size) return 0;
      const overlap = [...desired].filter((token) => actual.has(token)).length;
      // Penalize extra tokens lightly, but do not reward an unrelated title.
      return (overlap / desired.size) * (overlap / actual.size || 0) ** 0.25;
    }),
  );
}
function skillMatches(skills: string[], text: string) {
  const distinct = unique(skills);
  const matched = distinct.filter((skill) => containsPhrase(text, skill));
  return {
    matched,
    missing: distinct.filter((skill) => !matched.includes(skill)),
    total: distinct.length,
  };
}
/** Conservative: use lower bounds of explicit experience ranges, excluding preferred-only mentions. */
function requiredExperience(description: string): number | null {
  const mentions = extractExperienceMentions(
    description.split(/\r?\n/).map((text) => ({ source: 'description', text })),
  ).filter((item) => item.preference !== 'preferred');
  return mentions.length
    ? Math.max(...mentions.map((item) => item.minYears))
    : null;
}
export function matchJob(
  job: MatchableJob,
  profile: MatchProfile,
): MatchResult {
  const factors: MatchFactor[] = [];
  const warnings: string[] = [];
  const description = job.description ?? '';
  const evidence = `${job.title} ${description}`;
  const title = titleFit(job.title, profile.preferences.targetTitles);
  factors.push({
    code: 'TITLE',
    maximum: 40,
    points: title === null ? 0 : Math.round(title * 40),
    applicable: title !== null,
    explanation:
      title === null
        ? 'No target titles configured.'
        : `Best target-title alignment: ${Math.round(title * 100)}%.`,
  });
  if (title === null) warnings.push('Target titles not configured.');

  const primary = skillMatches(profile.skills.primary, evidence);
  const secondary = skillMatches(profile.skills.secondary, evidence);
  factors.push({
    code: 'PRIMARY_SKILLS',
    maximum: 30,
    points: primary.total
      ? Math.round((primary.matched.length / primary.total) * 30)
      : 0,
    applicable: primary.total > 0 && description.trim().length > 0,
    explanation: primary.total
      ? `${primary.matched.length}/${primary.total} primary skills mentioned.`
      : 'No primary skills configured.',
  });
  factors.push({
    code: 'SECONDARY_SKILLS',
    maximum: 10,
    points: secondary.total
      ? Math.round((secondary.matched.length / secondary.total) * 10)
      : 0,
    applicable: secondary.total > 0 && description.trim().length > 0,
    explanation: secondary.total
      ? `${secondary.matched.length}/${secondary.total} secondary skills mentioned.`
      : 'No secondary skills configured.',
  });
  if (!description)
    warnings.push(
      'Job description unavailable; skill evidence is limited to the title.',
    );
  if (!primary.total && !secondary.total)
    warnings.push('No candidate skills configured.');

  const required = requiredExperience(description);
  const experienceApplicable =
    profile.yearsOfExperience !== null && required !== null;
  let experiencePoints = 0;
  let experienceExplanation = 'Experience requirement not explicitly stated.';

  if (profile.yearsOfExperience === null)
    experienceExplanation = 'Candidate experience not configured.';
  else if (required !== null) {
    experiencePoints = profile.yearsOfExperience >= required ? 10 : 0;
    experienceExplanation = `Posting mentions at least ${required} years; candidate has ${profile.yearsOfExperience}.`;
  }
  factors.push({
    code: 'EXPERIENCE',
    maximum: 10,
    points: experiencePoints,
    applicable: experienceApplicable,
    explanation: experienceExplanation,
  });
  if (required === null)
    warnings.push('No explicit years-of-experience requirement detected.');

  const industries = unique(profile.preferences.preferredIndustries);
  const industryMatches = industries.filter((industry) =>
    containsPhrase(`${job.company} ${description}`, industry),
  );
  factors.push({
    code: 'INDUSTRY',
    maximum: 10,
    points: industries.length
      ? Math.round((industryMatches.length / industries.length) * 10)
      : 0,
    applicable: industries.length > 0,
    explanation: industries.length
      ? `${industryMatches.length}/${industries.length} preferred industries mentioned.`
      : 'No preferred industries configured.',
  });
  if (!industries.length) warnings.push('Preferred industries not configured.');

  const applicableFactors = factors.filter((factor) => factor.applicable);

  const earned = applicableFactors.reduce(
    (sum, factor) => sum + factor.points,
    0,
  );

  const possible = applicableFactors.reduce(
    (sum, factor) => sum + factor.maximum,
    0,
  );

  const score = possible > 0 ? Math.round((earned / possible) * 100) : 0;

  return {
    score,
    factors,
    matchedSkills: unique([...primary.matched, ...secondary.matched]),
    missingSkills: unique([...primary.missing, ...secondary.missing]),
    warnings,
  };
}
