import { stepsSchema, type DefectSeverity, type ProjectEnvironmentRow, type TestCaseRow, type TestRunRow, type TestStatus } from '@qa/shared';
import { config } from './config';
import { check, db, must, uploadArtifact } from './db';
import { discover, type DiscoveredPage } from './discover';
import { aiTests, baselineTests, type PlannedTest } from './generate';
import { executeTest, type StepOutcome } from './interpreter';
import { guardedFetch } from './browser';
import { redact } from './netguard';

class Cancelled extends Error {}

async function heartbeat(runId: string) {
  const r = await db().from('test_runs').select('status').eq('id', runId).single();
  if (r.data?.status === 'cancelled') throw new Cancelled('Run was cancelled');
  await db().from('test_runs').update({ heartbeat_at: new Date().toISOString() }).eq('id', runId);
}

export async function processRun(run: TestRunRow): Promise<void> {
  const log = (m: string) => console.log(`[run ${run.id.slice(0, 8)}] ${m}`);
  try {
    if (!run.environment_id) throw new Error('Run has no environment');
    const env = must(await db().from('project_environments').select('*').eq('id', run.environment_id).single(), 'load environment');
    const ok = await db().rpc('environment_origin_verified', { p_org: env.organization_id, p_url: env.base_url });
    if (!ok.data) throw new Error('Environment ownership is not verified');

    const work = (async () => {
      let tests = await loadTests(run.project_id);
      let discoveredCount: number | null = null;
      if (run.kind === 'discovery' || tests.length === 0) {
        log(`discovering ${env.base_url}`);
        const pages = await discover(env.base_url, () => heartbeat(run.id));
        discoveredCount = pages.length;
        if (pages.every((p) => p.status === null)) {
          throw new Error(`Could not load ${env.base_url}. The site is unreachable, or it resolves to a private/internal address, which is blocked.`);
        }
        await savePages(run, env, pages);
        await saveTests(run, pages, env);
        tests = await loadTests(run.project_id);
      }
      if (run.kind === 'discovery') {
        await finish(run.id, 'completed', { total_tests: 0, summary: { pages: discoveredCount, tests_generated: tests.length } });
        return;
      }
      await executeAll(run, env, tests.slice(0, config.limits.maxTestsPerRun), discoveredCount, log);
    })();
    const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Run exceeded its time limit')), config.limits.runTimeoutMs).unref());
    await Promise.race([work, timeout]);
  } catch (e) {
    if (e instanceof Cancelled) { log('cancelled'); return; }
    const msg = redact(e instanceof Error ? e.message : String(e)).slice(0, 1000);
    log(`failed: ${msg}`);
    await finish(run.id, 'failed', { error_message: msg });
  }
}

async function loadTests(projectId: string): Promise<TestCaseRow[]> {
  return must(await db().from('test_cases').select('*').eq('project_id', projectId).eq('enabled', true).order('created_at'), 'load tests');
}

async function finish(runId: string, status: 'completed' | 'failed', fields: Partial<TestRunRow>) {
  await db().from('test_runs').update({ status, finished_at: new Date().toISOString(), ...fields })
    .eq('id', runId).neq('status', 'cancelled');
}

async function savePages(run: TestRunRow, env: ProjectEnvironmentRow, pages: DiscoveredPage[]) {
  const rows = [];
  for (const [i, p] of pages.entries()) {
    const shot = p.screenshot ? await uploadArtifact(run.organization_id, `runs/${run.id}/pages/${i}.jpg`, p.screenshot) : null;
    rows.push({
      organization_id: run.organization_id, project_id: run.project_id, environment_id: env.id, discovery_run_id: run.id,
      url: p.url, title: p.title || null, status_code: p.status, screenshot_path: shot,
      links: p.links, forms: p.forms, elements: p.elements,
    });
  }
  check(await db().from('application_pages').insert(rows), 'save pages');
  await db().from('usage_events').insert({ organization_id: run.organization_id, project_id: run.project_id, kind: 'discovery', quantity: 1, metadata: { run_id: run.id, pages: pages.length } });
}

