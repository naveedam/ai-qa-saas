-- Phase 3 tests: GitHub link, fix request gating, approval gate, integrations lockdown. Rolled back.
begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'e@example.com'),
  ('00000000-0000-0000-0000-0000000000e2', 'e2@example.com');
create function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, true); execute 'set local role authenticated'; end $$;
create temp table ctx (k text primary key, v uuid);
grant all on ctx to authenticated;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
insert into ctx select 'org', create_organization('Agency E', '1', '{react}', '{}', 1);
insert into projects (organization_id, name) select v, 'E Project' from ctx where k = 'org';
insert into ctx select 'proj', id from projects where name = 'E Project';

do $$
declare org uuid; proj uuid; d uuid; s uuid; c uuid; n int;
begin
  select v into org from ctx where k = 'org';
  select v into proj from ctx where k = 'proj';

  -- Browsers cannot forge a GitHub integration.
  begin
    insert into integrations (organization_id, provider, status, metadata) values (org, 'github', 'active', '{"installation_id": 1}');
    assert false, 'browser inserted an integration';
  exception when insufficient_privilege then null; end;

  -- GitHub link request is queued as a job (admins/owners only).
  perform request_github_link(org, 12345, 'abcdefgh1234');
  select count(*) into n from jobs where organization_id = org and kind = 'github_link';
  assert n = 1, 'link job not queued';

  -- Setup as service: a defect, a suggestion, a proposed change.
  reset role;
  insert into defects (organization_id, project_id, title) values (org, proj, 'Broken link') returning id into d;
  insert into remediation_suggestions (organization_id, defect_id, explanation) values (org, d, 'x') returning id into s;
  insert into remediation_changes (organization_id, suggestion_id, diff) values (org, s, '--- a') returning id into c;
  set local role authenticated;

  -- Free plan: no fix suggestions.
  begin
    perform request_fix(d);
    assert false, 'free plan allowed fix request';
  exception when sqlstate 'P0001' then null; end;

  -- Browser cannot fake approval directly.
  begin
    update remediation_changes set status = 'approved' where id = c;
    assert false, 'browser updated a change';
  exception when insufficient_privilege then null; end;

  -- Paid plan + repo + integration: request_fix queues a job.
  reset role;
  update subscriptions set plan_key = 'agency_starter' where organization_id = org;
  update projects set github_repo = 'acme/site' where id = proj;
  insert into integrations (organization_id, provider, status, metadata) values (org, 'github', 'active', '{"installation_id": 1}');
  set local role authenticated;
  perform request_fix(d);
  begin
    perform request_fix(d);
    assert false, 'duplicate fix job allowed';
  exception when sqlstate 'P0001' then null; end;

  -- Approval queues a PR job and records the approver.
  perform decide_change(c, true);
  reset role;
  assert (select approved_by is not null and status = 'approved' from remediation_changes where id = c), 'approval not recorded';
  assert (select count(*) from jobs where kind = 'open_pr' and subject_id = c) = 1, 'pr job not queued';
  set local role authenticated;
  begin
    perform decide_change(c, true);
    assert false, 'double approval allowed';
  exception when sqlstate 'P0001' then null; end;
end $$;

-- Members (non-admin) cannot approve; other tenants cannot request anything.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
do $$
declare d uuid; c uuid;
begin
  reset role;
  select id into d from defects where title = 'Broken link';
  select id into c from remediation_changes limit 1;
  set local role authenticated;
  begin perform request_fix(d); assert false, 'cross-tenant fix'; exception when insufficient_privilege then null; end;
  begin perform decide_change(c, false); assert false, 'cross-tenant approval'; exception when insufficient_privilege then null; end;
end $$;

-- Browser never sees job payloads (one-time OAuth codes).
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
do $$ begin
  perform payload from jobs limit 1;
  assert false, 'payload readable';
exception when insufficient_privilege then null; end $$;

rollback;
\echo 'phase3_remediation: all assertions passed'
