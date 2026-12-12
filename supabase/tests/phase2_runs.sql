-- Phase 2 tests: run requests, quotas, environment verification, worker queue. Rolled back at the end.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase2_runs.sql
begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'c@example.com'),
  ('00000000-0000-0000-0000-0000000000d1', 'd@example.com');

create function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', uid, true);
  execute 'set local role authenticated';
end $$;

create temp table ctx (k text primary key, v uuid);
grant all on ctx to authenticated;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
insert into ctx select 'org', create_organization('Agency C', '1', '{react}', '{}', 1);
insert into projects (organization_id, name) select v, 'C Project' from ctx where k = 'org';
insert into ctx select 'proj', id from projects where name = 'C Project';

do $$
declare org uuid; proj uuid; staging uuid; prod uuid; run uuid; n int; ts timestamptz;
begin
  select v into org from ctx where k = 'org';
  select v into proj from ctx where k = 'proj';

  -- Browser cannot self-verify an environment on insert or update.
  insert into project_environments (organization_id, project_id, kind, base_url, verified_at)
    values (org, proj, 'production', 'https://client.example.com', now()) returning id into prod;
  select verified_at into ts from project_environments where id = prod;
  assert ts is null, 'client set verified_at on insert';
  update project_environments set verified_at = now() where id = prod;
  select verified_at into ts from project_environments where id = prod;
  assert ts is null, 'client set verified_at on update';

  -- Production scans require ownership verification.
  begin
    perform request_run(prod, 'full');
    assert false, 'unverified production run allowed';
  exception when sqlstate 'P0001' then null; end;

  -- Verification request goes through the RPC.
  perform request_environment_verification(prod);
  select verification_requested_at into ts from project_environments where id = prod;
  assert ts is not null, 'verification request not recorded';

  -- A 'staging' label does not bypass verification.
  insert into project_environments (organization_id, project_id, kind, base_url)
    values (org, proj, 'staging', 'https://staging.example.com') returning id into staging;
  begin
    perform request_run(staging, 'discovery');
    assert false, 'unverified staging run allowed';
  exception when sqlstate 'P0001' then null; end;
  -- Verification (done by the worker) on one environment covers all environments on that origin.
  reset role;
  update project_environments set verified_at = now() where id = staging;
  set local role authenticated;
  run := request_run(staging, 'discovery');
  assert run is not null, 'run not created';
  select count(*) into n from usage_events where organization_id = org and kind = 'test_run';
  assert n = 1, 'usage not metered';
  begin
    perform request_run(staging, 'full');
    assert false, 'concurrent run allowed';
  exception when sqlstate 'P0001' then null; end;

  -- Browser cannot claim runs or write run rows.
  begin
    perform claim_next_run();
    assert false, 'browser claimed a run';
  exception when insufficient_privilege then null; end;
  begin
    update test_runs set status = 'completed' where id = run;
    assert false, 'browser updated a run';
  exception when insufficient_privilege then null; end;

  perform cancel_run(run);
end $$;

-- Another tenant cannot request runs on C's environments.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
do $$
declare env uuid;
begin
  reset role;
  select id into env from project_environments where kind = 'staging' and base_url = 'https://staging.example.com';
  set local role authenticated;
  begin
    perform request_run(env, 'full');
    assert false, 'cross-tenant run request allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform request_environment_verification(env);
    assert false, 'cross-tenant verification request allowed';
  exception when insufficient_privilege then null; end;
end $$;

-- Monthly run quota (free plan = 10) and the worker queue.
reset role;
do $$
declare org uuid; env uuid; r record; i int;
begin
  select v into org from ctx where k = 'org';
  select id into env from project_environments where kind = 'staging' and base_url = 'https://staging.example.com';
  insert into usage_events (organization_id, kind, quantity) values (org, 'test_run', 9);  -- 1 + 9 = 10 used
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);
  set local role authenticated;
  begin
    perform request_run(env, 'full');
    assert false, 'monthly quota not enforced';
  exception when sqlstate 'P0001' then null; end;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);

  -- Worker claims queued runs exactly once.
  delete from usage_events where organization_id = org and quantity = 9;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);
  set local role authenticated;
  perform request_run(env, 'full');
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  set local role service_role;
  select * into r from claim_next_run();
  assert r.status = 'running' and r.attempts = 1, 'claim failed';
  select count(*) into i from claim_next_run();
  assert i = 0, 'run claimed twice';
  select count(*) into i from claim_next_verification();
  assert i = 1, 'verification not claimable';
  reset role;
end $$;

rollback;
\echo 'phase2_runs: all assertions passed'
