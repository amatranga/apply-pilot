/** Reverse comparison: start with skills mentioned in the job description,
 * then look for textual evidence in the saved candidate skill lists and each
 * master resume. Never infer competence or an employer's actual requirement.
 */
import { skillPatterns } from './job-metadata';

export type SkillProfile = { primary: string[]; secondary: string[] };
export type SkillResume = {
  id: string;
  name: string;
  targetRole: string;
  summary: string;
  content: string;
};

export type SkillGap = {
  skill: string;
  evidence: string;
  profile: 'primary' | 'secondary' | 'not_listed' | 'unavailable';
  resumeIds: string[];
};

export type SkillGapReport = {
  descriptionAvailable: boolean;
  profileConfigured: boolean;
  resumes: Pick<SkillResume, 'id' | 'name' | 'targetRole'>[];
  skills: SkillGap[];
};

// Keep the original metadata vocabulary intact, with additional explicit
// aliases and technologies shared by reverse comparison and match scoring.
const additionalPatterns: ReadonlyArray<readonly [string, RegExp]> = [
  ['React', /\breact(?:\.js|js)?\b(?![ -]native\b)/i],
  ['React Native', /\breact[ -]native\b/i],
  ['Next.js', /\bnext(?:\.js|js| js)\b/i],
  ['Node.js', /\bnode(?:\.js|js| js)\b/i],
  ['Vue.js', /\bvue(?:\.js|js)?\b/i],
  ['REST APIs', /\brest(?:ful)?[ -]+apis?\b/i],
  [
    'CI/CD',
    /\b(?:ci\s*\/\s*cd|continuous integration\s*(?:\/|and|&|,)\s*continuous (?:delivery|deployment))\b/i,
  ],
  ['Accessibility', /\b(?:accessibility|wcag|a11y)\b/i],
  ['Express.js', /\bexpress(?:\.js|js| js)\b/i],
  ['Tailwind CSS', /\btailwind(?:\s+css)?\b/i],
  ['Material UI', /\b(?:material\s*ui|mui)\b/i],
  ['Styled Components', /\bstyled[ -]components\b/i],
  ['Storybook', /\bstorybook\b/i],
  ['Svelte', /\bsvelte(?:kit)?\b/i],
  ['Vite', /\bvite\b/i],
  ['Vitest', /\bvitest\b/i],
  ['Testing Library', /\b(?:react\s+)?testing[ -]library\b/i],
  ['Cypress', /\bcypress\b/i],
  ['Unit testing', /\bunit[ -]test(?:s|ing)?\b/i],
  ['Integration testing', /\bintegration[ -]test(?:s|ing)?\b/i],
  ['End-to-end testing', /\b(?:end[ -]to[ -]end|e2e)[ -]test(?:s|ing)?\b/i],
  ['Zustand', /\bzustand\b/i],
  ['TanStack Query', /\b(?:tanstack|react)[ -]query\b/i],
  ['SWR', /\bswr\b/i],
  ['Prisma ORM', /\bprisma(?:\s+orm)?\b/i],
  ['MySQL', /\bmysql\b/i],
  ['SQLite', /\bsqlite\b/i],
  ['DynamoDB', /\bdynamodb\b/i],
  ['Elasticsearch', /\belasticsearch\b/i],
  ['Kafka', /\bkafka\b/i],
  ['RabbitMQ', /\brabbitmq\b/i],
  ['Terraform', /\bterraform\b/i],
  ['GitHub Actions', /\bgithub[ -]actions\b/i],
  ['Jenkins', /\bjenkins\b/i],
  ['Linux', /\blinux\b/i],
  ['GCP', /\b(?:gcp|google cloud(?: platform)?)\b/i],
  ['Azure DevOps', /\bazure[ -]devops\b/i],
  ['Microservices', /\bmicro[ -]?services?\b/i],
  ['Distributed systems', /\bdistributed[ -]systems?\b/i],
  ['System design', /\bsystem[ -]design\b/i],
  ['API design', /\bapi[ -]design\b/i],
  ['Frontend architecture', /\bfront[ -]?end[ -]architecture\b/i],
  ['Responsive web design', /\bresponsive(?:[ -]web)?[ -]design\b/i],
  ['WebSockets', /\bweb[ -]?sockets?\b/i],
  ['gRPC', /\bgrpc\b/i],
  ['OAuth', /\boauth(?:\s*2(?:\.0)?)?\b/i],
  ['OpenAPI', /\bopenapi\b/i],
  ['ASP.NET', /\basp\.net\b/i],
  ['Spring Boot', /\bspring[ -]boot\b/i],
  ['Django', /\bdjango\b/i],
  ['FastAPI', /\bfastapi\b/i],
  ['Flask', /\bflask\b/i],
  ['Ruby on Rails', /\bruby on rails\b/i],
  ['Kotlin', /\bkotlin\b/i],
  ['Swift', /\bSwift(?:UI)?\b/],
  [
    'Go',
    /\b(?:[Gg]olang|[Gg]o\s+(?:programming|language))\b|(?<!\w)Go(?=\s*[,;/])|(?:^|\n)\s*Go\s*(?:\n|$)/,
  ],
  ['Figma', /\bfigma\b/i],
  ['Agile', /\bagile\b/i],
  ['OpenAI API', /\bopenai[ -]apis?\b/i],
  ['LLM integration', /\b(?:llm|large language model)[ -]integration\b/i],
];
export const skillVocabulary = new Map([
  ...skillPatterns,
  ...additionalPatterns,
]);

