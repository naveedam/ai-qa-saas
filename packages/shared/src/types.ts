/* Hand-maintained database types mirroring supabase/migrations. Regenerate with
   `supabase gen types typescript` if you prefer; this file keeps the repo self-contained. */
import type {
  AI_TOOLS, DEFECT_SEVERITIES, DEFECT_STATUSES, ENVIRONMENT_KINDS, ORG_ROLES, TEST_STATUSES,
} from './constants';
import type { PlanQuotas } from './plans';

export type OrgRole = (typeof ORG_ROLES)[number];
export type EnvironmentKind = (typeof ENVIRONMENT_KINDS)[number];
export type DefectSeverity = (typeof DEFECT_SEVERITIES)[number];
export type DefectStatus = (typeof DEFECT_STATUSES)[number];
export type TestStatus = (typeof TEST_STATUSES)[number];
export type RunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type AiTool = (typeof AI_TOOLS)[number];
type Json = string | number | boolean | null | { [k: string]: Json | undefined } | Json[];
type Ts = string;
type Base = { id: string; created_at: Ts; updated_at: Ts };
type Tenant = Base & { organization_id: string };

export type UserRow = Base & { email: string; full_name: string | null; avatar_url: string | null }
export type PlanRow = { key: string; name: string; price_cents: number; quotas: PlanQuotas; is_public: boolean; sort_order: number; created_at: Ts; updated_at: Ts }
export type OrganizationRow = Base & {
  name: string; slug: string; team_size: string | null; technologies: string[]; ai_tools: string[];
  active_client_projects: number | null; retention_days: number; created_by: string | null;
}
export type OrganizationMemberRow = Base & { organization_id: string; user_id: string; role: OrgRole }
export type SubscriptionRow = Base & {
  organization_id: string; plan_key: string; status: string; stripe_customer_id: string | null;
  stripe_subscription_id: string | null; current_period_start: Ts; current_period_end: Ts | null;
}
export type ProjectRow = Tenant & {
  name: string; description: string | null; owner_id: string | null; technology_stack: string[];
  github_repo: string | null; archived_at: Ts | null;
}
export type ProjectEnvironmentRow = Tenant & {
  project_id: string; kind: EnvironmentKind; base_url: string; is_primary: boolean;
  verified_at: Ts | null; verification_token: string; verification_requested_at: Ts | null; verification_error: string | null;
}
export type IntegrationRow = Tenant & {
  project_id: string | null; provider: string; status: string; external_account: string | null;
  scopes: string[]; metadata: Json; /* encrypted_credentials is intentionally not selectable by clients */
}
export type ApplicationPageRow = Tenant & {
  project_id: string; environment_id: string | null; discovery_run_id: string | null; url: string;
  title: string | null; status_code: number | null; screenshot_path: string | null;
  links: Json; forms: Json; elements: Json; discovered_at: Ts;
}
export type TestSuiteRow = Tenant & { project_id: string; name: string; description: string | null }
export type TestCaseRow = Tenant & {
  project_id: string; suite_id: string | null; page_id: string | null; title: string; description: string | null;
  steps: Json; expected_outcome: string; enabled: boolean; source: 'ai' | 'custom'; custom_instructions: string | null;
  severity: DefectSeverity; generator_key: string | null;
}
export type TestRunRow = Tenant & {
  project_id: string; environment_id: string | null; suite_id: string | null;
  kind: 'discovery' | 'manual' | 'full' | 'verification'; status: RunStatus; browser: string;
  requested_by: string | null; started_at: Ts | null; finished_at: Ts | null; total_tests: number;
  passed_count: number; failed_count: number; blocked_count: number; error_message: string | null;
  heartbeat_at: Ts | null; attempts: number; summary: Json;
}
export type TestResultRow = Tenant & {
  test_run_id: string; test_case_id: string; status: TestStatus; duration_ms: number | null;
  error_message: string | null; console_errors: Json; failed_requests: Json; screenshots: Json;
  trace_path: string | null; repro_steps: Json;
}
export type DefectRow = Tenant & {
  project_id: string; test_case_id: string | null; test_result_id: string | null; title: string;
  description: string | null; severity: DefectSeverity; status: DefectStatus; confidence: 'confirmed' | 'suspected';
  affected_page: string | null; repro_steps: Json; evidence: Json; screenshot_path: string | null;
  suspected_root_cause: string | null; assigned_to: string | null;
}
export type RemediationSuggestionRow = Tenant & {
  defect_id: string; explanation: string; suspected_files: Json; model: string | null; prompt_version: string | null;
  repo: string | null; base_sha: string | null; confidence: 'high' | 'medium' | 'low' | null;
}
export type RemediationChangeRow = Tenant & {
  suggestion_id: string; diff: string; status: 'proposed' | 'approved' | 'submitted' | 'rejected';
  branch_name: string | null; pr_url: string | null; approved_by: string | null; approved_at: Ts | null;
  edits: Json; rejected_by: string | null; error_message: string | null;
}
export type JobRow = {
  id: string; organization_id: string; kind: 'github_link' | 'analyze_defect' | 'open_pr' | 'verify_fix';
  status: 'queued' | 'running' | 'completed' | 'failed'; subject_id: string | null; payload: Json;
  error_message: string | null; requested_by: string | null; attempts: number;
  created_at: Ts; started_at: Ts | null; finished_at: Ts | null;
}
export type VerificationRunRow = Tenant & {
  defect_id: string; change_id: string | null; test_run_id: string | null; before_result_id: string | null;
  after_result_id: string | null; outcome: 'verified' | 'unresolved' | 'inconclusive'; completed_at: Ts;
}
export type ReportRow = Tenant & {
  project_id: string; title: string; run_ids: string[]; summary: Json; pdf_path: string | null;
  share_token_hash: string | null; share_expires_at: Ts | null; disclaimer_version: string; created_by: string | null;
}
export type UsageEventRow = Tenant & {
  project_id: string | null; kind: 'test_run' | 'ai_analysis' | 'discovery' | 'report_export';
  quantity: number; metadata: Json; occurred_at: Ts;
}
export type AuditLogRow = Tenant & {
  actor_id: string | null; action: string; entity_type: string; entity_id: string | null; metadata: Json;
}

