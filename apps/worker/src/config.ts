function num(name: string, fallback: number): number {
  const v = process.env[name];
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export const config = {
  supabaseUrl: process.env.SUPABASE_URL ?? '',
  serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
  /** Only for local development/tests: lets the worker reach localhost/private ranges. Never set in production. */
  allowPrivateNetworks: process.env.ALLOW_PRIVATE_NETWORKS === 'true',
  chromiumPath: process.env.CHROMIUM_PATH || undefined,
  pollIntervalMs: num('POLL_INTERVAL_MS', 3000),
  /** Drain the queue, then exit (for GitHub Actions / cron). Waits up to idleExitMs for late jobs before exiting. */
  runOnce: process.env.RUN_ONCE === 'true',
  idleExitMs: num('IDLE_EXIT_MS', 60_000),
  /** Hide client URLs in logs (e.g. when CI logs may be visible to others). */
  quietLogs: process.env.QUIET_LOGS === 'true',
  limits: {
    maxPages: num('MAX_PAGES', 15),
    maxTestsPerRun: num('MAX_TESTS_PER_RUN', 40),
    navigationTimeoutMs: num('NAVIGATION_TIMEOUT_MS', 20_000),
    stepTimeoutMs: num('STEP_TIMEOUT_MS', 8_000),
    testTimeoutMs: num('TEST_TIMEOUT_MS', 60_000),
    runTimeoutMs: num('RUN_TIMEOUT_MS', 15 * 60_000),
    maxResponseBytes: num('MAX_RESPONSE_BYTES', 15 * 1024 * 1024),
  },
  github: {
    appId: process.env.GITHUB_APP_ID ?? '',
    /** PEM. GitHub secrets keep newlines; a single-line value with literal \n also works. */
    privateKey: process.env.GITHUB_APP_PRIVATE_KEY ?? '',
    clientId: process.env.GITHUB_APP_CLIENT_ID ?? '',
    clientSecret: process.env.GITHUB_APP_CLIENT_SECRET ?? '',
  },
  llm: {
    /** Optional. 'anthropic' or 'gemini'. Defaults to whichever key is set (Anthropic first). No key = built-in checks only. */
    provider: (process.env.LLM_PROVIDER ?? (process.env.ANTHROPIC_API_KEY ? 'anthropic' : process.env.GEMINI_API_KEY ? 'gemini' : 'none')) as 'anthropic' | 'gemini' | 'none',
    anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? '',
    geminiApiKey: process.env.GEMINI_API_KEY ?? '',
    /** Model id for the chosen provider. */
    model: process.env.LLM_MODEL ?? '',
  },
};
