import type { Page, Locator as PwLocator } from 'playwright';
import { describeStep, type Locator, type Step, type TestStatus } from '@qa/shared';
import { config } from './config';
import { guardedFetch, newGuardedContext } from './browser';
import { redact } from './netguard';

export type Observations = {
  consoleErrors: string[];
  failedRequests: Array<{ url: string; status?: number; error?: string; method: string }>;
  lastStatus: number | null;
};

export type StepOutcome = {
  status: TestStatus;
  durationMs: number;
  error: string | null;
  failedStepIndex: number | null;
  failedAction: Step['action'] | null;
  repro: string[];
  consoleErrors: string[];
  failedRequests: Observations['failedRequests'];
  screenshot: Buffer | null;
  finalUrl: string | null;
  blocked: string[];
};

class AssertionFailed extends Error {}
class Blocked extends Error {}

export function resolveUrl(baseUrl: string, path: string): string {
  const base = new URL(baseUrl);
  const target = new URL(path || '/', base);
  if (target.origin !== base.origin) throw new Blocked(`Navigation outside the environment origin is not allowed: ${target.origin}`);
  return target.href;
}

function loc(page: Page, l: Locator): PwLocator {
  if ('role' in l) return page.getByRole(l.role as Parameters<Page['getByRole']>[0], l.name ? { name: l.name } : undefined).first();
  if ('label' in l) return page.getByLabel(l.label).first();
  if ('text' in l) return page.getByText(l.text).first();
  return page.locator(l.css).first();
}

export function observe(page: Page, origin: string): Observations {
  const obs: Observations = { consoleErrors: [], failedRequests: [], lastStatus: null };
  // Resource-load failures are reported by the failed-requests check; don't double-count them as JS errors.
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource') && obs.consoleErrors.length < 50) obs.consoleErrors.push(redact(m.text()).slice(0, 500)); });
  page.on('pageerror', (e) => { if (obs.consoleErrors.length < 50) obs.consoleErrors.push(redact(`Uncaught: ${e.message}`).slice(0, 500)); });
  page.on('requestfailed', (r) => {
    // Only first-party failures count; third-party trackers failing is not the client's defect.
    if (new URL(r.url()).origin === origin && obs.failedRequests.length < 50) {
      obs.failedRequests.push({ url: redact(r.url()), method: r.method(), error: r.failure()?.errorText ?? 'failed' });
    }
  });
  page.on('response', (r) => {
    if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) obs.lastStatus = r.status();
    if (r.status() >= 400 && new URL(r.url()).origin === origin && obs.failedRequests.length < 50) {
      obs.failedRequests.push({ url: redact(r.url()), method: r.request().method(), status: r.status() });
    }
  });
  return obs;
}

