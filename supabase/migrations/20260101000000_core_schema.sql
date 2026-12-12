-- Core multi-tenant schema. Tenant key: organization_id on every tenant table.
-- Portable Postgres; the only Supabase-specific pieces are auth.uid() and auth.users.

-- ───────── Enums ─────────
create type org_role as enum ('owner', 'admin', 'member', 'viewer');
create type environment_kind as enum ('development', 'staging', 'production');
create type run_status as enum ('queued', 'running', 'completed', 'failed', 'cancelled');
create type test_status as enum ('passed', 'failed', 'blocked', 'inconclusive', 'skipped');
create type defect_severity as enum ('critical', 'high', 'medium', 'low');
create type defect_status as enum ('new', 'investigating', 'fix_suggested', 'fix_submitted',
  'verification_pending', 'verified', 'reopened', 'dismissed');
create type defect_confidence as enum ('confirmed', 'suspected');
create type verification_outcome as enum ('verified', 'unresolved', 'inconclusive');

-- ───────── Helpers ─────────
create function set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- ───────── Identity ─────────
create table users (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into users (id, email, full_name)
  values (new.id, new.email, new.raw_user_meta_data ->> 'full_name')
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- ───────── Plans (config, not tenant data) ─────────
create table plans (
  key text primary key,
  name text not null,
  price_cents integer not null default 0,
  quotas jsonb not null,
  is_public boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into plans (key, name, price_cents, quotas, is_public, sort_order) values
  ('free', 'Free', 0,
   '{"max_projects":1,"monthly_test_runs":10,"ai_analysis":"limited","fix_suggestions":false,"regression_verification":false,"report_export":false,"team_access":false}', true, 1),
  ('agency_starter', 'Agency Starter', 1900,
   '{"max_projects":3,"monthly_test_runs":50,"ai_analysis":"full","fix_suggestions":true,"regression_verification":true,"report_export":true,"team_access":false}', true, 2),
  ('agency_plus', 'Agency Plus', 4900,
   '{"max_projects":10,"monthly_test_runs":200,"ai_analysis":"full","fix_suggestions":true,"regression_verification":true,"report_export":true,"team_access":true}', false, 3);

-- ───────── Tenancy ─────────
create table organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  slug text not null unique,
  team_size text,
  technologies text[] not null default '{}',
  ai_tools text[] not null default '{}',
  active_client_projects integer check (active_client_projects >= 0),
  retention_days integer not null default 90 check (retention_days between 7 and 730),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table organization_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  role org_role not null default 'member',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id)
);
create index on organization_members (user_id);

create table subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null unique references organizations (id) on delete cascade,
  plan_key text not null references plans (key),
  status text not null default 'active',
  stripe_customer_id text,
  stripe_subscription_id text,
  current_period_start timestamptz not null default date_trunc('month', now()),
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- RLS helpers (security definer so they can read members without recursing into RLS)
create function is_member(org uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from organization_members where organization_id = org and user_id = auth.uid())
$$;
create function has_role(org uuid, roles org_role[]) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from organization_members where organization_id = org and user_id = auth.uid() and role = any (roles))
$$;
create function can_write(org uuid) returns boolean language sql stable security definer set search_path = public as $$
  select has_role(org, array['owner', 'admin', 'member']::org_role[])
$$;
create function shares_org_with(other uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from organization_members a join organization_members b on a.organization_id = b.organization_id
    where a.user_id = auth.uid() and b.user_id = other)
$$;

-- ───────── Projects ─────────
create table projects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations (id) on delete cascade,
  name text not null check (char_length(name) between 2 and 80),
  description text check (char_length(description) <= 500),
  owner_id uuid references users (id) on delete set null,
  technology_stack text[] not null default '{}',
  github_repo text check (github_repo ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id)
);
create index on projects (organization_id, created_at desc);

create table project_environments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  kind environment_kind not null,
  base_url text not null check (base_url ~ '^https?://[^@\s]+$'),  -- no embedded credentials
  is_primary boolean not null default false,
  verified_at timestamptz,
  verification_token text not null default replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references projects (id, organization_id) on delete cascade,
  unique (id, organization_id),
  unique (project_id, kind, base_url)
);
create index on project_environments (project_id);