async function saveTests(run: TestRunRow, pages: DiscoveredPage[], env: ProjectEnvironmentRow) {
  let planned: PlannedTest[] = baselineTests(pages);
  try {
    const project = must(await db().from('projects').select('description').eq('id', run.project_id).single(), 'load project');
    const ai = await aiTests(pages, project.description ?? undefined);
    if (ai.length) {
      planned = planned.concat(ai);
      await db().from('usage_events').insert({ organization_id: run.organization_id, project_id: run.project_id, kind: 'ai_analysis', quantity: 1, metadata: { run_id: run.id, tests: ai.length } });
    }
  } catch (e) {
    console.warn(`AI test generation skipped: ${e instanceof Error ? e.message : e}`);
  }
  const suites = must(await db().from('test_suites').select('id').eq('project_id', run.project_id).eq('name', 'Auto-generated').limit(1), 'load suite');
  let suiteId = suites[0]?.id;
  if (!suiteId) {
    suiteId = must(await db().from('test_suites').insert({ organization_id: run.organization_id, project_id: run.project_id, name: 'Auto-generated', description: 'Tests created from discovery' }).select('id').single(), 'create suite').id;
  }
  const pageRows = must(await db().from('application_pages').select('id, url').eq('discovery_run_id', run.id), 'load pages');
  const pageId = (path: string) => pageRows.find((r) => r.url === new URL(path, env.base_url).href)?.id ?? null;
  const rows = planned.map((t) => ({
    organization_id: run.organization_id, project_id: run.project_id, suite_id: suiteId, page_id: pageId(t.pagePath),
    title: t.title, description: t.description ?? null, steps: stepsSchema.parse(t.steps), expected_outcome: t.expected_outcome,
    severity: t.severity, generator_key: t.key, source: 'ai' as const,
  }));
  // Regeneration updates the definition of existing generated tests but keeps the user's enabled/disabled choice.
  for (let i = 0; i < rows.length; i += 100) {
    check(await db().from('test_cases').upsert(rows.slice(i, i + 100), { onConflict: 'project_id,generator_key', ignoreDuplicates: false }), 'save tests');
  }
}

const SEVERITY_BY_ACTION: Partial<Record<string, DefectSeverity>> = {
  expectStatusBelow: 'high', expectImagesLoaded: 'low', expectTitle: 'low',
};

async function executeAll(run: TestRunRow, env: ProjectEnvironmentRow, tests: TestCaseRow[], discovered: number | null, log: (m: string) => void) {
  await db().from('test_runs').update({ total_tests: tests.length }).eq('id', run.id);
  const counts = { passed: 0, failed: 0, blocked: 0, inconclusive: 0, defects: 0 };
  for (const [i, t] of tests.entries()) {
    await heartbeat(run.id);
    const parsed = stepsSchema.safeParse(t.steps);
    if (!parsed.success) {
      await saveResult(run, t, { status: 'blocked', error: 'Invalid test definition' });
      counts.blocked++; continue;
    }
    let outcome = await executeTest(env.base_url, parsed.data);
    let status: TestStatus = outcome.status;
    let confirmed = false;
    if (status === 'failed') {
      // Re-run once in a fresh context: two failures = confirmed defect; fail-then-pass = flaky (inconclusive).
      const retry = await executeTest(env.base_url, parsed.data);
      if (retry.status === 'failed') { confirmed = true; outcome = retry; } else { status = 'inconclusive'; }
    }
    const resultId = await saveResult(run, t, { status, outcome, index: i });
    if (status === 'passed') counts.passed++;
    else if (status === 'failed') counts.failed++;
    else if (status === 'blocked') counts.blocked++;
    else counts.inconclusive++;
    if (status === 'failed' && resultId) {
      if (await recordDefect(run, env, t, outcome, resultId, confirmed)) counts.defects++;
    }
    await db().from('test_runs').update({ passed_count: counts.passed, failed_count: counts.failed, blocked_count: counts.blocked }).eq('id', run.id);
    log(`${i + 1}/${tests.length} ${status}: ${t.title}`);
  }
  await finish(run.id, 'completed', {
    passed_count: counts.passed, failed_count: counts.failed, blocked_count: counts.blocked,
    summary: { pages: discovered, inconclusive: counts.inconclusive, new_defects: counts.defects },
  });
}

