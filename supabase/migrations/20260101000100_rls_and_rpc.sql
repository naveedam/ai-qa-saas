-- Row Level Security, privileged RPCs, grants and storage policies.

-- ───────── Enable RLS everywhere ─────────
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- Plans are readable by any signed-in user; writes are service-role only.
create policy plans_read on plans for select to authenticated using (true);

-- Users: own row plus people in your organizations.
create policy users_read on users for select to authenticated using (id = auth.uid() or shares_org_with(id));
create policy users_update_self on users for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- Organizations
create policy orgs_read on organizations for select to authenticated using (is_member(id));
create policy orgs_update on organizations for update to authenticated
  using (has_role(id, array['owner', 'admin']::org_role[]))
  with check (has_role(id, array['owner', 'admin']::org_role[]));
-- (no insert policy: organizations are created only through create_organization())

-- Members
create policy members_read on organization_members for select to authenticated using (is_member(organization_id));
create policy members_insert on organization_members for insert to authenticated
  with check (has_role(organization_id, array['owner', 'admin']::org_role[])
              and (role <> 'owner' or has_role(organization_id, array['owner']::org_role[])));
create policy members_update on organization_members for update to authenticated
  using (has_role(organization_id, array['owner', 'admin']::org_role[]))
  with check (role <> 'owner' or has_role(organization_id, array['owner']::org_role[]));
create policy members_delete on organization_members for delete to authenticated
  using (has_role(organization_id, array['owner', 'admin']::org_role[]) and role <> 'owner');

-- Read access for every tenant table: members of the organization only.
do $$
declare t text;
begin
  foreach t in array array['subscriptions', 'projects', 'project_environments', 'application_pages', 'test_suites',
    'test_cases', 'test_runs', 'test_results', 'defects', 'remediation_suggestions', 'remediation_changes',
    'verification_runs', 'reports', 'usage_events', 'audit_logs']
  loop
    execute format('create policy %I on %I for select to authenticated using (is_member(organization_id))', t || '_read', t);
  end loop;

  -- Writes by non-viewer members (everything else is written by the API/worker with the service role).
  foreach t in array array['projects', 'project_environments', 'test_suites', 'test_cases']
  loop
    execute format('create policy %I on %I for insert to authenticated with check (can_write(organization_id))', t || '_insert', t);
    execute format('create policy %I on %I for update to authenticated using (can_write(organization_id)) with check (can_write(organization_id))', t || '_update', t);
    execute format('create policy %I on %I for delete to authenticated using (can_write(organization_id))', t || '_delete', t);
  end loop;
end $$;

-- Defects: members can triage (status, assignee); creation comes from the worker.
create policy defects_update on defects for update to authenticated
  using (can_write(organization_id)) with check (can_write(organization_id));

-- Integrations: admins only, and ciphertext is never selectable from the browser.
create policy integrations_admin on integrations for all to authenticated
  using (has_role(organization_id, array['owner', 'admin']::org_role[]))
  with check (has_role(organization_id, array['owner', 'admin']::org_role[]));
revoke select on integrations from authenticated, anon;
grant select (id, organization_id, project_id, provider, status, external_account, scopes, metadata, created_at, updated_at)
  on integrations to authenticated;

-- Defence in depth: tables that browser clients must never write get their DML privileges revoked outright,
-- so an accidental policy can never open them up. Only the service role (API/worker) and security-definer
-- functions write these. audit_logs and usage_events are therefore append-only for end users.
revoke insert, update, delete on plans, subscriptions, application_pages, test_runs, test_results,
  remediation_suggestions, remediation_changes, verification_runs, reports, usage_events, audit_logs
  from authenticated, anon;
revoke insert, delete on defects from authenticated, anon;
revoke insert, update, delete on organizations from anon;

-- ───────── RPC: create organization (atomic onboarding) ─────────
create function create_organization(
  p_name text, p_team_size text, p_technologies text[], p_ai_tools text[], p_active_projects integer
) returns uuid language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); org_id uuid; base text; candidate text; n integer := 0;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if char_length(trim(p_name)) < 2 then raise exception 'Agency name is too short'; end if;
  if (select count(*) from organization_members where user_id = uid and role = 'owner') >= 3 then
    raise exception 'workspace_limit_reached';
  end if;

  base := coalesce(nullif(regexp_replace(lower(trim(p_name)), '[^a-z0-9]+', '-', 'g'), ''), 'agency');
  base := trim(both '-' from base);
  candidate := base;
  while exists (select 1 from organizations where slug = candidate) loop
    n := n + 1; candidate := base || '-' || n;
  end loop;

  insert into organizations (name, slug, team_size, technologies, ai_tools, active_client_projects, created_by)
  values (trim(p_name), candidate, p_team_size, coalesce(p_technologies, '{}'), coalesce(p_ai_tools, '{}'), p_active_projects, uid)
  returning id into org_id;

  insert into organization_members (organization_id, user_id, role) values (org_id, uid, 'owner');
  insert into subscriptions (organization_id, plan_key) values (org_id, 'free');
  insert into audit_logs (organization_id, actor_id, action, entity_type, entity_id, metadata)
  values (org_id, uid, 'create.organizations', 'organizations', org_id, jsonb_build_object('label', trim(p_name)));
  return org_id;
end $$;
revoke all on function create_organization from public, anon;
grant execute on function create_organization to authenticated;

-- ───────── RPC: dashboard stats (security invoker: RLS applies) ─────────
create function dashboard_stats(p_org uuid) returns jsonb language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'projects', (select count(*) from projects where organization_id = p_org and archived_at is null),
    'runs_this_month', (select count(*) from test_runs where organization_id = p_org and created_at >= date_trunc('month', now())),
    'passed', (select count(*) from test_results where organization_id = p_org and status = 'passed' and created_at >= date_trunc('month', now())),
    'failed', (select count(*) from test_results where organization_id = p_org and status = 'failed' and created_at >= date_trunc('month', now())),
    'open_defects', (select count(*) from defects where organization_id = p_org and status not in ('verified', 'dismissed')),
    'verified_fixes', (select count(*) from defects where organization_id = p_org and status = 'verified'),
    'project_status', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name,
        'last_run_status', lr.status, 'last_run_at', lr.created_at,
        'passed', coalesce(lr.passed_count, 0), 'failed', coalesce(lr.failed_count, 0),
        'open_defects', (select count(*) from defects d where d.project_id = p.id and d.status not in ('verified', 'dismissed'))
      ) order by p.name)
      from projects p
      left join lateral (select * from test_runs r where r.project_id = p.id order by r.created_at desc limit 1) lr on true
      where p.organization_id = p_org and p.archived_at is null), '[]'::jsonb)
  )
$$;
grant execute on function dashboard_stats to authenticated;

-- ───────── Storage: private bucket, objects namespaced by organization id ─────────
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public) values ('artifacts', 'artifacts', false) on conflict (id) do nothing;
    execute $p$create policy artifacts_read on storage.objects for select to authenticated
      using (bucket_id = 'artifacts' and public.is_member(((storage.foldername(name))[1])::uuid))$p$;
  end if;
end $$;
