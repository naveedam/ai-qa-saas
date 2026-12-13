import { generatedTestListSchema, type GeneratedTest, type Step } from '@qa/shared';
import { config } from './config';
import type { DiscoveredPage } from './discover';

export type PlannedTest = GeneratedTest & { key: string; pagePath: string };

const label = (p: DiscoveredPage) => (p.path === '/' ? 'Home page' : p.path);

/**
 * Deterministic baseline tests. Always generated, need no AI key, and are cheap to rerun.
 * Each test has a stable key so regenerating after a new discovery updates rather than duplicates.
 */
export function baselineTests(pages: DiscoveredPage[]): PlannedTest[] {
  const out: PlannedTest[] = [];
  const ok = pages.filter((p) => p.status !== null);
  for (const [i, p] of ok.entries()) {
    const goto: Step = { action: 'goto', path: p.path };
    const isHome = p.path === '/' || i === 0;
    out.push({
      key: `loads:${p.path}`, pagePath: p.path, severity: isHome ? 'critical' : 'high',
      title: `${label(p)} loads successfully`,
      expected_outcome: 'The page responds with a non-error HTTP status and has a title.',
      steps: [goto, { action: 'expectStatusBelow', status: 400 }, { action: 'expectTitle', nonEmpty: true }],
    });
    // A page that already errors gets just the load check above; more tests would only repeat the same defect.
    if (p.status !== null && p.status >= 400) continue;
    out.push({
      key: `console:${p.path}`, pagePath: p.path, severity: 'medium',
      title: `${label(p)} has no JavaScript errors`,
      expected_outcome: 'No errors are written to the browser console and no uncaught exceptions occur.',
      steps: [goto, { action: 'wait', ms: 1000 }, { action: 'expectNoConsoleErrors' }],
    });
    out.push({
      key: `requests:${p.path}`, pagePath: p.path, severity: 'medium',
      title: `${label(p)} has no failing first-party requests`,
      expected_outcome: 'All requests to the application\'s own origin succeed (no 4xx/5xx or network failures).',
      steps: [goto, { action: 'wait', ms: 1000 }, { action: 'expectNoFailedRequests' }],
    });
    out.push({
      key: `images:${p.path}`, pagePath: p.path, severity: 'low',
      title: `${label(p)} images load`,
      expected_outcome: 'Every image on the page loads.',
      steps: [goto, { action: 'expectImagesLoaded' }],
    });
    if (i < 5 && p.links.length) {
      out.push({
        key: `links:${p.path}`, pagePath: p.path, severity: 'medium',
        title: `${label(p)} has no broken links`,
        expected_outcome: 'Links to other pages of the application respond without errors.',
        steps: [goto, { action: 'expectLinksOk', max: 20 }],
      });
    }
    for (const [fi, f] of p.forms.entries()) {
      const required = f.fields.filter((x) => x.required);
      if (!required.length || !f.submit) continue;
      out.push({
        key: `form-required:${p.path}:${fi}`, pagePath: p.path, severity: 'medium',
        title: `${label(p)}: "${f.submit}" form rejects empty required fields`,
        expected_outcome: 'Submitting the form with required fields empty keeps the user on the page.',
        steps: [goto, { action: 'click', target: { role: 'button', name: f.submit } }, { action: 'wait', ms: 800 },
          { action: 'expectUrl', contains: p.path.split('?')[0] || '/' }],
      });
    }
  }
  return out;
}

const SYSTEM = `You are a senior QA engineer. You write end-to-end browser tests as JSON step lists for a fixed interpreter.
Allowed actions: goto{path}, click{target}, fill{target,value}, press{key}, select{target,value}, wait{ms},
expectVisible{target}, expectText{text}, expectUrl{contains}, expectTitle{nonEmpty:true}, expectStatusBelow{status},
expectNoConsoleErrors, expectNoFailedRequests, expectLinksOk{max}, expectImagesLoaded.
A target is one of {"role","name"}, {"label"}, {"text"}, {"css"}. Paths are relative to the site root.
Only use elements, labels and texts that appear in the page data. Never submit real payments, delete data, or log out.
Use obviously fake test data (e.g. qa+test@example.com). Prefer user-visible behaviour over implementation details.
Reply with JSON only: {"tests":[{"title","description","expected_outcome","severity","steps":[...]}]}`;

/** Optional AI-generated functional tests (navigation, forms, key flows). Returns [] without an API key. */
export async function aiTests(pages: DiscoveredPage[], instructions?: string): Promise<PlannedTest[]> {
  if (config.llm.provider === 'none') return [];
  const summary = pages.slice(0, 12).map((p) => ({
    path: p.path, title: p.title, headings: p.headings, forms: p.forms, elements: p.elements.slice(0, 25),
  }));
  const user = `Application pages (discovered by a crawler):\n${JSON.stringify(summary).slice(0, 60_000)}\n\n` +
    (instructions ? `Agency instructions: ${instructions.slice(0, 2000)}\n\n` : '') +
    'Write up to 12 functional tests covering the most important user flows. Do not duplicate simple "page loads" checks.';
  const text = await complete(SYSTEM, user);
  const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  const parsed = generatedTestListSchema.safeParse(JSON.parse(json));
  if (!parsed.success) throw new Error('LLM output failed validation');
  return parsed.data.tests.map((t) => {
    const first = t.steps.find((s) => s.action === 'goto');
    const path = first && first.action === 'goto' ? first.path : '/';
    return { ...t, key: `ai:${slug(t.title)}`, pagePath: path };
  });
}

/** Provider abstraction: returns the model's text reply. Output is always zod-validated by the caller. */
export async function complete(system: string, user: string): Promise<string> {
  if (config.llm.provider === 'gemini') {
    if (!config.llm.geminiApiKey) throw new Error('GEMINI_API_KEY is not set');
    const model = config.llm.model || 'gemini-2.5-flash';
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': config.llm.geminiApiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 16000 },
      }),
    });
    if (!res.ok) throw new Error(`Gemini request failed: HTTP ${res.status}`);
    const body = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    return body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  }
  if (!config.llm.anthropicApiKey) throw new Error('ANTHROPIC_API_KEY is not set');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': config.llm.anthropicApiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: config.llm.model || 'claude-sonnet-5-5', max_tokens: 16000, system, messages: [{ role: 'user', content: user }] }),
  });
  if (!res.ok) throw new Error(`Anthropic request failed: HTTP ${res.status}`);
  const body = (await res.json()) as { content?: Array<{ type: string; text?: string }> };
  return body.content?.find((c) => c.type === 'text')?.text ?? '';
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
