import { createHash } from 'node:crypto';
import { chromium, type Browser, type Page, type Route } from 'playwright';
import {
  detectProvider,
  InspectionResultSchema,
  INSPECTOR_VERSION,
  MAX_FIELDS,
  type FormField,
  type InspectionResult,
  type FormProvider,
} from '@applypilot/discovery/form-mapping';
import { validateFetchUrl } from '@applypilot/discovery/imports/safe-fetch';
import {
  createPublicGet,
  InspectionFailure,
  type PublicGet,
  type PublicResponse,
} from './public-get';
import { readFormDom } from './dom';
import { isManualOnlyQuestion } from '@applypilot/discovery/application-question-policy';
import {
  allowedResource,
  chooseApplyLink,
  fallbackFieldLabel,
} from './ats-adapters';
export { chooseApplyLink } from './ats-adapters';

const duration = 35_000;
export function isReadOnlyRequest(
  method: string,
  type: string,
  url: string,
  root: string
) {
  return (
    method === 'GET' &&
    ![
      'image',
      'media',
      'font',
      'websocket',
      'eventsource',
      'ping',
      'manifest',
    ].includes(type) &&
    allowedResource(root, url)
  );
}
const identity = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
function html(response: PublicResponse) {
  if (
    response.status === 401 ||
    response.status === 403 ||
    response.status === 429
  )
    throw new InspectionFailure(
      'The employer site requires sign-in, blocks inspection, or rate-limits requests. Open the form manually.'
    );
  if (response.status < 200 || response.status >= 300)
    throw new InspectionFailure('Application page is unavailable.');
  if (
    !/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(
      response.headers['content-type'] ?? ''
    )
  )
    throw new InspectionFailure(
      'Application URL does not return an HTML page.'
    );
}

/** Only public anonymous GET responses are injected into a disposable browser.
 * Chromium cannot directly resolve/route external URLs; route handlers fulfill
 * from pinned, bounded Node GETs, never use continue/fetch. No profile, cookies,
 * credentials, or application data is passed into this process.
 */
