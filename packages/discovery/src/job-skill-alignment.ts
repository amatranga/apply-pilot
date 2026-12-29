/** Deterministic JD-first skill alignment. A mention is not a verified requirement. */
import {
  createSkillProfileEvidence,
  normalizeSkillText,
  skillVocabulary,
  type SkillGap,
  type SkillProfile,
} from './skill-gaps';

export type SkillPreference = 'required' | 'preferred' | 'unspecified';
export type SkillAlignmentItem = {
  /** Canonical label; explicit alternative groups have one joined label. */
  skill: string;
  alternatives: string[];
  preference: SkillPreference;
  profile: SkillGap['profile'];
  evidence: string;
  weight: number;
};

export type SkillAlignment = {
  items: SkillAlignmentItem[];
  matched: number;
  total: number;
  weightedMatched: number;
  weightedTotal: number;
  ambiguousAlternatives: boolean;
};

const requiredQualifier =
  /\b(?:required|must[- ]haves?|minimum qualifications?|minimum requirements?|mandatory|essential)\b/i;
const preferredQualifier =
  /\b(?:preferred|nice[- ]to[- ]haves?|desirable|bonus|a plus|optional)\b/i;
const negatedQualifier =
  /\b(?:not (?:strictly )?required|not necessary|not (?:a requirement|mandatory)|no [^.;]{1,80} required|not need|need not)\b/i;

function preferenceFor(
  text: string,
  section: SkillPreference
): SkillPreference | null {
  const preferred = preferredQualifier.test(text);
  const negated = negatedQualifier.test(text);
  if (negated && !preferred) return null;
  const required = requiredQualifier.test(text) && !negated;
  if (preferred && required) return 'unspecified';
  if (preferred) return 'preferred';
  if (required) return 'required';
  return section;
}

const preferredHeader =
  /^(?:preferred(?:\s+(?:skills|qualifications|requirements|experience|technologies))?|nice[- ]to[- ]haves?|bonus(?:\s+(?:skills|points|qualifications))?|desirable(?:\s+skills)?|optional(?:\s+skills)?)$/i;
const requiredHeader =
  /^(?:required(?:\s+(?:skills|qualifications|requirements|experience|technologies))?|minimum(?:\s+(?:skills|qualifications|requirements|experience))?|basic qualifications|must[- ]haves?|requirements|essential(?:\s+(?:skills|qualifications))?)$/i;