async function saveResult(run: TestRunRow, t: TestCaseRow, r: { status: TestStatus; outcome?: StepOutcome; error?: string; index?: number }): Promise<string | null> {
  const o = r.outcome;
  const shot = o?.screenshot ? await uploadArtifact(run.organization_id, `runs/${run.id}/results/${r.index ?? 0}.jpg`, o.screenshot) : null;
  const res = await db().from('test_results').insert({
    organization_id: run.organization_id, test_run_id: run.id, test_case_id: t.id, status: r.status,
    duration_ms: o?.durationMs ?? null, error_message: o?.error ?? r.error ?? null,
    console_errors: o?.consoleErrors ?? [], failed_requests: o?.failedRequests ?? [],
    screenshots: shot ? [shot] : [], repro_steps: o ? o.repro.slice(0, (o.failedStepIndex ?? o.repro.length - 1) + 1) : [],
  }).select('id').single();
  if (res.error) { console.warn(`save result failed: ${res.error.message}`); return null; }
  return res.data.id;
}

async function recordDefect(run: TestRunRow, env: ProjectEnvironmentRow, t: TestCaseRow, o: StepOutcome, resultId: string, confirmed: boolean): Promise<boolean> {
  const open = must(await db().from('defects').select('id, status').eq('test_case_id', t.id)
    .not('status', 'in', '(verified,dismissed)').limit(1), 'load defects');
  const evidence = {
    environment: env.base_url, run_id: run.id, final_url: o.finalUrl, error: o.error, failed_step: o.failedStepIndex,
    console_errors: o.consoleErrors.slice(0, 10), failed_requests: o.failedRequests.slice(0, 10), blocked: o.blocked.slice(0, 10),
  };
  const screenshot = must(await db().from('test_results').select('screenshots').eq('id', resultId).single(), 'load result').screenshots;
  const shot = Array.isArray(screenshot) && typeof screenshot[0] === 'string' ? screenshot[0] : null;
  if (open[0]) {
    // Same failure already tracked: attach the newest evidence instead of creating a duplicate.
    await db().from('defects').update({ test_result_id: resultId, evidence, screenshot_path: shot, ...(confirmed ? { confidence: 'confirmed' as const } : {}) }).eq('id', open[0].id);
    return false;
  }
  const severity = (o.failedAction && SEVERITY_BY_ACTION[o.failedAction]) || t.severity;
  check(await db().from('defects').insert({
    organization_id: run.organization_id, project_id: run.project_id, test_case_id: t.id, test_result_id: resultId,
    title: t.title,
    description: `${t.expected_outcome}\n\nObserved: ${o.error ?? 'test failed'}`,
    severity, confidence: confirmed ? 'confirmed' : 'suspected', affected_page: o.finalUrl,
    repro_steps: o.repro.slice(0, (o.failedStepIndex ?? o.repro.length - 1) + 1), evidence, screenshot_path: shot,
  }), 'create defect');
  return true;
}

/** Domain-ownership check: token at /.well-known/qa-pilot-verification.txt or in a <meta name="qa-pilot-verification"> tag. */
export async function processVerification(env: ProjectEnvironmentRow): Promise<void> {
  const origin = new URL(env.base_url).origin;
  let ok = false;
  let error: string | null = null;
  try {
    const file = await guardedFetch(`${origin}/.well-known/qa-pilot-verification.txt`).catch(() => null);
    if (file && file.status === 200 && file.body.toString('utf8').includes(env.verification_token)) ok = true;
    if (!ok) {
      const home = await guardedFetch(env.base_url);
      const html = home.body.toString('utf8').slice(0, 500_000);
      const m = html.match(/<meta[^>]+name=["']qa-pilot-verification["'][^>]*>/i);
      if (m && m[0].includes(env.verification_token)) ok = true;
    }
    if (!ok) error = 'Verification token not found. Publish the file or meta tag, then try again.';
  } catch (e) {
    error = redact(e instanceof Error ? e.message : String(e)).slice(0, 500);
  }
  await db().from('project_environments').update(ok ? { verified_at: new Date().toISOString(), verification_error: null } : { verification_error: error }).eq('id', env.id);
  console.log(`[verify] ${env.base_url}: ${ok ? 'verified' : error}`);
}
