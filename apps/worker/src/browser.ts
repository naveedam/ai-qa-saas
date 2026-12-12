import { chromium, type Browser, type BrowserContext, type Route } from 'playwright';
import { Agent, request } from 'undici';
import { config } from './config';
import { BlockedAddressError, checkUrlShape, redact, resolvePublic } from './netguard';

/** Fetch with DNS pinning: the connection goes to the exact address that passed the SSRF check. */
export async function guardedFetch(
  rawUrl: string,
  init: { method?: string; headers?: Record<string, string>; body?: Buffer | string | null } = {},
): Promise<{ status: number; headers: Record<string, string>; body: Buffer }> {
  const url = checkUrlShape(rawUrl);
  const pinned = await resolvePublic(url.hostname, config.allowPrivateNetworks);
  const dispatcher = new Agent({
    connect: {
      lookup: (_host, _opts, cb) => cb(null, [{ address: pinned.address, family: pinned.family }]),
      timeout: 10_000,
    },
    headersTimeout: config.limits.navigationTimeoutMs,
    bodyTimeout: config.limits.navigationTimeoutMs,
  });
  try {
    const headers = { ...(init.headers ?? {}) };
    for (const h of Object.keys(headers)) if (['host', 'content-length', 'connection', 'accept-encoding'].includes(h.toLowerCase())) delete headers[h];
    headers['accept-encoding'] = 'identity'; // body is handed to Chromium as-is, so ask for it uncompressed
    const res = await request(url, {
      method: (init.method ?? 'GET') as 'GET', headers, body: init.body ?? undefined, dispatcher, maxRedirections: 0,
    });
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > config.limits.maxResponseBytes) { res.body.destroy(); throw new Error(`Response too large: ${url.href}`); }
      chunks.push(chunk as Buffer);
    }
    const outHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(res.headers)) {
      if (v === undefined) continue;
      // Let Chromium handle content length itself; we hand it the decoded body.
      if (['content-length', 'transfer-encoding', 'content-encoding', 'connection'].includes(k)) continue;
      outHeaders[k] = Array.isArray(v) ? v.join(', ') : String(v);
    }
    return { status: res.statusCode, headers: outHeaders, body: Buffer.concat(chunks) };
  } finally {
    void dispatcher.close();
  }
}

let browser: Browser | null = null;
export async function getBrowser(): Promise<Browser> {
  if (browser?.isConnected()) return browser;
  browser = await chromium.launch({
    headless: true,
    executablePath: config.chromiumPath,
    args: ['--disable-dev-shm-usage', '--no-first-run', '--disable-background-networking', '--disable-sync', '--disable-extensions'],
  });
  return browser;
}
export async function closeBrowser() { await browser?.close().catch(() => {}); browser = null; }

/**
 * A fresh, isolated context per test: no shared cookies or storage. All http(s) traffic is proxied through
 * guardedFetch; WebSockets and service workers are blocked because they bypass request interception.
 */
export async function newGuardedContext(): Promise<{ context: BrowserContext; blocked: string[] }> {
  const b = await getBrowser();
  const context = await b.newContext({
    serviceWorkers: 'block',
    viewport: { width: 1366, height: 850 },
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36 QAPilot/0.2',
    acceptDownloads: false,
    ignoreHTTPSErrors: false,
  });
  context.setDefaultTimeout(config.limits.stepTimeoutMs);
  context.setDefaultNavigationTimeout(config.limits.navigationTimeoutMs);
  const blocked: string[] = [];
  await context.routeWebSocket(/.*/, (ws) => { blocked.push(`websocket ${redact(ws.url())}`); void ws.close(); });
  await context.route('**/*', async (route: Route) => {
    const req = route.request();
    const u = req.url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    try {
      const res = await guardedFetch(u, { method: req.method(), headers: await req.allHeaders(), body: req.postDataBuffer() });
      await route.fulfill({ status: res.status, headers: res.headers, body: res.body });
    } catch (err) {
      if (err instanceof BlockedAddressError) blocked.push(redact(err.message));
      await route.abort(err instanceof BlockedAddressError ? 'blockedbyclient' : 'failed').catch(() => {});
    }
  });
  return { context, blocked };
}