const neutralHeader =
  /^(?:about(?:\s+(?:us|the company|the role|the team))?|responsibilities|key responsibilities|what (?:you(?:'ll| will) do|we offer|we do)|benefits|compensation|salary|qualifications|job description|tech(?:nology)? stack|who we are|our (?:team|company|culture)|job details|location|how to apply)$/i;

function heading(text: string): SkillPreference | null {
  return preferredHeader.test(text)
    ? 'preferred'
    : requiredHeader.test(text)
      ? 'required'
      : neutralHeader.test(text)
        ? 'unspecified'
        : null;
}

function clauses(description: string) {
  const result: Array<{ text: string; preference: SkillPreference }> = [];
  let section: SkillPreference = 'unspecified';
  for (const raw of normalizeSkillText(description).split(/\r?\n|[•▪]/)) {
    const line = raw
      .trim()
      .replace(/^(?:[-*]\s+|#{1,6}\s+)/, '')
      .trim();
    if (!line) continue;
    const colon = line.indexOf(':');
    const headerText = (colon >= 0 ? line.slice(0, colon) : line)
      .replace(/\*\*/g, '')
      .trim();
    const header = heading(headerText);
    if (header !== null) {
      section = header;
      if (colon < 0 || !line.slice(colon + 1).trim()) continue;
    } else if (colon >= 0 && !line.slice(colon + 1).trim()) {
      // Unknown section headings must not inherit a previous qualification label.
      section = 'unspecified';
      continue;
    }
    const body =
      header !== null && colon >= 0 ? line.slice(colon + 1).trim() : line;
    for (const sentence of body.split(/;|[.!?](?=\s|$)/)) {
      const text = sentence.trim();
      if (!text) continue;
      const commaParts = text.split(/,\s*/);
      // Distinct inline labels ("React required, Docker preferred") are independent.
      // A single label on a skill list stays attached to the full list.
      const parts =
        commaParts.length > 1 &&
        commaParts.every(
          (part) =>
            requiredQualifier.test(part) || preferredQualifier.test(part)
        )
          ? commaParts
          : [text];
      for (const part of parts) {
        const preference = preferenceFor(part, section);
        if (preference !== null) result.push({ text: part, preference });
      }
    }
  }
  return result;
}

type Mention = { skill: string; pattern: RegExp; start: number; end: number };
function mentions(text: string): Mention[] {
  return [...skillVocabulary]
    .flatMap(([skill, pattern]) => {
      const match = text.match(pattern);
      return match
        ? [
            {
              skill,
              pattern,
              start: match.index ?? 0,
              end: (match.index ?? 0) + match[0].length,
            },
          ]
        : [];
    })
    .sort((a, b) => a.start - b.start);
}

function priority(preference: SkillPreference) {
  return preference === 'required' ? 2 : preference === 'preferred' ? 1 : 0;
}
const weightFor = (preference: SkillPreference) =>
  preference === 'required' ? 2 : 1;

export function alignJobSkills(
  description: string | null,
  profile: SkillProfile
): SkillAlignment {
  const profileConfigured = [...profile.primary, ...profile.secondary].some(
    (x) => x.trim()
  );
  const candidateEvidence = createSkillProfileEvidence(
    profileConfigured ? profile : null
  );
  const units = new Map<string, SkillAlignmentItem>();
  let ambiguousAlternatives = false;

  function add(
    group: Mention[],
    preference: SkillPreference,
    evidence: string
  ) {
    const alternatives = group.map((item) => item.skill);
    const key = [...alternatives].sort().join('|');
    const existing = units.get(key);
    if (existing && priority(existing.preference) >= priority(preference))
      return;
    const statuses = group.map((item) => candidateEvidence(item.pattern));
    units.set(key, {
      skill: alternatives.join(' or '),
      alternatives,
      preference,
      profile: statuses.includes('primary')
        ? 'primary'
        : statuses.includes('secondary')
          ? 'secondary'
          : profileConfigured
            ? 'not_listed'
            : 'unavailable',
      evidence: evidence.slice(0, 500),
      weight: weightFor(preference),
    });
  }

  for (const { text, preference } of clauses(description ?? '')) {
    const found = mentions(text);
    if (!found.length) continue;
    const between = found
      .slice(1)
      .map((item, i) => text.slice(found[i].end, item.start));
    // Simple explicit alternatives count ONCE, not as independent missing skills.
    const hasAlternatives =
      between.some((part) => /\bor\b/i.test(part)) ||
      /\b(?:either|one of|any of)\b/i.test(text.slice(0, found[0].start));
    if (found.length > 1 && hasAlternatives) {
      if (between.every((part) => /^\s*[,/]?\s*(?:or\s*)?$/i.test(part))) {
        add(found, preference, text);
      } else {
        // Mixed conjunctive/disjunctive expressions are not safe to interpret.
        // Independent mentions elsewhere may still be scored.
        ambiguousAlternatives = true;
      }
      continue;
    }
    for (const item of found) add([item], preference, text);
  }
  const singletons = new Map(
    [...units.values()]
      .filter((item) => item.alternatives.length === 1)
      .map((item) => [item.skill, priority(item.preference)] as const)
  );
  // An equally strong or stronger standalone mention covers a group.
  const items = [...units.values()].filter(
    (item) =>
      item.alternatives.length === 1 ||
      !item.alternatives.some(
        (skill) => (singletons.get(skill) ?? -1) >= priority(item.preference)
      )
  );
  const matched = items.filter((item) =>
    ['primary', 'secondary'].includes(item.profile)
  );
  return {
    items,
    total: items.length,
    matched: matched.length,
    weightedMatched: matched.reduce((sum, item) => sum + item.weight, 0),
    weightedTotal: items.reduce((sum, item) => sum + item.weight, 0),
    ambiguousAlternatives,
  };
}
