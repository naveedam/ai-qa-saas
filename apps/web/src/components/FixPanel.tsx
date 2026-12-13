import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Sparkles, Wrench } from 'lucide-react';
import type { DefectRow } from '@qa/shared';
import { Alert, Badge, Button } from './ui';
import { useCurrent } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { errorMessage, formatDateTime } from '../lib/utils';

const ACTIVE = ['queued', 'running'];

/** Root cause → suggested diff → human approval → pull request → re-test. */
export function FixPanel({ d }: { d: DefectRow }) {
  const { canWrite, isAdmin } = useCurrent();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['fix', d.id],
    refetchInterval: (query) => (query.state.data?.jobs.some((j) => ACTIVE.includes(j.status)) ? 3000 : false),
    queryFn: async () => {
      const [s, j, v] = await Promise.all([
        supabase.from('remediation_suggestions').select('*').eq('defect_id', d.id).order('created_at', { ascending: false }).limit(1),
        supabase.from('jobs').select('id, kind, status, error_message, created_at').eq('subject_id', d.id).order('created_at', { ascending: false }).limit(5),
        supabase.from('verification_runs').select('outcome, completed_at').eq('defect_id', d.id).order('completed_at', { ascending: false }).limit(1),
      ]);
      const suggestion = s.data?.[0] ?? null;
      const change = suggestion ? (await supabase.from('remediation_changes').select('*').eq('suggestion_id', suggestion.id).order('created_at', { ascending: false }).limit(1)).data?.[0] ?? null : null;
      const prJobs = change ? (await supabase.from('jobs').select('id, kind, status, error_message, created_at').eq('subject_id', change.id).order('created_at', { ascending: false }).limit(3)).data ?? [] : [];
      return { suggestion, change, jobs: [...(j.data ?? []), ...prJobs], verification: v.data?.[0] ?? null };
    },
  });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['fix', d.id] }); void qc.invalidateQueries({ queryKey: ['defects'] }); };
  const call = useMutation({
    mutationFn: async (fn: () => PromiseLike<{ error: unknown }>) => { const { error } = await fn(); if (error) throw error; },
    onSuccess: refresh,
  });

  const data = q.data;
  const running = data?.jobs.find((j) => ACTIVE.includes(j.status));
  const lastFailed = data?.jobs.find((j) => j.status === 'failed');
  const s = data?.suggestion;
  const c = data?.change;
  const label: Record<string, string> = {
    analyze_defect: 'Finding the root cause and preparing a fix', open_pr: 'Opening the pull request', verify_fix: 'Re-testing the fix', github_link: 'Connecting GitHub',
  };

  return (
    <div className="space-y-3 rounded-md border border-border bg-white p-4 text-sm">
      <p className="flex items-center gap-2 font-medium"><Wrench className="h-4 w-4" /> Fix</p>
      {call.error && <Alert>{errorMessage(call.error)}</Alert>}
      {running && <Alert tone="neutral">{label[running.kind] ?? 'Working'}… this usually takes 1–3 minutes.</Alert>}
      {!running && lastFailed && (!s || new Date(lastFailed.created_at) > new Date(s.created_at)) && <Alert>{lastFailed.error_message ?? 'The last step failed.'}</Alert>}

      {s ? (
        <div className="space-y-2">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Root cause {s.confidence && <Badge>{s.confidence} confidence</Badge>}</p>
          <p className="whitespace-pre-line">{s.explanation}</p>
          {Array.isArray(s.suspected_files) && s.suspected_files.length > 0 && (
            <p className="text-xs text-muted-foreground">Files: {(s.suspected_files as string[]).join(', ')} · {s.repo}</p>
          )}
        </div>
      ) : !running && canWrite && (
        <Button size="sm" disabled={call.isPending} onClick={() => call.mutate(() => supabase.rpc('request_fix', { p_defect: d.id }))}>
          <Sparkles className="h-4 w-4" /> Find root cause &amp; suggest fix
        </Button>
      )}

      {c && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Proposed change</p>
            <Badge tone={c.status === 'submitted' ? 'success' : c.status === 'rejected' ? 'danger' : 'neutral'}>{c.status}</Badge>
          </div>
          <pre className="max-h-96 overflow-auto rounded bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-100">
            {c.diff.split('\n').map((line, i) => (
              <span key={i} className={line.startsWith('+') && !line.startsWith('+++') ? 'text-green-400' : line.startsWith('-') && !line.startsWith('---') ? 'text-red-400' : ''}>{line}{'\n'}</span>
            ))}
          </pre>
          {c.status === 'proposed' && (isAdmin ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={call.isPending || !!running} onClick={() => { if (window.confirm('Approve this change? QA Pilot will create a branch and open a pull request with exactly this diff. Nothing is merged automatically.')) call.mutate(() => supabase.rpc('decide_change', { p_change: c.id, p_approve: true })); }}>Approve &amp; open pull request</Button>
              <Button size="sm" variant="outline" disabled={call.isPending} onClick={() => call.mutate(() => supabase.rpc('decide_change', { p_change: c.id, p_approve: false }))}>Reject</Button>
              <span className="text-xs text-muted-foreground">Review the diff first. The pull request is never merged automatically.</span>
            </div>
          ) : <p className="text-xs text-muted-foreground">A workspace owner or admin must approve this change.</p>)}
          {c.error_message && c.status === 'approved' && <Alert>{c.error_message}</Alert>}
          {c.pr_url && <a className="inline-flex items-center gap-1 text-primary hover:underline" href={c.pr_url} target="_blank" rel="noreferrer">View pull request <ExternalLink className="h-3.5 w-3.5" /></a>}
          {c.status === 'rejected' && canWrite && !running && (
            <Button size="sm" variant="outline" onClick={() => call.mutate(() => supabase.rpc('request_fix', { p_defect: d.id }))}>Suggest a different fix</Button>
          )}
        </div>
      )}
      {s && !c && !running && canWrite && (
        <Button size="sm" variant="outline" onClick={() => call.mutate(() => supabase.rpc('request_fix', { p_defect: d.id }))}>Try again</Button>
      )}

      {(d.status === 'fix_submitted' || d.status === 'reopened' || d.status === 'verified') && c?.status === 'submitted' && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {data?.verification && <span>Last re-test: <Badge tone={data.verification.outcome === 'verified' ? 'success' : data.verification.outcome === 'unresolved' ? 'danger' : 'neutral'}>{data.verification.outcome}</Badge> {formatDateTime(data.verification.completed_at)}</span>}
          {d.status !== 'verified' && canWrite && !running && (
            <Button size="sm" variant="outline" onClick={() => call.mutate(() => supabase.rpc('request_fix_verification', { p_defect: d.id }))}>Re-test fix (after merge &amp; deploy)</Button>
          )}
        </div>
      )}
    </div>
  );
}
