import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { checkServerIdentity } from 'node:tls';
import {
  publicIPv4,
  validateFetchUrl,
} from '@applypilot/discovery/imports/safe-fetch';

export class InspectionFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InspectionFailure';
  }
}
export type PublicResponse = {
  url: string;
  status: number;
  headers: Record<string, string>;
  body: Buffer;
};
export type PublicGet = (url: string) => Promise<PublicResponse>;
type RawResponse = Omit<PublicResponse, 'url'>;
type Dependencies = {
  resolve: (host: string) => Promise<{ address: string; family: number }[]>;
  request: (
    url: URL,
    address: string,
    deadline: number
  ) => Promise<RawResponse>;
};
const sizeLimit = 4_000_000;
const production: Dependencies = {
  resolve: (host) => lookup(host, { all: true, family: 4 }),
  request: (url, address, deadline) =>
    new Promise((resolve, reject) => {
      const remaining = deadline - Date.now();
      if (remaining <= 0)
        return reject(new InspectionFailure('Page retrieval timed out.'));
      const secure = url.protocol === 'https:';
      const req = (secure ? https : http).request(
        {
          hostname: address,
          port: secure ? 443 : 80,
          path: url.pathname + url.search,
          method: 'GET',
          agent: false,
          headers: {
            Host: url.host,
            Accept: '*/*',
            'Accept-Encoding': 'identity',
            'User-Agent': 'ApplyPilot/0.13 (read-only form inspection)',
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
          const headers = Object.fromEntries(
            Object.entries(res.headers).flatMap(([k, v]) =>
              typeof v === 'string' &&
              [
                'content-type',
                'location',
                'access-control-allow-origin',
                'access-control-allow-credentials',
                'content-security-policy',
                'x-content-type-options',
              ].includes(k)
                ? [[k, v]]
                : []
            )
          );
          // Never pass cookies, authentication or content-disposition to the browser.
          if (status < 200 || status >= 300) {
            res.destroy();
            resolve({ status, headers, body: Buffer.alloc(0) });
            return;
          }
          if (
            (res.headers['content-encoding'] &&
              res.headers['content-encoding'] !== 'identity') ||
            Number(res.headers['content-length'] || 0) > sizeLimit
          ) {
            res.destroy();
            reject(
              new InspectionFailure('Unsupported or oversized page resource.')
            );
            return;
          }
          let bytes = 0;
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > sizeLimit) {
              req.destroy(
                new InspectionFailure('Page resource exceeds size limit.')
              );
              res.destroy();
            } else chunks.push(chunk);
          });
          res.on('error', reject);
          res.on('aborted', () =>
            reject(new InspectionFailure('Page retrieval interrupted.'))
          );
          res.on('end', () =>
            resolve({ status, headers, body: Buffer.concat(chunks) })
          );
        }
      );
      const timer = setTimeout(
        () => req.destroy(new InspectionFailure('Page retrieval timed out.')),
        remaining
      );
      req.on('close', () => clearTimeout(timer));
      req.on('error', reject);
      req.end();
    }),
};
async function bounded<T>(p: Promise<T>, deadline: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new InspectionFailure('Page retrieval timed out.')),
          Math.max(0, deadline - Date.now())
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
// All network I/O goes through pinned public IPv4 GET requests, including redirects.
// A browser-side routing callback must NEVER call route.continue() or route.fetch().
export function createPublicGet(
  deadline: number,
  deps: Dependencies = production
): PublicGet {
  let requests = 0,
    bytes = 0;
  return async (raw) => {
    let url = validateFetchUrl(raw);
    for (let redirects = 0; ; redirects++) {
      if (++requests > 100 || Date.now() >= deadline || bytes > 30_000_000)
        throw new InspectionFailure('Page exceeded inspection network budget.');
      const answers = await bounded(deps.resolve(url.hostname), deadline);
      if (
        !answers.length ||
        answers.some((a) => a.family !== 4 || !publicIPv4(a.address))
      )
        throw new InspectionFailure(
          'Application URL resolves to a non-public or unsupported address.'
        );
      const response = await bounded(
        deps.request(url, answers[0].address, deadline),
        deadline
      );
      bytes += response.body.length;
      if (bytes > 30_000_000 || response.body.length > sizeLimit)
        throw new InspectionFailure('Page exceeded inspection size limit.');
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        if (redirects >= 4 || !response.headers.location)
          throw new InspectionFailure(
            'Application page redirect limit exceeded.'
          );
        url = validateFetchUrl(new URL(response.headers.location, url).href);
        continue;
      }
      return { ...response, url: url.href };
    }
  };
}