async function runStep(page: Page, step: Step, baseUrl: string, obs: Observations) {
  switch (step.action) {
    case 'goto': {
      const res = await page.goto(resolveUrl(baseUrl, step.path), { waitUntil: 'domcontentloaded' });
      if (!res) throw new Blocked('Navigation produced no response');
      obs.lastStatus = res.status();
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      return;
    }
    case 'click': await loc(page, step.target).click(); await page.waitForLoadState('domcontentloaded').catch(() => {}); return;
    case 'fill': await loc(page, step.target).fill(step.value); return;
    case 'press': await page.keyboard.press(step.key); return;
    case 'select': await loc(page, step.target).selectOption(step.value); return;
    case 'wait': await page.waitForTimeout(step.ms); return;
    case 'expectVisible':
      if (!(await loc(page, step.target).isVisible().catch(() => false))) {
        await loc(page, step.target).waitFor({ state: 'visible' }).catch(() => { throw new AssertionFailed(`${describeStep(step)} — not found`); });
      }
      return;
    case 'expectText': {
      const body = await page.locator('body').innerText().catch(() => '');
      if (!body.includes(step.text)) throw new AssertionFailed(`Page does not contain "${step.text}"`);
      return;
    }
    case 'expectUrl':
      if (!page.url().includes(step.contains)) throw new AssertionFailed(`URL is ${redact(page.url())}, expected it to contain "${step.contains}"`);
      return;
    case 'expectTitle':
      if (!(await page.title()).trim()) throw new AssertionFailed('Page has no <title>');
      return;
    case 'expectStatusBelow':
      if (obs.lastStatus === null) throw new AssertionFailed('No page response recorded');
      if (obs.lastStatus >= step.status) throw new AssertionFailed(`Page returned HTTP ${obs.lastStatus}`);
      return;
    case 'expectNoConsoleErrors':
      if (obs.consoleErrors.length) throw new AssertionFailed(`${obs.consoleErrors.length} console error(s): ${obs.consoleErrors[0]}`);
      return;
    case 'expectNoFailedRequests':
      if (obs.failedRequests.length) {
        const f = obs.failedRequests[0]!;
        throw new AssertionFailed(`${obs.failedRequests.length} failed request(s), e.g. ${f.method} ${f.url} → ${f.status ?? f.error}`);
      }
      return;
    case 'expectLinksOk': {
      const origin = new URL(baseUrl).origin;
      const hrefs: string[] = await page.$$eval('a[href]', (as) => as.map((a) => (a as HTMLAnchorElement).href));
      const unique = [...new Set(hrefs.map((h) => h.split('#')[0]!).filter((h) => h.startsWith(origin)))].slice(0, step.max);
      const broken: string[] = [];
      for (const href of unique) {
        try {
          const r = await guardedFetch(href, { method: 'GET' });
          if (r.status >= 400) broken.push(`${redact(href)} → ${r.status}`);
        } catch (e) { broken.push(`${redact(href)} → ${e instanceof Error ? e.message : 'error'}`); }
      }
      if (broken.length) throw new AssertionFailed(`${broken.length} broken link(s): ${broken.slice(0, 5).join('; ')}`);
      return;
    }
    case 'expectImagesLoaded': {
      const broken: string[] = await page.$$eval('img', (imgs) =>
        imgs.filter((i) => {
          const img = i as HTMLImageElement;
          return img.loading !== 'lazy' && img.complete && img.naturalWidth === 0 && !!img.currentSrc;
        }).map((i) => (i as HTMLImageElement).currentSrc));
      if (broken.length) throw new AssertionFailed(`${broken.length} image(s) failed to load: ${broken.slice(0, 3).map(redact).join(', ')}`);
      return;
    }
  }
}

/** Runs one test in a fresh isolated browser context. Never throws. */
export async function executeTest(baseUrl: string, steps: Step[]): Promise<StepOutcome> {
  const started = Date.now();
  const { context, blocked } = await newGuardedContext();
  const page = await context.newPage();
  const obs = observe(page, new URL(baseUrl).origin);
  const repro: string[] = [];
  let status: TestStatus = 'passed';
  let error: string | null = null;
  let failedStepIndex: number | null = null;
  let failedAction: Step['action'] | null = null;
  let screenshot: Buffer | null = null;

  const deadline = new Promise<never>((_, rej) => setTimeout(() => rej(new Blocked('Test exceeded its time limit')), config.limits.testTimeoutMs).unref());
  try {
    await Promise.race([deadline, (async () => {
      for (const [i, step] of steps.entries()) {
        repro.push(describeStep(step));
        try {
          await runStep(page, step, baseUrl, obs);
        } catch (e) {
          failedStepIndex = i;
          failedAction = step.action;
          throw e;
        }
      }
    })()]);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    error = redact(msg).slice(0, 1000);
    if (e instanceof AssertionFailed) status = 'failed';
    else if (e instanceof Blocked || /ERR_BLOCKED_BY_CLIENT|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION/.test(msg)) status = 'blocked';
    else if (failedAction === 'goto') status = 'blocked';
    else status = 'failed'; // e.g. element to click not found: a real functional failure
  }
  try { screenshot = await page.screenshot({ fullPage: false, type: 'jpeg', quality: 70 }); } catch { screenshot = null; }
  const finalUrl = page.url() === 'about:blank' ? null : redact(page.url());
  await context.close().catch(() => {});
  return {
    status, durationMs: Date.now() - started, error, failedStepIndex, failedAction, repro,
    consoleErrors: obs.consoleErrors, failedRequests: obs.failedRequests, screenshot, finalUrl, blocked,
  };
}
