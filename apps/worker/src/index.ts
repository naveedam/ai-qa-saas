import { config } from './config';
import { db } from './db';
import { closeBrowser } from './browser';
import { processRun, processVerification } from './jobs';

if (config.allowPrivateNetworks) console.warn('⚠ ALLOW_PRIVATE_NETWORKS=true — SSRF protection is OFF. Development only.');

let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => { console.log(`${sig} received, finishing current job…`); stopping = true; });
}

async function tick(): Promise<boolean> {
  const v = await db().rpc('claim_next_verification');
  if (v.error) throw new Error(`claim_next_verification: ${v.error.message}`);
  for (const env of v.data ?? []) await processVerification(env);

  const r = await db().rpc('claim_next_run');
  if (r.error) throw new Error(`claim_next_run: ${r.error.message}`);
  const run = r.data?.[0];
  if (run) await processRun(run);
  return Boolean(run || v.data?.length);
}

console.log('QA Pilot worker started');
while (!stopping) {
  let didWork = false;
  try { didWork = await tick(); } catch (e) { console.error(e instanceof Error ? e.message : e); }
  if (!didWork) await new Promise((res) => setTimeout(res, config.pollIntervalMs));
}
await closeBrowser();
process.exit(0);