create table integrations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations (id) on delete cascade,
  project_id uuid,
  provider text not null,
  status text not null default 'pending',
  external_account text,
  scopes text[] not null default '{}',
  encrypted_credentials text,           -- AES-256-GCM ciphertext; never readable by browser clients
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references projects (id, organization_id) on delete cascade
);
create index on integrations (organization_id, provider);

-- ───────── Detection ─────────
create table application_pages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  environment_id uuid,
  discovery_run_id uuid,
  url text not null,
  title text,
  status_code integer,
  screenshot_path text,
  links jsonb not null default '[]',
  forms jsonb not null default '[]',
  elements jsonb not null default '[]',
  discovered_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references projects (id, organization_id) on delete cascade,
  foreign key (environment_id, organization_id) references project_environments (id, organization_id) on delete set null (environment_id)
);
create index on application_pages (project_id, discovered_at desc);

create table test_suites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  name text not null,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references projects (id, organization_id) on delete cascade,
  unique (id, organization_id)
);
create index on test_suites (project_id);

create table test_cases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  suite_id uuid,
  page_id uuid references application_pages (id) on delete set null,
  title text not null,
  description text,
  steps jsonb not null default '[]',    -- structured step list executed by a fixed interpreter
  expected_outcome text not null,
  enabled boolean not null default true,
  source text not null default 'ai' check (source in ('ai', 'custom')),
  custom_instructions text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references projects (id, organization_id) on delete cascade,
  foreign key (suite_id, organization_id) references test_suites (id, organization_id) on delete set null (suite_id),
  unique (id, organization_id)
);
create index on test_cases (project_id, enabled);

create table test_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  environment_id uuid,
  suite_id uuid,
  kind text not null default 'manual' check (kind in ('discovery', 'manual', 'full', 'verification')),
  status run_status not null default 'queued',
  browser text not null default 'chromium',
  requested_by uuid references users (id) on delete set null,
  started_at timestamptz,
  finished_at timestamptz,
  total_tests integer not null default 0,
  passed_count integer not null default 0,
  failed_count integer not null default 0,
  blocked_count integer not null default 0,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references projects (id, organization_id) on delete cascade,
  unique (id, organization_id)
);
create index on test_runs (organization_id, created_at desc);
create index on test_runs (project_id, created_at desc);

create table test_results (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  test_run_id uuid not null,
  test_case_id uuid not null,
  status test_status not null,
  duration_ms integer,
  error_message text,
  console_errors jsonb not null default '[]',
  failed_requests jsonb not null default '[]',
  screenshots jsonb not null default '[]',
  trace_path text,
  repro_steps jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (test_run_id, organization_id) references test_runs (id, organization_id) on delete cascade,
  foreign key (test_case_id, organization_id) references test_cases (id, organization_id) on delete cascade,
  unique (id, organization_id)
);
create index on test_results (test_run_id);
create index on test_results (test_case_id, created_at desc);
create index on test_results (organization_id, status, created_at desc);

-- ───────── Defects & remediation ─────────
create table defects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  test_case_id uuid,
  test_result_id uuid,
  title text not null,
  description text,
  severity defect_severity not null default 'medium',
  status defect_status not null default 'new',
  confidence defect_confidence not null default 'suspected',
  affected_page text,
  repro_steps jsonb not null default '[]',
  evidence jsonb not null default '{}',
  screenshot_path text,
  suspected_root_cause text,
  assigned_to uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references projects (id, organization_id) on delete cascade,
  foreign key (test_case_id, organization_id) references test_cases (id, organization_id) on delete set null (test_case_id),
  foreign key (test_result_id, organization_id) references test_results (id, organization_id) on delete set null (test_result_id),
  unique (id, organization_id)
);
create index on defects (project_id, status);
create index on defects (organization_id, status, created_at desc);

create table remediation_suggestions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  defect_id uuid not null,
  explanation text not null,
  suspected_files jsonb not null default '[]',
  model text,
  prompt_version text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (defect_id, organization_id) references defects (id, organization_id) on delete cascade,
  unique (id, organization_id)
);
create index on remediation_suggestions (defect_id);

create table remediation_changes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  suggestion_id uuid not null,
  diff text not null,
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'submitted', 'rejected')),
  branch_name text,
  pr_url text,
  approved_by uuid references users (id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (suggestion_id, organization_id) references remediation_suggestions (id, organization_id) on delete cascade,
  unique (id, organization_id),
  -- a branch/PR may only exist after explicit human approval
  check ((branch_name is null and pr_url is null) or (approved_by is not null and approved_at is not null))
);
create index on remediation_changes (suggestion_id);

