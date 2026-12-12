-- Optional: wake the GitHub Actions worker the moment a run or verification is requested.
-- Uses Supabase's pg_net extension and a GitHub token kept in Supabase Vault (secret name: github_dispatch_token).
-- Does nothing (and never blocks a request) if pg_net, Vault, or the secrets are missing, e.g. when the worker runs
-- on Railway/Render instead. Vault secrets used:
--   github_dispatch_token : fine-grained GitHub token, this repo only, permission "Contents: Read and write"
--   github_dispatch_repo  : owner/repo, e.g. naveedam/ai-qa-saas

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
end $$;

create function wake_worker() returns trigger language plpgsql security definer set search_path = public as $$
declare tok text; repo text;
begin
  if to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then return null; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1' into tok using 'github_dispatch_token';
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1' into repo using 'github_dispatch_repo';
  if tok is null or repo is null then return null; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3)'
    using 'https://api.github.com/repos/' || repo || '/dispatches',
          jsonb_build_object('event_type', 'qa-run'),
          jsonb_build_object('Authorization', 'Bearer ' || tok, 'Accept', 'application/vnd.github+json',
                             'User-Agent', 'qa-pilot', 'Content-Type', 'application/json');
  return null;
exception when others then
  return null;   -- waking the worker is best-effort; the 6-hourly sweep picks up anything missed
end $$;
revoke all on function wake_worker from public, anon, authenticated;

create trigger test_runs_wake_worker after insert on test_runs
  for each row when (new.status = 'queued') execute function wake_worker();
create trigger environments_wake_worker after update of verification_requested_at on project_environments
  for each row when (new.verification_requested_at is not null) execute function wake_worker();
