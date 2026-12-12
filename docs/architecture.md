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

## Phase 2 plan (next)

Worker with an egress firewall/proxy blocking private, loopback, link-local and metadata ranges; DNS-resolve-then-pin plus per-request route interception; domain-ownership verification for production URLs; hard caps on pages, steps, trace size, memory and wall time; secrets redacted from logs and traces.
