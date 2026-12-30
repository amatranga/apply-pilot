import {
  detectProvider,
  type FormProvider,
} from '@applypilot/discovery/form-mapping';
import { validateFetchUrl } from '@applypilot/discovery/imports/safe-fetch';

type Adapter = {
  provider: FormProvider;
  // Use only exact known machine names when the page has no accessible label.
  labels: Readonly<Record<string, string>>;
  directApplicationLink: (url: URL) => boolean;
};
const generic: Adapter = {
  provider: 'GENERIC',
  labels: {},
  directApplicationLink: () => false,
};
const adapters: Record<FormProvider, Adapter> = {
  GENERIC: generic,
  WORKDAY: { ...generic, provider: 'WORKDAY' },
  GREENHOUSE: {
    provider: 'GREENHOUSE',
    labels: {
      first_name: 'First name',
      last_name: 'Last name',
      email: 'Email address',
      phone: 'Phone number',
      resume: 'Resume',
      'job_application[first_name]': 'First name',
      'job_application[last_name]': 'Last name',
      'job_application[email]': 'Email address',
      'job_application[phone]': 'Phone number',
      'job_application[resume]': 'Resume',
    },
    directApplicationLink: (u) =>
      /\/jobs\/[^/]+(?:\/apply)?\/?$/.test(u.pathname) ||
      /\/embed\/job_app/.test(u.pathname),
  },
  LEVER: {
    provider: 'LEVER',
    labels: {
      name: 'Full name',
      email: 'Email address',
      phone: 'Phone number',
      org: 'Current employer',
      resume: 'Resume',
      'urls[linkedin]': 'LinkedIn URL',
      'urls[github]': 'GitHub URL',
    },
    directApplicationLink: (u) => /\/apply\/?$/.test(u.pathname),
  },
  ASHBY: {
    provider: 'ASHBY',
    labels: {
      first_name: 'First name',
      last_name: 'Last name',
      firstname: 'First name',
      lastname: 'Last name',
      email: 'Email address',
      phone: 'Phone number',
      resume: 'Resume',
      linkedin: 'LinkedIn URL',
      github: 'GitHub URL',
    },
    directApplicationLink: (u) => /\/application\/?$/.test(u.pathname),
  },
};
export function adapterFor(url: string) {
  return adapters[detectProvider(url)];
}
export function fallbackFieldLabel(
  url: string,
  name: string,
  id: string,
  fallback: string
) {
  const labels = adapterFor(url).labels;
  const lookup = (key: string) =>
    Object.hasOwn(labels, key.toLowerCase())
      ? labels[key.toLowerCase()]
      : undefined;
  return lookup(name) ?? lookup(id) ?? fallback;
}
export function allowedResource(root: string, target: string) {
  try {
    const a = new URL(root),
      b = validateFetchUrl(target);
    // Known ATS hosts may use separate job, API and asset subdomains. Generic
    // pages only receive same-origin resources and recognized ATS embeds.
    const provider = detectProvider(b.href);
    return (
      a.origin === b.origin ||
      (provider !== 'GENERIC' && provider !== 'WORKDAY')
    );
  } catch {
    return false;
  }
}
export function chooseApplyLink(root: string, links: string[]) {
  const candidates = [
    ...new Set(
      links.flatMap((link) => {
        try {
          const u = validateFetchUrl(link);
          u.hash = '';
          if (u.href === root || !allowedResource(root, u.href)) return [];
          return [u.href];
        } catch {
          return [];
        }
      })
    ),
  ];
  if (candidates.length === 1) return candidates[0];
  // Prefer exactly one visibly advertised ATS application endpoint, never
  // synthesize a URL or choose arbitrarily among multiple destinations.
  const direct = candidates.filter((link) =>
    adapterFor(link).directApplicationLink(new URL(link))
  );
  return direct.length === 1 ? direct[0] : null;
}
