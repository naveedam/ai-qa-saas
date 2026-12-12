-- Explicit table privileges. Do not rely on Supabase default privileges: they differ between projects
-- and newer projects no longer auto-grant access to tables created in `public`.
-- Idempotent. Row Level Security (migration 2) still decides which rows are visible.

grant usage on schema public to anon, authenticated, service_role;

-- Browser role: broad grant first, then narrowed to exactly what clients may do.
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;

-- Tables browser clients must never write (written by service role / security-definer functions only).
revoke insert, update, delete on plans, subscriptions, application_pages, test_runs, test_results,
  remediation_suggestions, remediation_changes, verification_runs, reports, usage_events, audit_logs
  from authenticated;
revoke insert, delete on defects from authenticated;
revoke insert, delete on organizations from authenticated;   -- created only via create_organization()
revoke insert, delete on users from authenticated;           -- created by the auth trigger

-- Integration ciphertext is never readable by browser roles.
revoke select on integrations from authenticated;
grant select (id, organization_id, project_id, provider, status, external_account, scopes, metadata, created_at, updated_at)
  on integrations to authenticated;
