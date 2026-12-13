import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

export const formatDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message) : 'Something went wrong';
  if (raw.includes('plan_limit_reached')) return raw.replace(/^.*plan_limit_reached: /, 'Plan limit reached: ') + '. Upgrade for more.';
  if (raw.includes('plan_feature')) return 'This feature is not included in your current plan.';
  if (raw.includes('repo_not_linked')) return 'Link a GitHub repository to this project first (on the project page).';
  if (raw.includes('github_not_connected')) return 'Connect GitHub in Settings first.';
  if (raw.includes('job_in_progress')) return 'This defect is already being processed. Wait for it to finish.';
  if (raw.includes('change_not_pending')) return 'This change has already been decided.';
  if (raw.includes('run_in_progress')) return 'A run is already queued or running for this project. Wait for it to finish.';
  if (raw.includes('environment_unverified')) return 'Verify ownership of this production URL before scanning it.';
  if (raw.includes('workspace_limit_reached')) return 'You have reached the workspace limit for one account.';
  return raw;
}

export const runTone = (s: string) =>
  s === 'completed' ? 'success' as const : s === 'failed' ? 'danger' as const : s === 'running' || s === 'queued' ? 'primary' as const : 'neutral' as const;
export const resultTone = (s: string) =>
  s === 'passed' ? 'success' as const : s === 'failed' ? 'danger' as const : s === 'blocked' ? 'warning' as const : 'neutral' as const;
export const severityTone = (s: string) =>
  s === 'critical' || s === 'high' ? 'danger' as const : s === 'medium' ? 'warning' as const : 'neutral' as const;
