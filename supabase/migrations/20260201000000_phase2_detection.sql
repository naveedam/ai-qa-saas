-- Phase 2 — Detection: run requests, worker queue, domain-ownership verification.
-- Runs are requested only through request_run() (quota + ownership checks in one transaction)
-- and claimed by the worker (service role) through claim_next_run() using SKIP LOCKED.

-- ───────── Columns ─────────
alter table project_environments add column verification_requested_at timestamptz;
alter table project_environments add column verification_error text;

alter table test_runs add column heartbeat_at timestamptz;
alter table test_runs add column attempts integer not null default 0;
alter table test_runs add column summary jsonb not null default '{}';
-- Generated tests carry a severity (used for defects) and a stable key so regeneration updates instead of duplicating.
alter table test_cases add column severity defect_severity not null default 'medium';
alter table test_cases add column generator_key text;
alter table test_cases add constraint test_cases_generator_key_key unique (project_id, generator_key);  -- NULLs (custom tests) never collide

create index test_runs_queue_idx on test_runs (created_at) where status = 'queued';

-- ───────── Environment ownership fields are server-controlled ─────────
-- Phase 1 let members update project_environments freely, which included verified_at. Close that:
-- browser sessions can never set verification state, and changing the URL resets it.
create function guard_environment_verification() returns trigger language plpgsql set search_path = public as $$
begin
  -- Only direct browser writes are constrained; the worker (service_role) and security-definer RPCs pass.
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'INSERT' then
    new.verified_at := null;
    new.verification_requested_at := null;
    new.verification_error := null;
    new.verification_token := replace(gen_random_uuid()::text, '-', '');
  else
    if new.base_url is distinct from old.base_url then
      new.verified_at := null;
      new.verification_requested_at := null;
      new.verification_error := null;
    else
      new.verified_at := old.verified_at;
      new.verification_requested_at := old.verification_requested_at;
      new.verification_error := old.verification_error;
    end if;
    new.verification_token := old.verification_token;
  end if;
  return new;
end $$;
create trigger environments_guard_verification before insert or update on project_environments
  for each row execute function guard_environment_verification();

-- ───────── RPC: request domain-ownership verification ─────────
create function request_environment_verification(p_environment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare org uuid;
begin
  select organization_id into org from project_environments where id = p_environment;
  if org is null or not can_write(org) then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  update project_environments
     set verification_requested_at = now(), verification_error = null
   where id = p_environment;
end $$;
revoke all on function request_environment_verification from public, anon;
grant execute on function request_environment_verification to authenticated;

-- ───────── RPC: request a run (quota + ownership enforced here) ─────────
create function request_run(p_environment uuid, p_kind text default 'full') returns uuid
language plpgsql security definer set search_path = public as $$
declare
  env project_environments%rowtype;
  lim integer; used integer; period_start timestamptz; run_id uuid;
begin
  if p_kind not in ('discovery', 'full') then
    raise exception 'invalid run kind' using errcode = '22023';
  end if;
  select * into env from project_environments where id = p_environment;
  if env.id is null or not can_write(env.organization_id) then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if exists (select 1 from projects where id = env.project_id and archived_at is not null) then
    raise exception 'project_archived' using errcode = 'P0001';
  end if;
  if env.kind = 'production' and env.verified_at is null then
    raise exception 'environment_unverified: verify ownership of % before scanning production', env.base_url using errcode = 'P0001';
  end if;

  -- Serialize quota checks per organization.
  perform pg_advisory_xact_lock(hashtext('run_quota:' || env.organization_id::text));

  if exists (select 1 from test_runs where project_id = env.project_id and status in ('queued', 'running')) then
    raise exception 'run_in_progress: a run is already queued or running for this project' using errcode = 'P0001';
  end if;

  select (p.quotas ->> 'monthly_test_runs')::int, s.current_period_start into lim, period_start
    from subscriptions s join plans p on p.key = s.plan_key where s.organization_id = env.organization_id;
  if lim is null then select (quotas ->> 'monthly_test_runs')::int into lim from plans where key = 'free'; end if;
  period_start := coalesce(period_start, date_trunc('month', now()));
  select coalesce(sum(quantity), 0) into used from usage_events
   where organization_id = env.organization_id and kind = 'test_run' and occurred_at >= period_start;
  if used >= lim then
    raise exception 'plan_limit_reached: your plan allows % test run(s) per month', lim using errcode = 'P0001';
  end if;

  insert into test_runs (organization_id, project_id, environment_id, kind, status, requested_by)
  values (env.organization_id, env.project_id, env.id, p_kind, 'queued', auth.uid())
  returning id into run_id;

  insert into usage_events (organization_id, project_id, kind, quantity, metadata)
  values (env.organization_id, env.project_id, 'test_run', 1, jsonb_build_object('run_id', run_id, 'kind', p_kind));

  insert into audit_logs (organization_id, actor_id, action, entity_type, entity_id, metadata)
  values (env.organization_id, auth.uid(), 'request.test_run', 'test_runs', run_id,
          jsonb_build_object('kind', p_kind, 'label', env.base_url));
  return run_id;
end $$;
revoke all on function request_run from public, anon;
grant execute on function request_run to authenticated;

-- ───────── RPC: cancel a queued run ─────────
create function cancel_run(p_run uuid) returns void
language plpgsql security definer set search_path = public as $$
declare org uuid;
begin
  select organization_id into org from test_runs where id = p_run;
  if org is null or not can_write(org) then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  update test_runs set status = 'cancelled', finished_at = now()
   where id = p_run and status in ('queued', 'running');
end $$;
revoke all on function cancel_run from public, anon;
grant execute on function cancel_run to authenticated;

-- ───────── Worker-only functions (service role) ─────────
create function claim_next_run() returns setof test_runs
language plpgsql security definer set search_path = public as $$
begin
  -- Recover runs whose worker died: no heartbeat for 15 minutes.
  update test_runs set status = 'failed', finished_at = now(),
         error_message = coalesce(error_message, 'Worker stopped responding')
   where status = 'running' and coalesce(heartbeat_at, started_at) < now() - interval '15 minutes';

  return query
  update test_runs r set status = 'running', started_at = now(), heartbeat_at = now(), attempts = r.attempts + 1
   where r.id = (select id from test_runs where status = 'queued' order by created_at for update skip locked limit 1)
  returning r.*;
end $$;

create function claim_next_verification() returns setof project_environments
language plpgsql security definer set search_path = public as $$
begin
  return query
  update project_environments e set verification_requested_at = null
   where e.id = (select id from project_environments
                  where verification_requested_at is not null
                  order by verification_requested_at for update skip locked limit 1)
  returning e.*;
end $$;

revoke all on function claim_next_run from public, anon, authenticated;
revoke all on function claim_next_verification from public, anon, authenticated;
grant execute on function claim_next_run, claim_next_verification to service_role;

-- Storage: the worker uploads screenshots under <organization_id>/runs/<run_id>/...; reads stay member-only
-- (policy from migration 2).
