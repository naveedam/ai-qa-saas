# Security considerations

Implemented in Phase 1
- Supabase Auth (bcrypt, JWT). Password minimum 10 characters.
- Tenant isolation via RLS on every table; verified by `supabase/tests/rls_isolation.sql` (cross-tenant read/write, role escalation, quota probing, append-only audit, ciphertext column access).
- Integration credentials are stored encrypted (AES-256-GCM, implemented with the GitHub integration in Phase 3) and the column is not selectable by browser roles.
- Environment URLs reject non-http(s) schemes and embedded credentials (client zod check + DB constraint).
- Audit trail written by server-side triggers; clients cannot insert/update/delete audit or usage rows.
- Security headers via `vercel.json`. Only the anon key ships to the browser.

Required before Phase 2 goes live (not yet implemented)
- Authoritative SSRF protection in the worker and network-level egress blocking (in-app checks alone are bypassable by DNS rebinding).
- Domain-ownership verification before scanning production URLs; rate limits on the API.
- Redaction of customer credentials in logs, traces and screenshots.
- Retention job honouring `organizations.retention_days`.
- GitHub App with least privilege (Contents: read, Pull requests: write, selected repos only); human approval gate before any branch/PR (already enforced in the schema).

Known limitations today
- Team invitations are not built (Agency Plus feature); each workspace has one owner.
- Email confirmation and password-reset email delivery depend on your Supabase SMTP settings.
