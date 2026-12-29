import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { checkServerIdentity } from 'node:tls';

const maxBytes = 2_000_000;
const totalMillis = 10_000;
const maxRedirects = 3;

// Deliberately IPv4-only transport: no IPv6 mapped, NAT64, link-local or
// IPv6-only destination can bypass address validation. Fail closed.
export function publicIPv4(address: string) {
  if (isIP(address) !== 4) return false;
  const [a, b, c] = address.split('.').map(Number);
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 &&
      (b === 168 ||
        b === 0 ||
        (b === 88 && c === 99) ||
        (b === 31 && c === 196) ||
        (b === 52 && c === 193) ||
        (b === 175 && c === 48))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}

export function validateFetchUrl(raw: string) {
  const url = new URL(raw);
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port ||
    !host.includes('.') ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa') ||
    isIP(host) !== 0 ||
    host.includes(':')
  ) {
    throw new Error(
      'URL retrieval is restricted to public HTTP(S) domain names on standard ports.'
    );
  }
  return url;
}

type Resolved = { address: string; family: number };
type Response = {
  status: number;
  location?: string;
  contentType: string;
  body: string;
};
type Dependencies = {
  resolve: (host: string) => Promise<Resolved[]>;
  request: (url: URL, address: string, deadline: number) => Promise<Response>;
};
const production: Dependencies = {
  resolve: (host) => lookup(host, { all: true, family: 4 }),
  request: (url, address, deadline) =>
    new Promise((resolve, reject) => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) return reject(new Error('URL retrieval timed out.'));
      const secure = url.protocol === 'https:';
      const transport = secure ? https : http;
      // Connect directly to the reviewed IP; there is no second DNS resolution.
      // Keep the original hostname for Host, SNI and certificate verification.
      const req = transport.request(
        {
          hostname: address,
          port: secure ? 443 : 80,
          path: url.pathname + url.search,
          method: 'GET',
          agent: false,
          headers: {
            Host: url.host,
            Accept: 'text/html, application/xhtml+xml',
            'Accept-Encoding': 'identity',
            'User-Agent': 'ApplyPilot/0.12.2',
          },
          ...(secure
            ? {
                servername: url.hostname,
                rejectUnauthorized: true,
                checkServerIdentity: (
                  _host: string,
                  cert: Parameters<typeof checkServerIdentity>[1]
                ) => checkServerIdentity(url.hostname, cert),
              }
            : {}),
        },
        (res) => {
          const status = res.statusCode ?? 0;
          const contentType = String(res.headers['content-type'] ?? '');
          const location = res.headers.location;
          if (status < 200 || status >= 300) {
            res.destroy();
            resolve({ status, location, contentType, body: '' });
            return;
          }
          if (
            !/^\s*(?:text\/html|application\/xhtml\+xml)(?:\s*;|\s*$)/i.test(
              contentType
            ) ||
            (res.headers['content-encoding'] &&
              res.headers['content-encoding'] !== 'identity') ||
            Number(res.headers['content-length'] || 0) > maxBytes
          ) {
            res.destroy();
            reject(new Error('Unsupported or oversized job page.'));
            return;
          }
          const chunks: Buffer[] = [];
          let bytes = 0;
          res.on('data', (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > maxBytes) {
              req.destroy(new Error('Job page exceeds size limit.'));
              res.destroy();
            } else chunks.push(chunk);
          });
          res.on('error', reject);
          res.on('aborted', () =>
            reject(new Error('Job page response interrupted.'))
          );
          res.on('end', () =>
            resolve({
              status,
              location,
              contentType,
              body: Buffer.concat(chunks).toString('utf8'),
            })
          );
        }
      );
      const timer = setTimeout(
        () => req.destroy(new Error('URL retrieval timed out.')),
        remaining
      );
      req.on('error', reject);
      req.on('close', () => clearTimeout(timer));
      req.end();
    }),
};

async function within<T>(promise: Promise<T>, deadline: number): Promise<T> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new Error('URL retrieval timed out.');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('URL retrieval timed out.')),
          remaining
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchPublicJobPage(
  raw: string,
  deps: Dependencies = production
) {
  const deadline = Date.now() + totalMillis;
  let url = validateFetchUrl(raw);
  for (let redirects = 0; ; redirects++) {
    const answers = await within(deps.resolve(url.hostname), deadline);
    if (
      !answers.length ||
      answers.some((a) => a.family !== 4 || !publicIPv4(a.address))
    )
      throw new Error('URL resolves to an unsupported or non-public address.');
    const response = await within(
      deps.request(url, answers[0].address, deadline),
      deadline
    );
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      if (redirects >= maxRedirects || !response.location)
        throw new Error('URL redirect limit exceeded.');
      url = validateFetchUrl(new URL(response.location, url).href);
      continue;
    }
    if (response.status < 200 || response.status >= 300)
      throw new Error('Job page is unavailable.');
    if (
      !/^\s*(?:text\/html|application\/xhtml\+xml)(?:\s*;|\s*$)/i.test(
        response.contentType
      ) ||
      Buffer.byteLength(response.body, 'utf8') > maxBytes
    )
      throw new Error('Unsupported or oversized job page.');
    return { html: response.body, finalUrl: url.href };
  }
}
