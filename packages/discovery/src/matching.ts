/** Deterministic, explainable ranking. Scores indicate observed evidence, not hiring probability. */
import {
  extractExperienceMentions,
  extractIndustryLabels,
} from './job-metadata';
import { alignJobSkills, type SkillAlignment } from './job-skill-alignment';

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
  code: 'TITLE' | 'SKILL_ALIGNMENT' | 'EXPERIENCE' | 'INDUSTRY';
  points: number;
  maximum: number;
  applicable: boolean;
  explanation: string;
};
export type MatchResult = {
  score: number;
  /** Share of the 100 original points with assessable evidence, not confidence or hiring probability. */
  evidenceCoverage: number;
  skillAlignment: SkillAlignment;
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
    })
  );
}
function industryFit(description: string, preferences: string[]) {
  const industries = unique(preferences);
  if (!industries.length)
    return {
      points: 0,
      applicable: false,
      explanation: 'No preferred industries configured.',
    };
  const labels = extractIndustryLabels(description)
    .map((item) => item.value)
    .filter(
      (value) =>
        !/^(?:unknown|unspecified|not (?:specified|provided|available|disclosed|listed)|n\/?a|none|other|confidential|undisclosed|unclassified|any|varies)(?:[. ]*)$/i.test(
          value
        )
    );
  if (labels.length) {
    const matched = industries.find((industry) =>
      labels.some((label) => containsPhrase(label, industry))
    );
    return {
      points: matched ? 10 : 0,
      applicable: true,
      explanation: matched
        ? 'Preferred industry explicitly listed: ' + matched + '.'
        : 'Explicit industry label(s) outside the preferred list: ' +
          labels.join(', ') +
          '.',
    };
  }
  // Positive contextual evidence is intentionally narrow. Merely mentioning
  // healthcare benefits, a programming technology, or a customer name is not
  // a confirmed employer industry.
  const contextual = description
    .split(/\r?\n|[.!?](?=\s|$)/)
    .filter(
      (clause) =>
        !/\b(?:benefits?|insurance coverage|wellness|employee perks|not|no)\b/i.test(
          clause
        )
    );
  const contextWords = [
    'industry',
    'sector',
    'company',
    'business',
    'products',
    'product',
    'platform',
    'software',
    'services',
    'solutions',
  ];
  const matched = industries.find((industry) =>
    contextual.some((clause) =>
      contextWords.some((word) => containsPhrase(clause, industry + ' ' + word))
    )
  );
  return matched
    ? {
        points: 10,
        applicable: true,
        explanation:
          'Preferred industry supported by product or sector wording: ' +
          matched +
          '.',
      }
    : {
        points: 0,
        applicable: false,
        explanation: 'Employer industry is not established by the posting.',
      };
}

/** Conservative: use lower bounds of explicit experience ranges, excluding preferred-only mentions. */
function requiredExperience(description: string): number | null {
  const mentions = extractExperienceMentions(
    description.split(/\r?\n/).map((text) => ({ source: 'description', text }))
  ).filter((item) => item.preference !== 'preferred');
  return mentions.length
    ? Math.max(...mentions.map((item) => item.minYears))
    : null;
}
export function matchJob(
  job: MatchableJob,
  profile: MatchProfile
): MatchResult {
  const factors: MatchFactor[] = [];
  const warnings: string[] = [];
  const description = job.description ?? '';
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

  const skillAlignment = alignJobSkills(job.description, profile.skills);
  const skillsConfigured = [
    ...profile.skills.primary,
    ...profile.skills.secondary,
  ].some((x) => x.trim());
  const skillApplicable = skillsConfigured && skillAlignment.total > 0;
  factors.push({
    code: 'SKILL_ALIGNMENT',
    maximum: 40,
    points: skillApplicable
      ? Math.round(
          (skillAlignment.weightedMatched / skillAlignment.weightedTotal) * 40
        )
      : 0,
    applicable: skillApplicable,
    explanation: !skillsConfigured
      ? 'No candidate skills configured.'
      : !skillAlignment.total
        ? 'No scorable skills recognized in the job description.'
        : `${skillAlignment.matched}/${skillAlignment.total} job skill items evidenced in the profile (required skills weighted twice).`,
  });
  if (!description.trim())
    warnings.push(
      'Job description unavailable; skill alignment cannot be evaluated.'
    );
  else if (!skillAlignment.total)
    warnings.push(
      'No scorable skills recognized in the job description; skill evidence is insufficient.'
    );
  else if (skillAlignment.total < 3)
    warnings.push(
      'Limited skill evidence: few job skill items were recognized.'
    );
  if (!skillsConfigured) warnings.push('No candidate skills configured.');
  if (skillAlignment.ambiguousAlternatives)
    warnings.push(
      'Mixed skill alternatives could not be resolved and were not scored.'
    );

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

  const industry = industryFit(
    description,
    profile.preferences.preferredIndustries
  );
  factors.push({ code: 'INDUSTRY', maximum: 10, ...industry });
  if (!industry.applicable) warnings.push(industry.explanation);

  // Fixed 100-point denominator: do not inflate a title-only match to 100%.
  // N/A means unassessed, not a confirmed mismatch. The independent coverage
  // measure tells the user how much evidence was available for the score.
  const applicable = factors.filter((factor) => factor.applicable);
  const score = applicable.reduce((sum, factor) => sum + factor.points, 0);
  const evidenceCoverage = applicable.reduce(
    (sum, factor) => sum + factor.maximum,
    0
  );

  return {
    score,
    evidenceCoverage,
    skillAlignment,
    factors,
    matchedSkills: skillAlignment.items
      .filter(
        (item) => item.profile === 'primary' || item.profile === 'secondary'
      )
      .map((item) => item.skill),
    missingSkills: skillAlignment.items
      .filter((item) => item.profile === 'not_listed')
      .map((item) => item.skill),
    warnings,
  };
}
