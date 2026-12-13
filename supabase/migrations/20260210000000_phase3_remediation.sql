-- Phase 3 — Remediation: GitHub App link, AI root-cause + fix suggestion, human approval, PR, re-test.
-- Every privileged step goes through an RPC that checks role and plan, then queues a job for the worker.

-- ───────── Integrations are written by the worker only ─────────
-- Phase 1 let admins insert/update integration rows from the browser. A forged GitHub row (someone else's
-- installation id) could then be used by the worker, so browsers may now only read and disconnect.
revoke insert, update on integrations from authenticated, anon;
drop policy if exists integrations_admin on integrations;
create policy integrations_read on integrations for select to authenticated using (is_member(organization_id));
create policy integrations_delete on integrations for delete to authenticated
  using (has_role(organization_id, array['owner', 'admin']::org_role[]));
create unique index integrations_github_org_idx on integrations (organization_id, provider) where provider = 'github';

-- ───────── Remediation columns ─────────
alter table remediation_suggestions add column repo text;
alter table remediation_suggestions add column base_sha text;
alter table remediation_suggestions add column confidence text check (confidence in ('high', 'medium', 'low'));
alter table remediation_changes add column edits jsonb not null default '[]';   -- exact file contents to commit
alter table remediation_changes add column rejected_by uuid references users (id) on delete set null;
alter table remediation_changes add column error_message text;

-- ───────── Generic job queue (GitHub link, fix analysis, PR creation, fix re-test) ─────────
create table jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations (id) on delete cascade,
  kind text not null check (kind in ('github_link', 'analyze_defect', 'open_pr', 'verify_fix')),
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed')),
  subject_id uuid,                      -- defect / change id, depending on kind
  payload jsonb not null default '{}',  -- never shown to browsers (may hold a one-time OAuth code)
  error_message text,
  requested_by uuid references users (id) on delete set null,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index jobs_queue_idx on jobs (created_at) where status = 'queued';
create index jobs_subject_idx on jobs (subject_id, created_at desc);
alter table jobs enable row level security;
create policy jobs_read on jobs for select to authenticated using (is_member(organization_id));
revoke all on jobs from authenticated, anon;
grant select (id, organization_id, kind, status, subject_id, error_message, created_at, started_at, finished_at) on jobs to authenticated;
grant all on jobs to service_role;

create function claim_next_job() returns setof jobs
language plpgsql security definer set search_path = public as $$
begin
  update jobs set status = 'failed', finished_at = now(), error_message = coalesce(error_message, 'Worker stopped responding')
   where status = 'running' and started_at < now() - interval '20 minutes';
  return query
  update jobs j set status = 'running', started_at = now(), attempts = j.attempts + 1
   where j.id = (select id from jobs where status = 'queued' order by created_at for update skip locked limit 1)
  returning j.*;
end $$;
revoke all on function claim_next_job from public, anon, authenticated;
grant execute on function claim_next_job to service_role;

-- Wake the GitHub Actions worker for jobs too (function from the worker-dispatch migration; no-op without it).
do $$ begin
  if exists (select 1 from pg_proc where proname = 'wake_worker') then
    create trigger jobs_wake_worker after insert on jobs for each row execute function wake_worker();
  end if;
end $$;

-- Plan feature check shared by the RPCs below.
create function plan_allows(p_org uuid, p_feature text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (p.quotas ->> p_feature)::boolean from subscriptions s join plans p on p.key = s.plan_key
                    where s.organization_id = p_org), false)
$$;
revoke all on function plan_allows from public, anon;
grant execute on function plan_allows to authenticated, service_role;

