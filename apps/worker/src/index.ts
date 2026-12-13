import { config } from './config';
import { db } from './db';
import { closeBrowser } from './browser';
import { processRun, processVerification } from './jobs';
import { processJob } from './remediate';

if (config.quietLogs) {
  const scrub = (a: unknown) => (typeof a === 'string' ? a.replace(/https?:\/\/[^\s)'"]+/g, '[url]') : a);
  for (const level of ['log', 'warn', 'error'] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => orig(...args.map(scrub));
  }
}
if (config.allowPrivateNetworks) console.warn('⚠ ALLOW_PRIVATE_NETWORKS=true — SSRF protection is OFF. Development only.');

let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => { console.log(`${sig} received, finishing current job…`); stopping = true; });
}

async function tick(): Promise<boolean> {
  const v = await db().rpc('claim_next_verification');
  if (v.error) throw new Error(`claim_next_verification: ${v.error.message}`);
  for (const env of v.data ?? []) await processVerification(env);

  const j = await db().rpc('claim_next_job');
  if (j.error) throw new Error(`claim_next_job: ${j.error.message}`);
  for (const job of j.data ?? []) await processJob(job);

  const r = await db().rpc('claim_next_run');
  if (r.error) throw new Error(`claim_next_run: ${r.error.message}`);
  const run = r.data?.[0];
  if (run) await processRun(run);
  return Boolean(run || v.data?.length || j.data?.length);
}

console.log(`QA Pilot worker started${config.runOnce ? ' (run-once mode)' : ''}`);
let idleSince = Date.now();
let consecutiveErrors = 0;
let exitCode = 0;
while (!stopping) {
  let didWork = false;
  try { didWork = await tick(); consecutiveErrors = 0; } catch (e) {
    consecutiveErrors++;
    console.error(e instanceof Error ? e.message : e);
    // In run-once mode a broken connection must fail the job visibly (red), not exit as "queue empty".
    if (config.runOnce && consecutiveErrors >= 5) { console.error('Cannot reach the queue. Check SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY and Node 22+.'); exitCode = 1; break; }
  }
  if (didWork) { idleSince = Date.now(); continue; }
  if (config.runOnce && Date.now() - idleSince >= config.idleExitMs) { console.log('Queue empty, exiting'); break; }
  await new Promise((res) => setTimeout(res, config.pollIntervalMs));
}
await closeBrowser();
process.exit(exitCode);
