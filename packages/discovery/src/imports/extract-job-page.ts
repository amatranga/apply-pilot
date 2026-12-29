import type { ProviderMetadata } from '../job-metadata';
import { MaxDescription } from './import-schema';

type Obj = Record<string, unknown>;
const object = (x: unknown): Obj | null =>
  x && typeof x === 'object' && !Array.isArray(x) ? (x as Obj) : null;
const array = (x: unknown): unknown[] =>
  Array.isArray(x) ? x : x == null ? [] : [x];
const str = (x: unknown, max = 250) =>
  typeof x === 'string' ? x.trim().slice(0, max) || null : null;
const num = (x: unknown) => {
  const n =
    typeof x === 'number'
      ? x
      : typeof x === 'string' && /^\d+(?:\.\d+)?$/.test(x.trim())
        ? Number(x)
        : NaN;
  return Number.isFinite(n) && n > 0 && n <= 2_147_483_647 ? n : null;
};
const entities: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
  bull: '•',
};
function decode(text: string) {
  return text.replace(
    /&(#x[\da-f]+|#\d+|[a-z]+);/gi,
    (whole, token: string) => {
      if (token.startsWith('#')) {
        const value = /^#x/i.test(token)
          ? parseInt(token.slice(2), 16)
          : parseInt(token.slice(1), 10);
        return value > 0 &&
          value <= 0x10ffff &&
          !(value >= 0xd800 && value <= 0xdfff)
          ? String.fromCodePoint(value)
          : '';
      }
      return entities[token.toLowerCase()] ?? whole;
    }
  );
}

/** The description property is usually HTML. Produce plain text only, never render remote markup. */
export function plainDescription(html: string) {
  return decode(
    html
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<\/?(?:p|div|li|br|ul|ol|h[1-6]|section|tr)\b[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, ' ')
  )
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function jobNodes(root: unknown, depth = 0): Obj[] {
  if (depth > 12) return [];
  if (Array.isArray(root)) return root.flatMap((x) => jobNodes(x, depth + 1));
  const node = object(root);
  if (!node) return [];
  const types = array(node['@type']);
  return [
    ...(types.some(
      (x) => typeof x === 'string' && /(?:^|[/#])JobPosting$/i.test(x)
    )
      ? [node]
      : []),
    ...jobNodes(node['@graph'], depth + 1),
  ];
}

export function extractJobPage(html: string) {
  const candidates: Obj[] = [];
  // Narrow JSON-LD extraction only, not generic page scraping. Script bodies
  // are parsed as JSON; no execution or remote subresource requests.
  const clean = html.replace(/<!--[\s\S]*?-->/g, '');
  for (const match of clean.matchAll(
    /<script\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/script\s*>/gi
  )) {
    if (
      !/(?:^|\s)type\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json'|application\/ld\+json(?=\s|$))/i.test(
        match[1]
      )
    )
      continue;
    try {
      candidates.push(...jobNodes(JSON.parse(match[2])));
    } catch {
      /* malformed block */
    }
  }
  const distinct = [
    ...new Map(candidates.map((n) => [JSON.stringify(n), n])).values(),
  ];
  if (distinct.length !== 1)
    return {
      job: null,
      warning: distinct.length
        ? 'Multiple structured postings found. Paste the intended job description.'
        : 'No single supported structured job posting found. Paste the job description.',
    };
  const n = distinct[0];
  const raw =
    typeof n.description === 'string' ? plainDescription(n.description) : '';
  const description = raw.length > MaxDescription ? '' : raw;
  const locations = array(n.jobLocation)
    .map((x) => object(object(x)?.address))
    .filter((x): x is Obj => !!x);
  const names = [
    ...new Set(
      locations
        .map((l) =>
          [
            str(l.addressLocality),
            str(l.addressRegion),
            str(object(l.addressCountry)?.name ?? l.addressCountry),
          ]
            .filter(Boolean)
            .join(', ')
        )
        .filter(Boolean)
    ),
  ];
  const countries = [
    ...new Set(
      locations
        .map((l) => str(object(l.addressCountry)?.name ?? l.addressCountry))
        .filter(Boolean)
    ),
  ];
  const remote = array(n.jobLocationType).some(
    (x) => typeof x === 'string' && /^(?:TELECOMMUTE|REMOTE)$/i.test(x)
  )
    ? true
    : null;
  const salary = object(n.baseSalary);
  const value = object(salary?.value);
  const exact = num(value?.value ?? salary?.value);
  const provider: ProviderMetadata = {
    employmentTypes: array(n.employmentType)
      .flatMap((x) => (typeof x === 'string' ? [x.slice(0, 100)] : []))
      .slice(0, 10),
    employmentType: null,
    minSalary: num(value?.minValue) ?? exact,
    maxSalary: num(value?.maxValue) ?? exact,
    salaryCurrency: str(salary?.currency ?? value?.currency, 10),
    salaryPeriod: str(value?.unitText ?? salary?.unitText, 30),
    salaryString: null,
    country: countries.length === 1 ? countries[0] : null,
    remote,
    location: names.join(' / ').slice(0, 250) || null,
    highlights: { qualifications: [], responsibilities: [], benefits: [] },
  };
  const posted = str(n.datePosted, 50);
  return {
    job: {
      title: str(n.title ?? n.name),
      company: str(object(n.hiringOrganization)?.name),
      description,
      location: provider.location,
      postedAt:
        posted && /^\d{4}-\d{2}-\d{2}(?:$|T)/.test(posted)
          ? posted.slice(0, 10)
          : null,
      provider,
    },
    warning: !description
      ? 'Structured posting description missing or too large. Paste the description.'
      : null,
  };
}
