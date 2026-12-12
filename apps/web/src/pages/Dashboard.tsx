import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { Play } from 'lucide-react';
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Spinner } from '../components/ui';
import { useCurrent } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { formatDateTime } from '../lib/utils';

function Stat({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <Card className="p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={`mt-1 text-2xl font-semibold ${tone ?? ''}`}>{value}</p>
    </Card>
  );
}

export function Dashboard() {
  const { org } = useCurrent();
  const nav = useNavigate();
  const stats = useQuery({
    queryKey: ['dashboard', org.id],
    queryFn: async () => { const { data, error } = await supabase.rpc('dashboard_stats', { p_org: org.id }); if (error) throw error; return data; },
  });
  const activity = useQuery({
    queryKey: ['activity', org.id],
    queryFn: async () => {
      const { data, error } = await supabase.from('audit_logs').select('id, action, metadata, created_at').eq('organization_id', org.id).order('created_at', { ascending: false }).limit(8);
      if (error) throw error;
      return data;
    },
  });
  if (stats.isLoading) return <Spinner />;
  if (stats.error || !stats.data) return <Alert>Could not load dashboard.</Alert>;
  const s = stats.data;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-semibold">Dashboard</h1><p className="text-sm text-muted-foreground">{org.name}</p></div>
        <div className="text-right">
          <Button size="lg" onClick={() => nav(s.project_status.length === 1 ? `/projects/${s.project_status[0]!.id}` : '/projects')}>
            <Play className="h-4 w-4" /> Run a QA Check</Button>
          <p className="mt-1 text-xs text-muted-foreground">Pick a project environment to test.</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Client projects" value={s.projects} />
        <Stat label="Test runs this month" value={s.runs_this_month} />
        <Stat label="Passed tests" value={s.passed} tone="text-success" />
        <Stat label="Failed tests" value={s.failed} tone="text-danger" />
        <Stat label="Open defects" value={s.open_defects} tone="text-warning" />
        <Stat label="Verified fixes" value={s.verified_fixes} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Project quality status" description="Result of each project's most recent run" />
          {s.project_status.length === 0 ? (
            <EmptyState title="No projects yet" body="Add your first client project to start tracking quality."
              action={<Link to="/projects/new"><Button>Add a project</Button></Link>} />
          ) : (
            <ul className="divide-y divide-border">
              {s.project_status.map((p) => {
                const total = p.passed + p.failed;
                return (
                  <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
                    <Link to={`/projects/${p.id}`} className="min-w-[8rem] flex-1 font-medium hover:underline">{p.name}</Link>
                    {p.last_run_status === null ? <Badge>Not tested yet</Badge> : (
                      <div className="flex w-48 items-center gap-2" title={`${p.passed} passed, ${p.failed} failed`}>
                        <div className="flex h-2 flex-1 overflow-hidden rounded-full bg-muted">
                          <div className="bg-success" style={{ width: `${total ? (p.passed / total) * 100 : 0}%` }} />
                          <div className="bg-danger" style={{ width: `${total ? (p.failed / total) * 100 : 0}%` }} />
                        </div>
                        <span className="text-xs text-muted-foreground">{p.passed}/{total}</span>
                      </div>
                    )}
                    <Badge tone={p.open_defects ? 'warning' : 'neutral'}>{p.open_defects} open defects</Badge>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader title="Recent activity" />
          {!activity.data?.length ? <EmptyState title="Nothing yet" body="Workspace changes will appear here." /> : (
            <ul className="divide-y divide-border">
              {activity.data.map((a) => (
                <li key={a.id} className="px-5 py-3 text-sm">
                  <p><span className="font-medium">{a.action.replace('.', ' ').replace('_', ' ')}</span>
                    {typeof a.metadata === 'object' && a.metadata && 'label' in a.metadata && a.metadata.label ? ` · ${String(a.metadata.label)}` : ''}</p>
                  <p className="text-xs text-muted-foreground">{formatDateTime(a.created_at)}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
