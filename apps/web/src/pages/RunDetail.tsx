import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ChevronDown, ChevronRight } from 'lucide-react';
import type { TestResultRow } from '@qa/shared';
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Spinner } from '../components/ui';
import { EvidenceList, ReproSteps, Screenshot } from '../components/Evidence';
import { useCurrent } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { errorMessage, formatDateTime, resultTone, runTone } from '../lib/utils';

const ORDER = { failed: 0, blocked: 1, inconclusive: 2, skipped: 3, passed: 4 } as const;

export function RunDetail() {
  const { id = '' } = useParams();
  const { canWrite } = useCurrent();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['run', id],
    refetchInterval: (query) => (['queued', 'running'].includes(query.state.data?.run?.status ?? '') ? 3000 : false),
    queryFn: async () => {
      const r = await supabase.from('test_runs').select('*').eq('id', id).maybeSingle();
      if (r.error) throw r.error;
      if (!r.data) return { run: null, results: [], tests: new Map(), env: null, project: null, defects: 0 };
      const [res, env, project, defects] = await Promise.all([
        supabase.from('test_results').select('*').eq('test_run_id', id),
        r.data.environment_id ? supabase.from('project_environments').select('kind, base_url').eq('id', r.data.environment_id).maybeSingle() : Promise.resolve({ data: null }),
        supabase.from('projects').select('id, name').eq('id', r.data.project_id).maybeSingle(),
        supabase.from('defects').select('id', { count: 'exact', head: true }).eq('project_id', r.data.project_id).not('status', 'in', '(verified,dismissed)'),
      ]);
      const ids = [...new Set((res.data ?? []).map((x) => x.test_case_id))];
      const tc = ids.length ? (await supabase.from('test_cases').select('id, title, expected_outcome').in('id', ids)).data ?? [] : [];
      return { run: r.data, results: res.data ?? [], tests: new Map(tc.map((t) => [t.id, t])), env: env.data, project: project.data, defects: defects.count ?? 0 };
    },
  });
  const cancel = useMutation({
    mutationFn: async () => { const { error } = await supabase.rpc('cancel_run', { p_run: id }); if (error) throw error; },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['run', id] }),
  });

  if (q.isLoading) return <Spinner />;
  const run = q.data?.run;
  if (!run) return <Alert>Run not found.</Alert>;
  const results = [...(q.data?.results ?? [])].sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  const active = run.status === 'queued' || run.status === 'running';
  const done = q.data!.results.length;
  const summary = (run.summary ?? {}) as { pages?: number; tests_generated?: number; inconclusive?: number; new_defects?: number };

  return (
    <div className="space-y-6">
      {q.data?.project && <Link to={`/projects/${q.data.project.id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />{q.data.project.name}</Link>}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{run.kind === 'discovery' ? 'Discovery' : 'QA check'} · {formatDateTime(run.created_at)}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{q.data?.env ? `${q.data.env.kind} · ${q.data.env.base_url}` : 'Environment removed'}</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={runTone(run.status)}>{run.status}</Badge>
          {active && canWrite && <Button variant="outline" size="sm" onClick={() => cancel.mutate()} disabled={cancel.isPending}>Cancel</Button>}
        </div>
      </div>
      {cancel.error && <Alert>{errorMessage(cancel.error)}</Alert>}
      {run.error_message && <Alert>{run.error_message}</Alert>}

      {active && (
        <Card className="p-5">
          <p className="text-sm font-medium">{run.status === 'queued' ? 'Waiting for a worker…' : run.total_tests ? `Running tests: ${done} of ${run.total_tests}` : 'Discovering pages…'}</p>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary transition-all" style={{ width: run.total_tests ? `${Math.round((done / run.total_tests) * 100)}%` : '15%' }} />
          </div>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
        {run.kind === 'discovery'
          ? <><Stat label="Pages found" value={summary.pages ?? '—'} /><Stat label="Tests ready" value={summary.tests_generated ?? '—'} /></>
          : <>
            <Stat label="Passed" value={run.passed_count} tone="text-success" />
            <Stat label="Failed" value={run.failed_count} tone="text-danger" />
            <Stat label="Blocked" value={run.blocked_count} tone="text-warning" />
            <Stat label="Flaky (inconclusive)" value={summary.inconclusive ?? 0} />
            <Stat label="Open defects (project)" value={q.data!.defects} link={`/defects?project=${run.project_id}`} />
          </>}
      </div>

      {run.kind === 'discovery' && run.status === 'completed' && (
        <Alert tone="success">Discovery finished. Run a QA check from the project page to execute the generated tests.</Alert>
      )}

      {run.kind !== 'discovery' && (
        <Card>
          <CardHeader title="Results" description="Failures are re-run once in a fresh browser. Two failures make a confirmed defect; fail-then-pass is marked inconclusive." />
          {results.length ? (
            <ul className="divide-y divide-border">
              {results.map((r) => <ResultRow key={r.id} r={r} title={q.data!.tests.get(r.test_case_id)?.title ?? 'Deleted test'} expected={q.data!.tests.get(r.test_case_id)?.expected_outcome} />)}
            </ul>
          ) : <EmptyState title={active ? 'No results yet' : 'No results'} body={active ? 'Results appear here as each test finishes.' : 'This run did not execute any tests.'} />}
        </Card>
      )}
    </div>
  );
}

function ResultRow({ r, title, expected }: { r: TestResultRow; title: string; expected?: string }) {
  const [open, setOpen] = useState(r.status === 'failed');
  const shots = Array.isArray(r.screenshots) ? r.screenshots.filter((s): s is string => typeof s === 'string') : [];
  return (
    <li>
      <button className="flex w-full items-center gap-3 px-5 py-3 text-left text-sm hover:bg-muted/50" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
        <Badge tone={resultTone(r.status)}>{r.status}</Badge>
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {r.duration_ms !== null && <span className="text-xs text-muted-foreground">{(r.duration_ms / 1000).toFixed(1)}s</span>}
      </button>
      {open && (
        <div className="grid gap-4 border-t border-border bg-muted/30 px-5 py-4 md:grid-cols-[1fr_20rem]">
          <div className="space-y-3">
            {expected && <p className="text-sm"><span className="font-medium">Expected: </span>{expected}</p>}
            {r.error_message && <p className="text-sm text-danger"><span className="font-medium">Observed: </span>{r.error_message}</p>}
            <div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Steps</p><ReproSteps steps={r.repro_steps} /></div>
            <EvidenceList title="Console errors" items={r.console_errors} />
            <EvidenceList title="Failed requests" items={r.failed_requests} />
          </div>
          {shots[0] && <Screenshot path={shots[0]} alt={`Screenshot: ${title}`} />}
        </div>
      )}
    </li>
  );
}

function Stat({ label, value, tone, link }: { label: string; value: number | string; tone?: string; link?: string }) {
  const body = <><p className="text-xs text-muted-foreground">{label}</p><p className={`mt-1 text-2xl font-semibold ${tone ?? ''}`}>{value}</p></>;
  return <Card className="p-4">{link ? <Link to={link}>{body}</Link> : body}</Card>;
}
