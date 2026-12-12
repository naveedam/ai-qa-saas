# Security considerations

Implemented in Phase 1
- Supabase Auth (bcrypt, JWT). Password minimum 10 characters.
- Tenant isolation via RLS on every table; verified by `supabase/tests/rls_isolation.sql` (cross-tenant read/write, role escalation, quota probing, append-only audit, ciphertext column access).
- Integration credentials are stored encrypted (AES-256-GCM, implemented with the GitHub integration in Phase 3) and the column is not selectable by browser roles.
- Environment URLs reject non-http(s) schemes and embedded credentials (client zod check + DB constraint).
- Audit trail written by server-side triggers; clients cannot insert/update/delete audit or usage rows.
- Security headers via `vercel.json`. Only the anon key ships to the browser.

Implemented in Phase 2
- SSRF guard in the worker: every browser request is resolved, checked against private/loopback/link-local/metadata/CGNAT ranges and connected to the checked IP (DNS pinning); WebSockets and service workers are blocked; ports limited; navigation pinned to the environment origin.
- Domain-ownership verification for production URLs; browser sessions cannot set verification fields (trigger), URL changes reset it.
- Secrets in URLs/headers/JWTs are redacted from errors, evidence and defects.
- Run requests go through `request_run()` (quota, one active run per project); the worker uses the service role, never the browser.

Still required before opening to customers
- Network-level egress blocking for the worker host (see docs/deployment.md).
- Credentialed (logged-in) testing with encrypted test-account secrets.
- Redaction of customer credentials in logs, traces and screenshots.
- Retention job honouring `organizations.retention_days`.
- GitHub App with least privilege (Contents: read, Pull requests: write, selected repos only); human approval gate before any branch/PR (already enforced in the schema).

Known limitations today
- Team invitations are not built (Agency Plus feature); each workspace has one owner.
- Email confirmation and password-reset email delivery depend on your Supabase SMTP settings.
