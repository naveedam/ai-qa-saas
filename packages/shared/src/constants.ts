export const ORG_ROLES = ['owner', 'admin', 'member', 'viewer'] as const;
export const ENVIRONMENT_KINDS = ['development', 'staging', 'production'] as const;
export const DEFECT_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export const DEFECT_STATUSES = [
  'new', 'investigating', 'fix_suggested', 'fix_submitted',
  'verification_pending', 'verified', 'reopened', 'dismissed',
] as const;
export const TEST_STATUSES = ['passed', 'failed', 'blocked', 'inconclusive', 'skipped'] as const;

export const TEAM_SIZES = ['1', '2-5', '6-10', '11-25', '26+'] as const;
export const TECHNOLOGIES = [
  'React', 'Next.js', 'Vue', 'Nuxt', 'Svelte', 'Angular', 'Node.js',
  'Python', 'PHP / Laravel', 'Ruby on Rails', 'WordPress', 'Other',
] as const;
export const AI_TOOLS = [
  'Lovable', 'Bolt', 'Replit', 'Cursor', 'Claude Code', 'GitHub Copilot', 'v0', 'Other', 'None',
] as const;

export const TERMINAL_DEFECT_STATUSES = ['verified', 'dismissed'] as const;

export const QA_REPORT_DISCLAIMER =
  'This report reflects only the tests that were actually executed against the application at the time of the run. ' +
  'It is not a guarantee that the application is free of defects.';
