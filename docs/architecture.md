# Architecture

```
Browser (React/Vite on Vercel)
   │  Supabase JS (anon key, user JWT, Row Level Security)
   ▼
Supabase Postgres + Auth + Storage  ◄──── apps/api (Phase 2+, service role: runs, GitHub, LLM, Stripe)
                                              │ pg-boss queue (Postgres-backed)
                                              ▼
                                        apps/worker (Phase 2+, Docker: Node + Playwright, no DB credentials)
```

- **Tenancy:** every tenant table carries `organization_id`. Child tables use composite foreign keys `(parent_id, organization_id)` so a row can never point at a parent in another tenant. RLS policies use `is_member()` / `has_role()` / `can_write()` security-definer helpers.
- **Writes by clients** are limited to projects, environments, suites, test cases, defect triage and org/profile settings. Runs, results, defects, reports, usage and audit rows are written by the service role; their DML is also revoked from `authenticated` as defence in depth.
- **Atomic onboarding:** `create_organization()` creates org, owner membership, free subscription and audit entry in one transaction.
- **Audit:** triggers on projects/environments write `audit_logs` server-side so clients cannot forge entries.
- **Integrity rules in the DB:** `defects.status = 'verified'` requires a `verification_runs` row with outcome `verified`; a branch/PR on `remediation_changes` requires recorded human approval; project quota is enforced by trigger.
- **Tests as data:** AI-generated tests are structured step lists (`test_cases.steps`) run by a fixed interpreter, not generated code. Reruns are deterministic and editable.
- **LLM:** provider abstraction with zod-validated JSON output (Phase 2/3).
- **Shared package:** `packages/shared` holds DB types, zod schemas and constants used by web and later api/worker.

## Phase 2 — Detection (implemented)

```
Browser ──rpc request_run()──► Postgres: quota + ownership check, test_runs row 'queued', usage_events row
                                   ▲
apps/worker ──rpc claim_next_run() (SKIP LOCKED) ─┘
   ├─ discover: same-origin crawl (read-only; never submits forms), page records + screenshots
   ├─ generate: deterministic baseline checks + optional LLM tests (zod-validated step lists)
   ├─ execute: fixed step interpreter, fresh browser context per test, failure re-run once
   └─ record: test_results, evidence in Storage (artifacts/<org>/runs/<run>/…), de-duplicated defects
```

- **Queue:** a Postgres-backed queue via `claim_next_run()` instead of pg-boss — no extra dependency, the same
  guarantees for one-job-at-a-time workers, and stale runs (no heartbeat for 15 min) are failed automatically.
- **No separate API yet:** runs are requested through the `request_run()` security-definer RPC, which enforces the
  plan's monthly run quota, one active run per project, and ownership verification for production URLs.
  The worker therefore holds the service-role key (it was planned to hold none). Next step if needed: split the
  browser executor (`interpreter.ts`, `discover.ts`, which have no DB access) into its own container.
- **Defects:** a test that fails twice in fresh contexts creates a *confirmed* defect; fail-then-pass is recorded as
  `inconclusive` (flaky) and creates none. One open defect per test case — later failures update its evidence.
- **Domain verification:** `/.well-known/qa-pilot-verification.txt` or a `<meta name="qa-pilot-verification">` tag.
  Browser sessions cannot set `verified_at` (DB trigger); changing an environment URL resets verification.
- **SSRF:** see `docs/deployment.md` → Network hardening.
