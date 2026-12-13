# QA Pilot — AI-powered QA for software agencies

> Build faster with AI. Ship with confidence.

Tool-agnostic QA platform for small agencies: **Detect** defects with real browser tests, **Fix** them with reviewed AI suggestions, **Verify** the fix by re-running tests.

## Status

| Area | State |
|---|---|
| **Phase 1 — Foundation** | **Working.** Auth (register, login, logout, password reset), onboarding and agency workspace, agency/profile settings, client projects with multiple environments, dashboard, plan/quota config, multi-tenant schema with RLS (tested). |
| **Phase 2 — Detection** | **Working.** Playwright worker with SSRF guard + DNS pinning, page discovery, test generation (built-in checks + optional AI), step interpreter, flaky-test retry, screenshots/console/network evidence, de-duplicated defects, defects triage UI, live run progress, production domain-ownership verification, monthly run quota. |
| **Phase 3 — Remediation** | **Built — awaiting first live test.** GitHub App connection (verified via OAuth), per-project repo link, AI root-cause analysis over the repo, minimal search/replace fix validated against the real code, diff review, owner/admin approval gate (enforced in the database), branch + pull request (never merged automatically), re-test after deploy that marks the defect verified or reopened. |
| Phase 4 — Verify | Planned: regression verification, QA reports (PDF, share links). |
| Phase 5 — SaaS | Planned: Stripe, usage metering, quota enforcement for runs, deployment hardening. |

The **full database schema** (all 20 tables, enums, RLS, the "verified only after a passing verification run" guard, the project-quota trigger) already exists so later phases need no rework. No sample data is seeded.

## Stack

React + Vite + TypeScript + Tailwind (shadcn-style components) · Supabase (Postgres, Auth, Storage; plain Postgres + RLS, portable) · Vercel (frontend). Phase 2+ adds a Node API, `pg-boss` queue and a separate Playwright worker container. See `docs/architecture.md`.

## Setup

Requirements: Node 20+ and a Supabase project (free tier is fine).

```bash
npm install
cp .env.example apps/web/.env.local        # fill VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
```

Apply the migrations (in order) in the Supabase SQL editor, or with the Supabase CLI (`supabase link && supabase db push`):

1. `supabase/migrations/20260101000000_core_schema.sql`
2. `supabase/migrations/20260101000100_rls_and_rpc.sql`
3. `supabase/migrations/20260101000200_grants.sql` (explicit table privileges; required, Supabase projects do not always auto-grant)
4. `supabase/migrations/20260201000000_phase2_detection.sql` (run requests, worker queue, domain verification)

In Supabase → Authentication → URL Configuration, set the Site URL (e.g. `http://localhost:5173`) and add `<site>/reset-password` to redirect URLs. For quick local testing you may disable "Confirm email".

```bash
npm run dev          # http://localhost:5173
```

To run tests you also need the worker (`apps/worker`): copy `apps/worker/.env.example` to `apps/worker/.env`, fill it, then
`npx -w @qa/worker playwright install chromium && npm run worker`. Deployment: `docs/deployment.md`.

## Checks

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

**Tenant-isolation tests** (plain Postgres, no Supabase needed):

```bash
psql "$DATABASE_URL" -f supabase/tests/mock_auth.sql          # fake auth schema, run once on an empty DB
for f in supabase/migrations/*.sql; do psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f"; done
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls_isolation.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase2_runs.sql
```

CI (`.github/workflows/ci.yml`) runs all of the above on every push.

## Plans & quotas

Limits live in the `plans` table (`quotas` jsonb), not in code. Edit them with SQL. Free: 1 project / 10 runs; Agency Starter $19: 3 / 50; Agency Plus $49 (hidden until launch): 10 / 200. The project limit is enforced by a database trigger today; the monthly run limit is enforced by `request_run()`. Usage is metered through `usage_events`.

## Deploy (frontend)

Import the repo in Vercel, set **Root Directory** to `apps/web`, install command `cd ../.. && npm install`, build command `npm run build`, output `dist`, and add the two `VITE_` env vars. `vercel.json` handles SPA routing and security headers. See `docs/deployment.md`.
