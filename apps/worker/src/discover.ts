import type { DiscoveredElement, DiscoveredForm } from '@qa/shared';
import { config } from './config';
import { newGuardedContext } from './browser';
import { observe } from './interpreter';
import { redact } from './netguard';

export type DiscoveredPage = {
  url: string; path: string; title: string; status: number | null;
  links: string[]; forms: DiscoveredForm[]; elements: DiscoveredElement[];
  headings: string[]; consoleErrors: string[]; screenshot: Buffer | null;
};

type Extracted = { title: string; links: string[]; headings: string[]; forms: DiscoveredForm[]; elements: DiscoveredElement[] };

// Plain JS string (not a bundled function) so build tooling cannot inject helpers that don't exist in the page.
const EXTRACT_SCRIPT = `(() => {
        const text = (el) => (el?.textContent ?? '').replace(/\\s+/g, ' ').trim().slice(0, 120);
        const labelFor = (input) => {
          const id = input.getAttribute('id');
          const l = (id && document.querySelector(\`label[for="\${CSS.escape(id)}"]\`)) || input.closest('label');
          return l ? text(l) : input.getAttribute('aria-label') || input.getAttribute('placeholder');
        };
        const forms = [...document.querySelectorAll('form')].slice(0, 10).map((f, i) => ({
          selector: f.id ? \`#\${CSS.escape(f.id)}\` : \`form >> nth=\${i}\`,
          action: f.getAttribute('action'),
          method: (f.getAttribute('method') || 'get').toLowerCase(),
          fields: [...f.querySelectorAll('input, textarea, select')]
            .filter((x) => !['hidden', 'submit', 'button'].includes(x.type))
            .slice(0, 20)
            .map((x) => ({
              name: x.getAttribute('name'), type: x.type || x.tagName.toLowerCase(),
              label: labelFor(x), required: (x).required,
            })),
          submit: text(f.querySelector('button[type=submit], input[type=submit], button:not([type])')) ||
            (f.querySelector('input[type=submit]'))?.value || null,
        }));
        const elements = [
          ...[...document.querySelectorAll('button')].map((b) => ({ role: 'button', name: text(b) })),
          ...[...document.querySelectorAll('nav a')].map((a) => ({ role: 'link', name: text(a) })),
        ].filter((e) => e.name).slice(0, 40);
        return {
          title: document.title,
          links: [...document.querySelectorAll('a[href]')].map((a) => (a).href),
          headings: [...document.querySelectorAll('h1, h2')].map(text).filter(Boolean).slice(0, 10),
          forms, elements,
        };
})()`;

const SKIP = /\.(pdf|zip|png|jpe?g|gif|svg|webp|ico|mp4|mp3|docx?|xlsx?|csv)$/i;
const DANGEROUS = /logout|log-out|signout|sign-out|delete|remove|unsubscribe/i;

/** Breadth-first same-origin crawl. Read-only: never submits forms or clicks buttons. */
export async function discover(baseUrl: string, onProgress?: (n: number) => Promise<void>): Promise<DiscoveredPage[]> {
  const origin = new URL(baseUrl).origin;
  const queue: string[] = [new URL(baseUrl).href];
  const seen = new Set(queue.map(norm));
  const pages: DiscoveredPage[] = [];
  const { context } = await newGuardedContext();
  try {
    while (queue.length && pages.length < config.limits.maxPages) {
      const url = queue.shift()!;
      const page = await context.newPage();
      const obs = observe(page, origin);
      let status: number | null = null;
      try {
        const res = await page.goto(url, { waitUntil: 'domcontentloaded' });
        status = res?.status() ?? null;
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      } catch {
        pages.push({ url: redact(url), path: pathOf(url), title: '', status, links: [], forms: [], elements: [], headings: [], consoleErrors: obs.consoleErrors, screenshot: null });
        await page.close();
        continue;
      }
      // A redirect off-origin (e.g. to an SSO provider) ends discovery of that branch.
      if (new URL(page.url()).origin !== origin) { await page.close(); continue; }

      const data = (await page.evaluate(EXTRACT_SCRIPT)) as Extracted;

      const links = [...new Set(data.links.map((h) => h.split('#')[0]!).filter((h) => h.startsWith(origin)))];
      for (const l of links) {
        const n = norm(l);
        if (!seen.has(n) && !SKIP.test(new URL(l).pathname) && !DANGEROUS.test(l)) { seen.add(n); queue.push(l); }
      }
      let screenshot: Buffer | null = null;
      try { screenshot = await page.screenshot({ type: 'jpeg', quality: 60 }); } catch { /* ignore */ }
      pages.push({
        url: redact(page.url()), path: pathOf(page.url()), title: data.title, status,
        links: links.slice(0, 100).map(redact), forms: data.forms, elements: data.elements, headings: data.headings,
        consoleErrors: obs.consoleErrors, screenshot,
      });
      await page.close();
      await onProgress?.(pages.length);
    }
  } finally {
    await context.close().catch(() => {});
  }
  return pages;
}

function norm(u: string) { const x = new URL(u); x.hash = ''; x.search = ''; return x.href.replace(/\/$/, ''); }
function pathOf(u: string) { const x = new URL(u); return x.pathname + x.search; }
