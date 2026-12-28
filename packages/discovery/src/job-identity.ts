import { createHash } from 'node:crypto';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const matchesDomain = (host: string, domain: string) =>
  host === domain || host.endsWith(`.${domain}`);

// A canonical key is used for identity only. Never replace the application
// URL presented to the candidate with a rewritten URL.
export function canonicalJobIdentity(
  applyUrl: string | null | undefined
): string | null {
  if (!applyUrl) return null;
  let url: URL;
  try {
    url = new URL(applyUrl.trim());
  } catch {
    return null;
  }
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password
  )
    return null;

  const host = url.hostname.toLowerCase();
  const path = url.pathname.replace(/\/+$/, '');
  let match: RegExpMatchArray | null;
  // Known listing identifiers survive localized URLs and display-slug changes.
  if (
    matchesDomain(host, 'linkedin.com') &&
    (match = path.match(/^\/jobs\/view\/(?:[^/]+-)?(\d+)$/))
  ) {
    return `linkedin.com/jobs/view/${match[1]}`;
  }
  if (
    matchesDomain(host, 'pinpointhq.com') &&
    (match = path.match(
      new RegExp(`^/(?:[a-z]{2}(?:-[a-z]{2})?/)?postings/(${uuid})$`, 'i')
    ))
  ) {
    // Keep the tenant hostname to avoid conflating different employers.
    return `${url.host}/postings/${match[1].toLowerCase()}`;
  }
  if (
    matchesDomain(host, 'jobgether.com') &&
    (match = path.match(/^\/offer\/([0-9a-f]{24})(?:-.+)?$/i))
  ) {
    return `jobgether.com/offer/${match[1].toLowerCase()}`;
  }
  if (
    matchesDomain(host, 'recruit.net') &&
    (match = path.match(/^\/job\/(?:[^/]+\/)?([0-9a-f]{16})$/i))
  ) {
    return `recruit.net/job/${match[1].toLowerCase()}`;
  }
  if (
    matchesDomain(host, 'dice.com') &&
    (match = path.match(new RegExp(`^/job-detail/(${uuid})$`, 'i')))
  ) {
    return `dice.com/job-detail/${match[1].toLowerCase()}`;
  }
  if (matchesDomain(host, 'ziprecruiter.com')) {
    const jid = url.searchParams.get('jid');
    if (jid && /^[0-9a-f]{16}$/i.test(jid))
      return `ziprecruiter.com/job/${jid.toLowerCase()}`;
  }
  if (
    matchesDomain(host, 'jobleads.com') &&
    (match = path.match(/\/job\/[^/]+--([0-9a-f]{24,64})$/i))
  ) {
    return `jobleads.com/job/${match[1].toLowerCase()}`;
  }

  if (
    matchesDomain(host, 'theladders.com') &&
    (match = path.match(/^\/job\/[^/]+_(\d+)$/))
  ) {
    return `theladders.com/job/${match[1]}`;
  }
  if (
    matchesDomain(host, 'remoterocketship.com') &&
    /^\/[a-z]{2}\/company\/[^/]+\/jobs\/[^/]+$/i.test(path)
  ) {
    return `remoterocketship.com${path}`;
  }

  // Conservative fallback: only use a URL that appears to address an individual
  // posting. A careers home page may be shared by many unrelated openings.
  const segments = path.split('/').filter(Boolean);
  const marker = segments.findIndex((s) =>
    /^(?:jobs?|job-detail|postings|offers?|positions|openings|requisitions|vacancies)$/i.test(
      s
    )
  );
  const idSegment =
    marker >= 0 &&
    segments
      .slice(marker + 1)
      .some(
        (s) =>
          /^\d{3,}$/.test(s) ||
          new RegExp(`^${uuid}$`, 'i').test(s) ||
          /^[0-9a-f]{8,}$/i.test(s) ||
          (/^[A-Z0-9]{12,}$/.test(s) && /\d/.test(s))
      );
  const idQuery = [...url.searchParams].some(
    ([k, v]) =>
      /^(?:jobid|job_id|jid|requisitionid|requisition_id|postingid|gh_jid)$/i.test(
        k
      ) && v.trim().length > 0
  );
  if (!idSegment && !idQuery) return null;

  // Preserve unknown query parameters (they could be the actual requisition ID)
  // and fragments (some ATSs use hash routing). Remove known tracking only.
  for (const name of [...url.searchParams.keys()]) {
    if (/^utm_/i.test(name) || /^(?:gclid|fbclid|msclkid)$/i.test(name))
      url.searchParams.delete(name);
  }
  url.searchParams.sort();
  url.pathname = path || '/';
  return url.toString();
}

export function jobIdentityKey(
  applyUrl: string | null | undefined
): string | null {
  const identity = canonicalJobIdentity(applyUrl);
  return identity
    ? `url-v1:${createHash('sha256').update(identity).digest('hex')}`
    : null;
}

/** Pure plan for the offline repair. Keep paid requirement records; do not
 * silently merge rows with conflicting employer/title/description evidence.
 */
type RepairCandidate = {
  id: string;
  title: string;
  company: string;
  description: string | null;
  canonicalApplyUrl: string | null;
  identityKey: string | null;
  firstSeenAt: Date;
  requirements: unknown;
  _count?: {
    tailoredResumes?: number;
    applicationQuestions?: number;
    applications?: number;
  };
};

export function planPostingRepair<T extends RepairCandidate>(jobs: T[]) {
  const groups = new Map<string, T[]>();
  let unkeyed = 0;
  for (const job of jobs) {
    const key = job.identityKey ?? jobIdentityKey(job.canonicalApplyUrl);
    if (!key) {
      unkeyed++;
      continue;
    }
    const group = groups.get(key) ?? [];
    group.push(job);
    groups.set(key, group);
  }

  const normalize = (s: string | null) => (s ?? '').trim().replace(/\s+/g, ' ');
  const plans = [...groups].map(([identityKey, group]) => {
    const ordered = [...group].sort(
      (a, b) =>
        a.firstSeenAt.getTime() - b.firstSeenAt.getTime() ||
        a.id.localeCompare(b.id)
    );
    const paid = ordered.filter((job) => Boolean(job.requirements));
    const survivor = paid[0] ?? ordered[0];
    const keyed = ordered.find((job) => job.identityKey === identityKey);
    const conflicting = ordered.some(
      (j) =>
        normalize(j.company).toLowerCase() !==
          normalize(survivor.company).toLowerCase() ||
        normalize(j.title).toLowerCase() !==
          normalize(survivor.title).toLowerCase() ||
        normalize(j.description) !== normalize(survivor.description)
    );
    const blockedReason =
      ordered.length > 1 &&
      ordered.some((job) => (job._count?.applications ?? 0) > 0)
        ? 'application workspace exists'
        : ordered.length > 1 &&
            ordered.some((job) => (job._count?.applicationQuestions ?? 0) > 0)
          ? 'application answer history exists'
          : ordered.length > 1 &&
              ordered.some((job) => (job._count?.tailoredResumes ?? 0) > 0)
            ? 'tailored resume history exists'
            : paid.length > 1
              ? 'multiple requirement records'
              : conflicting
                ? 'different employer, title or description'
                : null;
    return {
      identityKey,
      // A blocked group may still reserve its identity on one posting, so new
      // source IDs don't create a third copy. No existing rows are removed.
      survivor: blockedReason ? (keyed ?? survivor) : survivor,
      duplicates: ordered.filter(
        (job) =>
          job.id !== (blockedReason ? (keyed ?? survivor).id : survivor.id)
      ),
      blockedReason,
    };
  });
  return { plans, unkeyed };
}