create table verification_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  defect_id uuid not null,
  change_id uuid,
  test_run_id uuid,
  before_result_id uuid,
  after_result_id uuid,
  outcome verification_outcome not null,
  completed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (defect_id, organization_id) references defects (id, organization_id) on delete cascade,
  foreign key (change_id, organization_id) references remediation_changes (id, organization_id) on delete set null (change_id),
  foreign key (test_run_id, organization_id) references test_runs (id, organization_id) on delete set null (test_run_id)
);
create index on verification_runs (defect_id, outcome);

-- A defect can only become 'verified' when a passing verification run exists.
create function guard_defect_status() returns trigger language plpgsql as $$
begin
  if new.status = 'verified' and old.status is distinct from 'verified' and not exists (
    select 1 from verification_runs where defect_id = new.id and outcome = 'verified'
  ) then
    raise exception 'A defect can only be marked verified after a passing verification run';
  end if;
  return new;
end $$;
create trigger defects_guard_status before update of status on defects
  for each row execute function guard_defect_status();

create table reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  title text not null,
  run_ids uuid[] not null default '{}',
  summary jsonb not null default '{}',
  pdf_path text,
  share_token_hash text unique,         -- only the hash of the share token is stored
  share_expires_at timestamptz,
  disclaimer_version text not null default 'v1',
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references projects (id, organization_id) on delete cascade
);
create index on reports (project_id, created_at desc);

-- ───────── Usage & audit ─────────
create table usage_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations (id) on delete cascade,
  project_id uuid,
  kind text not null check (kind in ('test_run', 'ai_analysis', 'discovery', 'report_export')),
  quantity integer not null default 1 check (quantity > 0),
  metadata jsonb not null default '{}',
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on usage_events (organization_id, kind, occurred_at desc);

create table audit_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations (id) on delete cascade,
  actor_id uuid references users (id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  metadata jsonb not null default '{}',   -- never put secrets here
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on audit_logs (organization_id, created_at desc);

-- ───────── updated_at triggers ─────────
do $$
declare t text;
begin
  for t in select table_name from information_schema.columns
    where table_schema = 'public' and column_name = 'updated_at'
      and table_name in (select tablename from pg_tables where schemaname = 'public')
  loop
    execute format('create trigger %I before update on %I for each row execute function set_updated_at()', 'set_updated_at_' || t, t);
  end loop;
end $$;

-- ───────── Plan quota: project limit ─────────
create function enforce_project_quota() returns trigger language plpgsql security definer set search_path = public as $$
declare lim integer; cnt integer;
begin
  -- BEFORE triggers run ahead of RLS checks: refuse outsiders here so quota details never leak across tenants.
  if auth.uid() is not null and not can_write(new.organization_id) then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  select (p.quotas ->> 'max_projects')::int into lim
  from subscriptions s join plans p on p.key = s.plan_key where s.organization_id = new.organization_id;
  if lim is null then
    select (quotas ->> 'max_projects')::int into lim from plans where key = 'free';
  end if;
  select count(*) into cnt from projects where organization_id = new.organization_id and archived_at is null;
  if cnt >= lim then
    raise exception 'plan_limit_reached: your plan allows % project(s)', lim using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger projects_quota before insert on projects for each row execute function enforce_project_quota();

-- ───────── Audit triggers (server-side so clients cannot forge entries) ─────────
create function audit_row() returns trigger language plpgsql security definer set search_path = public as $$
declare rec record; j jsonb;
begin
  if tg_op = 'DELETE' then rec := old; else rec := new; end if;
  j := to_jsonb(rec);
  if not exists (select 1 from organizations where id = (j ->> 'organization_id')::uuid) then return null; end if;
  insert into audit_logs (organization_id, actor_id, action, entity_type, entity_id, metadata)
  values ((j ->> 'organization_id')::uuid, auth.uid(), lower(tg_op) || '.' || tg_table_name, tg_table_name,
          (j ->> 'id')::uuid, jsonb_build_object('label', coalesce(j ->> 'name', j ->> 'base_url')));
  return null;
end $$;
create trigger audit_projects after insert or update or delete on projects for each row execute function audit_row();
create trigger audit_environments after insert or update or delete on project_environments for each row execute function audit_row();