-- ───────── RPC: finish connecting GitHub (after the App install redirect) ─────────
-- The browser only passes what GitHub gave it. The worker exchanges the one-time code and checks that this
-- GitHub user really has access to the installation before anything is linked.
create function request_github_link(p_org uuid, p_installation_id bigint, p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare jid uuid;
begin
  if not has_role(p_org, array['owner', 'admin']::org_role[]) then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if p_code is null or length(p_code) < 8 or length(p_code) > 200 then
    raise exception 'invalid code' using errcode = '22023';
  end if;
  insert into jobs (organization_id, kind, payload, requested_by)
  values (p_org, 'github_link', jsonb_build_object('installation_id', p_installation_id, 'code', p_code), auth.uid())
  returning id into jid;
  return jid;
end $$;
revoke all on function request_github_link from public, anon;
grant execute on function request_github_link to authenticated;

-- ───────── RPC: ask for root-cause analysis + a suggested fix ─────────
create function request_fix(p_defect uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare d defects%rowtype; jid uuid; repo text;
begin
  select * into d from defects where id = p_defect;
  if d.id is null or not can_write(d.organization_id) then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if not plan_allows(d.organization_id, 'fix_suggestions') then
    raise exception 'plan_feature: fix suggestions are not included in your plan' using errcode = 'P0001';
  end if;
  select github_repo into repo from projects where id = d.project_id;
  if repo is null then
    raise exception 'repo_not_linked: link a GitHub repository to this project first' using errcode = 'P0001';
  end if;
  if not exists (select 1 from integrations where organization_id = d.organization_id and provider = 'github' and status = 'active') then
    raise exception 'github_not_connected: connect GitHub in Settings first' using errcode = 'P0001';
  end if;
  if exists (select 1 from jobs where subject_id = p_defect and status in ('queued', 'running')) then
    raise exception 'job_in_progress: this defect is already being processed' using errcode = 'P0001';
  end if;
  insert into jobs (organization_id, kind, subject_id, requested_by)
  values (d.organization_id, 'analyze_defect', p_defect, auth.uid()) returning id into jid;
  insert into usage_events (organization_id, project_id, kind, quantity, metadata)
  values (d.organization_id, d.project_id, 'ai_analysis', 1, jsonb_build_object('defect_id', p_defect));
  insert into audit_logs (organization_id, actor_id, action, entity_type, entity_id, metadata)
  values (d.organization_id, auth.uid(), 'request.fix', 'defects', p_defect, jsonb_build_object('label', d.title));
  return jid;
end $$;
revoke all on function request_fix from public, anon;
grant execute on function request_fix to authenticated;

-- ───────── RPC: human approval gate ─────────
-- Only owners/admins may approve. Approval is what allows a branch + pull request to be created.
create function decide_change(p_change uuid, p_approve boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare c remediation_changes%rowtype; defect uuid; jid uuid;
begin
  select * into c from remediation_changes where id = p_change;
  if c.id is null or not has_role(c.organization_id, array['owner', 'admin']::org_role[]) then
    raise exception 'insufficient privilege: only workspace owners and admins can approve fixes' using errcode = '42501';
  end if;
  if c.status <> 'proposed' then
    raise exception 'change_not_pending: this change was already %', c.status using errcode = 'P0001';
  end if;
  select s.defect_id into defect from remediation_suggestions s where s.id = c.suggestion_id;
  if not p_approve then
    update remediation_changes set status = 'rejected', rejected_by = auth.uid() where id = p_change;
    update defects set status = 'investigating' where id = defect and status = 'fix_suggested';
    insert into audit_logs (organization_id, actor_id, action, entity_type, entity_id)
    values (c.organization_id, auth.uid(), 'reject.fix', 'remediation_changes', p_change);
    return null;
  end if;
  update remediation_changes set status = 'approved', approved_by = auth.uid(), approved_at = now() where id = p_change;
  insert into jobs (organization_id, kind, subject_id, requested_by)
  values (c.organization_id, 'open_pr', p_change, auth.uid()) returning id into jid;
  insert into audit_logs (organization_id, actor_id, action, entity_type, entity_id)
  values (c.organization_id, auth.uid(), 'approve.fix', 'remediation_changes', p_change);
  return jid;
end $$;
revoke all on function decide_change from public, anon;
grant execute on function decide_change to authenticated;

-- ───────── RPC: re-test a defect after its fix is merged and deployed ─────────
create function request_fix_verification(p_defect uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare d defects%rowtype; jid uuid;
begin
  select * into d from defects where id = p_defect;
  if d.id is null or not can_write(d.organization_id) then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if not plan_allows(d.organization_id, 'regression_verification') then
    raise exception 'plan_feature: fix verification is not included in your plan' using errcode = 'P0001';
  end if;
  if d.test_case_id is null then
    raise exception 'no_test: the test behind this defect was deleted' using errcode = 'P0001';
  end if;
  if exists (select 1 from jobs where subject_id = p_defect and status in ('queued', 'running')) then
    raise exception 'job_in_progress: this defect is already being processed' using errcode = 'P0001';
  end if;
  insert into jobs (organization_id, kind, subject_id, requested_by)
  values (d.organization_id, 'verify_fix', p_defect, auth.uid()) returning id into jid;
  update defects set status = 'verification_pending' where id = p_defect;
  return jid;
end $$;
revoke all on function request_fix_verification from public, anon;
grant execute on function request_fix_verification to authenticated;
