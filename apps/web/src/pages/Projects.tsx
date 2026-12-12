import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Alert, Badge, Button, Card, EmptyState, Spinner } from '../components/ui';
import { useCurrent } from '../lib/auth';
import { usePlan } from '../lib/queries';
import { supabase } from '../lib/supabase';
import { formatDate } from '../lib/utils';

export function Projects() {
  const { org, canWrite } = useCurrent();
  const plan = usePlan(org.id);
  const q = useQuery({
    queryKey: ['projects', org.id],
    queryFn: async () => {
      const [{ data: projects, error }, { data: envs, error: e2 }] = await Promise.all([
        supabase.from('projects').select('*').eq('organization_id', org.id).is('archived_at', null).order('created_at', { ascending: false }),
        supabase.from('project_environments').select('project_id, kind').eq('organization_id', org.id),
      ]);
      if (error) throw error;
      if (e2) throw e2;
      return (projects ?? []).map((p) => ({ ...p, envs: (envs ?? []).filter((e) => e.project_id === p.id) }));
    },
  });
  const atLimit = plan.data && q.data ? q.data.length >= plan.data.quotas.max_projects : false;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Client projects</h1>
          {plan.data && q.data && <p className="text-sm text-muted-foreground">{q.data.length} of {plan.data.quotas.max_projects} projects on the {plan.data.plan.name} plan</p>}
        </div>
        {canWrite && (atLimit ? <Button disabled title="Project limit reached"><Plus className="h-4 w-4" />New project</Button>
          : <Link to="/projects/new"><Button><Plus className="h-4 w-4" />New project</Button></Link>)}
      </div>
      {atLimit && <Alert tone="neutral">You've reached your plan's project limit. Billing and upgrades arrive in Phase 5.</Alert>}
      {q.isLoading ? <Spinner /> : q.error ? <Alert>Could not load projects.</Alert> : !q.data?.length ? (
        <Card><EmptyState title="No projects yet" body="A project represents one client application with one or more environments (development, staging, production)." /></Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {q.data.map((p) => (
            <Link key={p.id} to={`/projects/${p.id}`}>
              <Card className="h-full p-5 transition-shadow hover:shadow-md">
                <h2 className="font-semibold">{p.name}</h2>
                <p className="mt-1 line-clamp-2 min-h-[2.5rem] text-sm text-muted-foreground">{p.description || 'No description'}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {p.technology_stack.slice(0, 4).map((t) => <Badge key={t}>{t}</Badge>)}
                </div>
                <p className="mt-3 text-xs text-muted-foreground">{p.envs.length} environment{p.envs.length === 1 ? '' : 's'} · created {formatDate(p.created_at)}</p>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