export type DashboardStats = {
  projects: number; runs_this_month: number; passed: number; failed: number;
  open_defects: number; verified_fixes: number;
  project_status: Array<{
    id: string; name: string; last_run_status: RunStatus | null; last_run_at: Ts | null;
    passed: number; failed: number; open_defects: number;
  }>;
}

type Tbl<R, Req extends keyof R = never> = {
  Row: R; Insert: Pick<R, Req> & Partial<Omit<R, Req>>; Update: Partial<R>; Relationships: [];
};

export type Database = {
  public: {
    Tables: {
      users: Tbl<UserRow, 'id' | 'email'>;
      plans: Tbl<PlanRow, 'key' | 'name' | 'quotas'>;
      organizations: Tbl<OrganizationRow, 'name' | 'slug'>;
      organization_members: Tbl<OrganizationMemberRow, 'organization_id' | 'user_id'>;
      subscriptions: Tbl<SubscriptionRow, 'organization_id' | 'plan_key'>;
      projects: Tbl<ProjectRow, 'organization_id' | 'name'>;
      project_environments: Tbl<ProjectEnvironmentRow, 'organization_id' | 'project_id' | 'kind' | 'base_url'>;
      integrations: Tbl<IntegrationRow, 'organization_id' | 'provider'>;
      application_pages: Tbl<ApplicationPageRow, 'organization_id' | 'project_id' | 'url'>;
      test_suites: Tbl<TestSuiteRow, 'organization_id' | 'project_id' | 'name'>;
      test_cases: Tbl<TestCaseRow, 'organization_id' | 'project_id' | 'title' | 'expected_outcome'>;
      test_runs: Tbl<TestRunRow, 'organization_id' | 'project_id'>;
      test_results: Tbl<TestResultRow, 'organization_id' | 'test_run_id' | 'test_case_id' | 'status'>;
      defects: Tbl<DefectRow, 'organization_id' | 'project_id' | 'title'>;
      remediation_suggestions: Tbl<RemediationSuggestionRow, 'organization_id' | 'defect_id' | 'explanation'>;
      remediation_changes: Tbl<RemediationChangeRow, 'organization_id' | 'suggestion_id' | 'diff'>;
      jobs: Tbl<JobRow, 'organization_id' | 'kind'>;
      verification_runs: Tbl<VerificationRunRow, 'organization_id' | 'defect_id' | 'outcome'>;
      reports: Tbl<ReportRow, 'organization_id' | 'project_id' | 'title'>;
      usage_events: Tbl<UsageEventRow, 'organization_id' | 'kind'>;
      audit_logs: Tbl<AuditLogRow, 'organization_id' | 'action' | 'entity_type'>;
    };
    Views: Record<string, never>;
    Functions: {
      create_organization: {
        Args: { p_name: string; p_team_size: string; p_technologies: string[]; p_ai_tools: string[]; p_active_projects: number };
        Returns: string;
      };
      dashboard_stats: { Args: { p_org: string }; Returns: DashboardStats };
      request_run: { Args: { p_environment: string; p_kind?: 'discovery' | 'full' }; Returns: string };
      environment_origin_verified: { Args: { p_org: string; p_url: string }; Returns: boolean };
      cancel_run: { Args: { p_run: string }; Returns: undefined };
      request_environment_verification: { Args: { p_environment: string }; Returns: undefined };
      claim_next_job: { Args: Record<string, never>; Returns: JobRow[] };
      request_github_link: { Args: { p_org: string; p_installation_id: number; p_code: string }; Returns: string };
      request_fix: { Args: { p_defect: string }; Returns: string };
      decide_change: { Args: { p_change: string; p_approve: boolean }; Returns: string | null };
      request_fix_verification: { Args: { p_defect: string }; Returns: string };
      plan_allows: { Args: { p_org: string; p_feature: string }; Returns: boolean };
      claim_next_run: { Args: Record<string, never>; Returns: TestRunRow[] };
      claim_next_verification: { Args: Record<string, never>; Returns: ProjectEnvironmentRow[] };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}
