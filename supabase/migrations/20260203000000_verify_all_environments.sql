-- Phase 2.1: ownership verification is required for every environment, not just ones labelled 'production'.
-- Verification is shared per organization + origin (scheme://host[:port]).

create function url_origin(u text) returns text language sql immutable as $$
  select lower(substring(u from '^(https?://[^/?#]+)'))
$$;

create function environment_origin_verified(p_org uuid, p_url text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from project_environments
                  where organization_id = p_org and verified_at is not null and url_origin(base_url) = url_origin(p_url))
$$;
revoke all on function environment_origin_verified from public, anon;
grant execute on function environment_origin_verified to authenticated, service_role;

create or replace function request_run(p_environment uuid, p_kind text default 'full') returns uuid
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
  -- Every public URL needs proven ownership, whatever its label (a 'staging' label must not bypass this).
  -- Verifying one environment covers every environment of the same organization on the same origin.
  if not environment_origin_verified(env.organization_id, env.base_url) then
    raise exception 'environment_unverified: verify ownership of % before scanning it', env.base_url using errcode = 'P0001';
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