export function normalizeSkillText(text: string) {
  return text.normalize('NFKC');
}

export function skillExcerpt(text: string, match: RegExpMatchArray) {
  const start = match.index ?? 0;
  const end = start + match[0].length;
  // Surround the mention with context, without duplicating the whole JD.
  const left = Math.max(0, start - 80, text.lastIndexOf('\n', start) + 1);
  const newline = text.indexOf('\n', end);
  const right = Math.min(
    text.length,
    end + 100,
    newline < 0 ? text.length : newline
  );
  return (
    (left > 0 && text[left - 1] !== '\n' ? '…' : '') +
    text.slice(left, right).replace(/\s+/g, ' ').trim() +
    (right < text.length && text[right] !== '\n' ? '…' : '')
  );
}

/** Shared textual matching. A skill mention is evidence, not a proficiency claim. */
export function createSkillProfileEvidence(profile: SkillProfile | null) {
  const primary = normalizeSkillText(profile?.primary.join('\n') ?? '');
  const secondary = normalizeSkillText(profile?.secondary.join('\n') ?? '');
  return (pattern: RegExp): SkillGap['profile'] =>
    !profile
      ? 'unavailable'
      : pattern.test(primary)
        ? 'primary'
        : pattern.test(secondary)
          ? 'secondary'
          : 'not_listed';
}

export function compareJobSkills({
  description,
  profile,
  resumes,
}: {
  description: string | null;
  profile: SkillProfile | null;
  resumes: SkillResume[];
}): SkillGapReport {
  const jd = normalizeSkillText(description ?? '');
  const profileEvidence = createSkillProfileEvidence(profile);
  const sources = resumes.map((r) => ({
    id: r.id,
    text: normalizeSkillText([r.summary, r.content].join('\n')),
  }));
  const skills: SkillGap[] = [];
  for (const [skill, pattern] of skillVocabulary) {
    const mention = jd.match(pattern);
    if (!mention) continue;
    skills.push({
      skill,
      evidence: skillExcerpt(jd, mention),
      profile: profileEvidence(pattern),
      resumeIds: sources.filter((r) => pattern.test(r.text)).map((r) => r.id),
    });
  }
  return {
    descriptionAvailable: !!jd.trim(),
    profileConfigured: !!profile,
    // Never return resume text or candidate skill lists from this endpoint.
    resumes: resumes.map(({ id, name, targetRole }) => ({
      id,
      name,
      targetRole,
    })),
    skills: skills.sort((a, b) => a.skill.localeCompare(b.skill, 'en')),
  };
}
