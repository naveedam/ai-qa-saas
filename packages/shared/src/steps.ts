import { z } from 'zod';

/**
 * Tests are data, not code: each test case is a list of these steps, executed by the worker's fixed
 * interpreter. Selectors are Playwright locators expressed declaratively (role/name, label, text or CSS).
 */
export const locatorSchema = z.union([
  z.object({ role: z.string().min(1).max(40), name: z.string().max(200).optional() }),
  z.object({ label: z.string().min(1).max(200) }),
  z.object({ text: z.string().min(1).max(200) }),
  z.object({ css: z.string().min(1).max(300) }),
]);
export type Locator = z.infer<typeof locatorSchema>;

const path = z.string().max(2000);

export const stepSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('goto'), path }),
  z.object({ action: z.literal('click'), target: locatorSchema }),
  z.object({ action: z.literal('fill'), target: locatorSchema, value: z.string().max(2000) }),
  z.object({ action: z.literal('press'), key: z.string().min(1).max(40) }),
  z.object({ action: z.literal('select'), target: locatorSchema, value: z.string().max(200) }),
  z.object({ action: z.literal('wait'), ms: z.number().int().min(0).max(10_000) }),
  z.object({ action: z.literal('expectVisible'), target: locatorSchema }),
  z.object({ action: z.literal('expectText'), text: z.string().min(1).max(500) }),
  z.object({ action: z.literal('expectUrl'), contains: z.string().min(1).max(500) }),
  z.object({ action: z.literal('expectTitle'), nonEmpty: z.literal(true) }),
  z.object({ action: z.literal('expectStatusBelow'), status: z.number().int().min(200).max(600) }),
  z.object({ action: z.literal('expectNoConsoleErrors') }),
  z.object({ action: z.literal('expectNoFailedRequests') }),
  z.object({ action: z.literal('expectLinksOk'), max: z.number().int().min(1).max(50).default(20) }),
  z.object({ action: z.literal('expectImagesLoaded') }),
]);
export type Step = z.infer<typeof stepSchema>;

export const MAX_STEPS_PER_TEST = 40;
export const stepsSchema = z.array(stepSchema).min(1).max(MAX_STEPS_PER_TEST);

export function describeLocator(l: Locator): string {
  if ('role' in l) return l.name ? `${l.role} "${l.name}"` : l.role;
  if ('label' in l) return `field labelled "${l.label}"`;
  if ('text' in l) return `"${l.text}"`;
  return `element ${l.css}`;
}

/** Human-readable step, used for repro steps and the UI. */
export function describeStep(s: Step): string {
  switch (s.action) {
    case 'goto': return `Open ${s.path || '/'}`;
    case 'click': return `Click ${describeLocator(s.target)}`;
    case 'fill': return `Type "${s.value}" into ${describeLocator(s.target)}`;
    case 'press': return `Press ${s.key}`;
    case 'select': return `Select "${s.value}" in ${describeLocator(s.target)}`;
    case 'wait': return `Wait ${s.ms} ms`;
    case 'expectVisible': return `Expect ${describeLocator(s.target)} to be visible`;
    case 'expectText': return `Expect page to contain "${s.text}"`;
    case 'expectUrl': return `Expect URL to contain "${s.contains}"`;
    case 'expectTitle': return 'Expect the page to have a title';
    case 'expectStatusBelow': return `Expect HTTP status below ${s.status}`;
    case 'expectNoConsoleErrors': return 'Expect no JavaScript console errors';
    case 'expectNoFailedRequests': return 'Expect no failed network requests';
    case 'expectLinksOk': return `Expect up to ${s.max} same-site links to respond without errors`;
    case 'expectImagesLoaded': return 'Expect all images to load';
  }
}

/** Shape of a generated test before it is stored as a test_cases row. */
export const generatedTestSchema = z.object({
  title: z.string().min(3).max(200),
  description: z.string().max(1000).optional(),
  expected_outcome: z.string().min(3).max(500),
  severity: z.enum(['critical', 'high', 'medium', 'low']).default('medium'),
  steps: stepsSchema,
});
export type GeneratedTest = z.infer<typeof generatedTestSchema>;
export const generatedTestListSchema = z.object({ tests: z.array(generatedTestSchema).max(30) });

/** Discovery record for one page (stored in application_pages). */
export type DiscoveredForm = {
  selector: string; action: string | null; method: string;
  fields: Array<{ name: string | null; type: string; label: string | null; required: boolean }>;
  submit: string | null;
};
export type DiscoveredElement = { role: string; name: string };
