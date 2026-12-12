-- Tenant-isolation and integrity tests. Run after migrations:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls_isolation.sql
-- Requires a superuser connection. Everything is rolled back at the end.
begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@example.com'),
  ('00000000-0000-0000-0000-00000000000b', 'b@example.com');

create function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', uid, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.as_admin() returns void language plpgsql as $$
begin execute 'reset role'; end $$;

-- A and B each create a workspace
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
create temp table ctx (k text primary key, v uuid);
grant all on ctx to authenticated;
insert into ctx select 'org_a', create_organization('Agency A', '2-5', '{react}', '{cursor}', 3);
insert into projects (organization_id, name, owner_id)
  select v, 'A Project', auth.uid() from ctx where k = 'org_a';

select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
insert into ctx select 'org_b', create_organization('Agency B', '6-10', '{vue}', '{bolt}', 1);

do $$
declare n int; org_a uuid; org_b uuid;
begin
  select v into org_a from ctx where k = 'org_a';
  select v into org_b from ctx where k = 'org_b';

  -- 1. B cannot read A's data
  select count(*) into n from projects where organization_id = org_a;
  assert n = 0, 'B can read A projects';
  select count(*) into n from organizations where id = org_a;
  assert n = 0, 'B can read A organization';
  select count(*) into n from audit_logs where organization_id = org_a;
  assert n = 0, 'B can read A audit logs';

  -- 2. B cannot write into A's organization
  begin
    insert into projects (organization_id, name) values (org_a, 'Injected');
    assert false, 'B inserted into A';
  exception when insufficient_privilege or check_violation then null; end;
  begin
    insert into organization_members (organization_id, user_id, role)
      values (org_a, '00000000-0000-0000-0000-00000000000b', 'owner');
    assert false, 'B joined A as owner';
  exception when insufficient_privilege or check_violation then null; end;

  -- 3. Free plan allows exactly one project
  insert into projects (organization_id, name) values (org_b, 'B Project 1');
  begin
    insert into projects (organization_id, name) values (org_b, 'B Project 2');
    assert false, 'quota not enforced';
  exception when sqlstate 'P0001' then null; end;

  -- 4. Integration ciphertext is not selectable from the browser role
  begin
    perform encrypted_credentials from integrations;
    assert false, 'ciphertext readable';
  exception when insufficient_privilege then null; end;

  -- 5. Audit log is append-only for clients
  begin
    delete from audit_logs;
    assert false, 'audit delete allowed';
  exception when insufficient_privilege then null; end;
  select count(*) into n from audit_logs where organization_id = org_b;
  assert n >= 2, 'audit entries missing';

  -- 6. Dashboard stats only see own tenant
  assert (dashboard_stats(org_a) ->> 'projects')::int = 0, 'stats leaked';
  assert (dashboard_stats(org_b) ->> 'projects')::int = 1, 'stats wrong';
end $$;

-- 7. Defect cannot be verified without a passing verification run (service-role path)
select pg_temp.as_admin();
do $$
declare org_b uuid; proj uuid; d uuid;
begin
  select v into org_b from ctx where k = 'org_b';
  select id into proj from projects where organization_id = org_b limit 1;
  insert into defects (organization_id, project_id, title) values (org_b, proj, 'Broken link') returning id into d;
  begin
    update defects set status = 'verified' where id = d;
    assert false, 'verified without verification run';
  exception when raise_exception then null; end;
  insert into verification_runs (organization_id, defect_id, outcome) values (org_b, d, 'inconclusive');
  begin
    update defects set status = 'verified' where id = d;
    assert false, 'verified on inconclusive run';
  exception when raise_exception then null; end;
  insert into verification_runs (organization_id, defect_id, outcome) values (org_b, d, 'verified');
  update defects set status = 'verified' where id = d;
end $$;

rollback;
\echo 'RLS isolation tests passed'