export async function inspectApplicationForm(
  raw: string,
  get?: PublicGet
): Promise<InspectionResult> {
  const deadline = Date.now() + duration;
  const fetchPage = get ?? createPublicGet(deadline);
  let browser: Browser | undefined;
  let blocked = 0;
  let root = '';
  let preloaded: PublicResponse | null = null;
  let routeActive = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    preloaded = await fetchPage(validateFetchUrl(raw).href);
    html(preloaded);
    root = preloaded.url;
    browser = await chromium.launch({
      headless: true,
      timeout: 10_000,
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
      args: [
        '--proxy-server=http://127.0.0.1:1',
        '--proxy-bypass-list=<-loopback>',
        '--host-resolver-rules=MAP * ~NOTFOUND',
        '--disable-background-networking',
        '--disable-quic',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      ],
    });
    const context = await browser.newContext({
      acceptDownloads: false,
      serviceWorkers: 'block',
      // No persistent context, storage state, geolocation, or credentials.
      offline: true,
      viewport: { width: 1280, height: 900 },
    });
    await context.routeWebSocket('**/*', (socket) => {
      void socket.close();
    });
    await context.route('**/*', async (route: Route) => {
      const req = route.request();
      const url = req.url();
      try {
        if (
          !routeActive ||
          Date.now() >= deadline ||
          !isReadOnlyRequest(req.method(), req.resourceType(), url, root)
        ) {
          if (!['image', 'media', 'font'].includes(req.resourceType()))
            blocked++;
          await route.abort();
          return;
        }
        let response: PublicResponse;
        if (preloaded && url === preloaded.url && req.isNavigationRequest()) {
          response = preloaded;
          preloaded = null;
        } else response = await fetchPage(url);
        // Don't misrepresent redirected cross-origin resources as same-origin.
        if (new URL(response.url).origin !== new URL(url).origin) {
          blocked++;
          await route.abort();
          return;
        }
        if (response.status >= 300 && response.status < 400) {
          blocked++;
          await route.abort();
          return;
        }
        await route.fulfill({
          status: response.status,
          headers: response.headers,
          body: response.body,
        });
      } catch {
        blocked++;
        await route.abort().catch(() => {});
      }
    });
    const page = await context.newPage();
    context.on('page', (other) => {
      if (other !== page) void other.close().catch(() => {});
    });
    page.on('dialog', (dialog) => {
      void dialog.dismiss().catch(() => {});
    });
    const read = async () => {
      await page
        .waitForLoadState('domcontentloaded', { timeout: 5000 })
        .catch(() => {});
      // Give asynchronously rendered public forms a bounded opportunity to appear.
      await page
        .waitForLoadState('networkidle', { timeout: 3000 })
        .catch(() => {});
      const frames = page.frames().slice(0, 12);
      const fields: FormField[] = [],
        controls: InspectionResult['controls'] = [],
        links: string[] = [];
      let login = false,
        captcha = false,
        truncated = page.frames().length > 12,
        unreadable = false;
      let provider: FormProvider = detectProvider(page.url());
      for (const frame of frames) {
        if (!/^https?:/.test(frame.url())) continue;
        try {
          // tsx/esbuild preserves names with a generated __name helper.
          // Supply the inert helper in the serialized browser scope.
          const dom: ReturnType<typeof readFormDom> = await frame.evaluate(
            '(() => { const __name = (value) => value; return (' +
              readFormDom.toString() +
              ')(); })()'
          );
          const frameUrl = frame.url().slice(0, 2000);
          const frameProvider = detectProvider(frameUrl);
          if (provider === 'GENERIC' && frameProvider !== 'GENERIC')
            provider = frameProvider;
          for (const field of dom.fields) {
            if (fields.length >= MAX_FIELDS) {
              truncated = true;
              break;
            }
            const { accessibleLabel, ...normalized } = field;
            const locator = { ...field.locator, frame: frameUrl };
            const label = accessibleLabel
              ? field.label
              : fallbackFieldLabel(
                  frameUrl,
                  locator.name,
                  locator.elementId,
                  field.label
                );
            const manualOnly =
              normalized.manualOnly || isManualOnlyQuestion(label);
            fields.push({
              ...normalized,
              manualOnly,
              ...(manualOnly
                ? { selected: [], existing: false, options: [] }
                : {}),
              label,
              locator,
              id: identity({
                locator,
                label,
                kind: field.kind,
                index: fields.length,
              }),
            } as FormField);
          }
          controls.push(...(dom.controls as InspectionResult['controls']));
          links.push(...dom.applyLinks);
          login ||= dom.login;
          captcha ||= dom.captcha;
          truncated ||= dom.truncated;
        } catch {
          unreadable = true;
        }
      }
      return {
        fields,
        controls: controls.slice(0, 40),
        links,
        login,
        captcha,
        truncated,
        unreadable,
        provider,
      };
    };
    const navigate = async (p: Page) => {
      await p.goto(root, {
        waitUntil: 'domcontentloaded',
        timeout: Math.min(12_000, Math.max(1, deadline - Date.now())),
      });
    };
    // Hard bound closes the disposable browser if an individual evaluate hangs.
    const work = async () => {
      await navigate(page);
      let data = await read();
      if (!data.fields.length && !data.login && !data.captcha) {
        const link = chooseApplyLink(root, data.links);
        if (link && Date.now() < deadline - 5000) {
          preloaded = await fetchPage(link);
          html(preloaded);
          root = preloaded.url;
          await navigate(page);
          data = await read();
        }
      }
      const warnings: string[] = [];
      if (data.login)
        warnings.push(
          'Sign-in/account creation detected. Inspection does not log in.'
        );
      if (data.captcha)
        warnings.push(
          'Verification or CAPTCHA indicators detected; handle manually.'
        );
      if (data.truncated)
        warnings.push('Field or frame limit reached; inventory is incomplete.');
      if (data.unreadable) warnings.push('Some frames could not be inspected.');
      if (blocked)
        warnings.push(
          'Some resources or requests were blocked by read-only network restrictions.'
        );
      if (
        data.fields.some(
          (f) =>
            !f.manualOnly &&
            (f.kind === 'UNSUPPORTED' || f.optionsTruncated || f.optionsUnknown)
        )
      )
        warnings.push('Some controls or choices require manual inspection.');
      if (data.controls.some((c) => c.kind === 'NAVIGATION'))
        warnings.push(
          'Navigation controls detected. Later form steps were not opened.'
        );
      if (data.provider === 'WORKDAY')
        warnings.push(
          'Workday is best-effort only; login and multi-step workflows are not supported.'
        );
      if (!data.fields.length)
        warnings.push(
          'No supported visible fields found. Paste a direct application form URL or use the employer site manually.'
        );
      return InspectionResultSchema.parse({
        version: INSPECTOR_VERSION,
        provider: data.provider,
        finalUrl: page.url().slice(0, 2000),
        fields: data.fields,
        controls: data.controls,
        warnings,
        partial: warnings.length > 0,
      });
    };
    return await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new InspectionFailure(
                'Inspection timed out. Try a direct application form URL.'
              )
            ),
          Math.max(1, deadline - Date.now())
        );
      }),
    ]);
  } catch (e) {
    if (e instanceof InspectionFailure) throw e;
    throw new InspectionFailure(
      'Could not inspect this application page. Verify Chromium installation and try a public direct form URL.'
    );
  } finally {
    if (timer) clearTimeout(timer);
    routeActive = false;
    await browser?.close().catch(() => {});
  }
}
