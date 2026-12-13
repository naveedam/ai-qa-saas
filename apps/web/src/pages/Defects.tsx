import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { DEFECT_SEVERITIES, type DefectRow, type DefectStatus } from '@qa/shared';
import { Alert, Badge, Card, EmptyState, Select, Spinner } from '../components/ui';
import { EvidenceList, ReproSteps, Screenshot } from '../components/Evidence';
import { FixPanel } from '../components/FixPanel';
import { useCurrent } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { errorMessage, formatDate, severityTone } from '../lib/utils';

// Statuses a person may set while triaging. 'verified' is reached only through a passing verification run
// (enforced in the database), and fix states are set by the Phase 3 fix flow.
const TRIAGE: DefectStatus[] = ['new', 'investigating', 'reopened', 'dismissed'];

export function Defects() {
  const { org, canWrite } = useCurrent();
  const [params, setParams] = useSearchParams();
  const project = params.get('project') ?? '';
  const [view, setView] = useState<'open' | 'all'>('open');
  const [severity, setSeverity] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const qc = useQueryClient();

  const projects = useQuery({
    queryKey: ['projects-min', org.id],
    queryFn: async () => (await supabase.from('projects').select('id, name').eq('organization_id', org.id).order('name')).data ?? [],
  });
  const q = useQuery({
    queryKey: ['defects', org.id, project, view, severity],
    queryFn: async () => {
      let req = supabase.from('defects').select('*').eq('organization_id', org.id).order('created_at', { ascending: false }).limit(200);
      if (project) req = req.eq('project_id', project);
      if (view === 'open') req = req.not('status', 'in', '(verified,dismissed)');
      if (severity) req = req.eq('severity', severity as DefectRow['severity']);
      const { data, error } = await req;
      if (error) throw error;
      const rank = { critical: 0, high: 1, medium: 2, low: 3 };
      return (data ?? []).sort((a, b) => rank[a.severity] - rank[b.severity]);
    },
  });
  const update = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: DefectStatus }) => {
      const { error } = await supabase.from('defects').update({ status }).eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['defects'] }); void qc.invalidateQueries({ queryKey: ['dashboard'] }); },
  });
  const name = (id: string) => projects.data?.find((p) => p.id === id)?.name ?? '';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Defects</h1>
        <p className="text-sm text-muted-foreground">Found by real browser tests. Each one links to the evidence that produced it.</p>
      </div>
      <div className="flex flex-wrap gap-3">
        <Select className="w-auto" aria-label="Project" value={project} onChange={(e) => setParams(e.target.value ? { project: e.target.value } : {})}>
          <option value="">All projects</option>
          {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        <Select className="w-auto" aria-label="Status" value={view} onChange={(e) => setView(e.target.value as 'open' | 'all')}>
          <option value="open">Open</option><option value="all">All statuses</option>
        </Select>
        <Select className="w-auto" aria-label="Severity" value={severity} onChange={(e) => setSeverity(e.target.value)}>
          <option value="">Any severity</option>
          {DEFECT_SEVERITIES.map((s) => <option key={s}>{s}</option>)}
        </Select>
      </div>
      {update.error && <Alert>{errorMessage(update.error)}</Alert>}
      {q.isLoading ? <Spinner /> : q.error ? <Alert>{errorMessage(q.error)}</Alert> : (
        <Card>
          {q.data?.length ? (
            <ul className="divide-y divide-border">
              {q.data.map((d) => (
                <li key={d.id}>
                  <div className="flex flex-wrap items-center gap-3 px-5 py-3">
                    <Badge tone={severityTone(d.severity)}>{d.severity}</Badge>
                    <button className="min-w-0 flex-1 truncate text-left text-sm font-medium hover:underline" onClick={() => setSelected(selected === d.id ? null : d.id)}>{d.title}</button>
                    {d.confidence === 'suspected' && <Badge>suspected</Badge>}
                    <span className="text-xs text-muted-foreground">{name(d.project_id)} · {formatDate(d.created_at)}</span>
                    {canWrite && TRIAGE.includes(d.status) ? (
                      <Select className="h-8 w-36" aria-label="Defect status" value={d.status} disabled={update.isPending}
                        onChange={(e) => update.mutate({ id: d.id, status: e.target.value as DefectStatus })}>
                        {TRIAGE.map((s) => <option key={s} value={s}>{s}</option>)}
                      </Select>
                    ) : <Badge tone={d.status === 'verified' ? 'success' : 'neutral'}>{d.status}</Badge>}
                  </div>
                  {selected === d.id && <DefectDetail d={d} />}
                </li>
              ))}
            </ul>
          ) : <EmptyState title={view === 'open' ? 'No open defects' : 'No defects yet'} body="Run a QA check on a project. Confirmed failures show up here with screenshots and steps to reproduce." />}
        </Card>
      )}
    </div>
  );
}

function DefectDetail({ d }: { d: DefectRow }) {
  const ev = (d.evidence ?? {}) as { run_id?: string; console_errors?: unknown; failed_requests?: unknown; environment?: string };
  return (
    <div className="grid gap-4 border-t border-border bg-muted/30 px-5 py-4 md:grid-cols-[1fr_20rem]">
      <div className="space-y-3 text-sm">
        <p className="whitespace-pre-line">{d.description}</p>
        {d.affected_page && <p><span className="font-medium">Page: </span><span className="break-all">{d.affected_page}</span></p>}
        <div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Steps to reproduce</p><ReproSteps steps={d.repro_steps} /></div>
        <EvidenceList title="Console errors" items={ev.console_errors} />
        <EvidenceList title="Failed requests" items={ev.failed_requests} />
        {ev.run_id && <Link className="text-primary hover:underline" to={`/runs/${ev.run_id}`}>Open the run that found this →</Link>}
        <FixPanel d={d} />
      </div>
      {d.screenshot_path && <Screenshot path={d.screenshot_path} alt={`Screenshot: ${d.title}`} />}
    </div>
  );
}
