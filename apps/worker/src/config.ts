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
  limits: {
    maxPages: num('MAX_PAGES', 15),
    maxTestsPerRun: num('MAX_TESTS_PER_RUN', 40),
    navigationTimeoutMs: num('NAVIGATION_TIMEOUT_MS', 20_000),
    stepTimeoutMs: num('STEP_TIMEOUT_MS', 8_000),
    testTimeoutMs: num('TEST_TIMEOUT_MS', 60_000),
    runTimeoutMs: num('RUN_TIMEOUT_MS', 15 * 60_000),
    maxResponseBytes: num('MAX_RESPONSE_BYTES', 15 * 1024 * 1024),
  },
  llm: {
    /** Optional. Without a key the deterministic generator is used. */
    anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? '',
    model: process.env.LLM_MODEL ?? 'claude-sonnet-5-5',
  },
};
