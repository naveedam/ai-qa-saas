import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ENVIRONMENT_KINDS, environmentSchema, type EnvironmentKind } from '@qa/shared';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, Select, Spinner } from '../components/ui';
import { ProjectForm } from '../components/ProjectForm';
import { useAuth, useCurrent } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { errorMessage, formatDate } from '../lib/utils';

export function ProjectDetail() {
  const { id = '' } = useParams();
  const { org, canWrite, isAdmin } = useCurrent();
  const { session } = useAuth();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState<EnvironmentKind>('staging');
  const [url, setUrl] = useState('');
  const [envError, setEnvError] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ['project', id],
    queryFn: async () => {
      const [p, e, r] = await Promise.all([
        supabase.from('projects').select('*').eq('id', id).eq('organization_id', org.id).maybeSingle(),
        supabase.from('project_environments').select('*').eq('project_id', id).order('created_at'),
        supabase.from('test_runs').select('*').eq('project_id', id).order('created_at', { ascending: false }).limit(10),
      ]);
      if (p.error) throw p.error;
      const owner = p.data?.owner_id
        ? (await supabase.from('users').select('full_name, email').eq('id', p.data.owner_id).maybeSingle()).data
        : null;
      return { project: p.data, envs: e.data ?? [], runs: r.data ?? [], owner };
    },
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['project', id] });

  const addEnv = useMutation({
    mutationFn: async () => {
      const parsed = environmentSchema.safeParse({ kind, base_url: url });
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message);
      const { error } = await supabase.from('project_environments').insert({
        organization_id: org.id, project_id: id, kind: parsed.data.kind, base_url: parsed.data.base_url, is_primary: (q.data?.envs.length ?? 0) === 0,
      });
      if (error) throw error.code === '23505' ? new Error('That environment URL is already added.') : error;
    },
    onSuccess: () => { setUrl(''); setEnvError(null); void refresh(); },
    onError: (e) => setEnvError(errorMessage(e)),
  });
  const delEnv = useMutation({
    mutationFn: async (envId: string) => { const { error } = await supabase.from('project_environments').delete().eq('id', envId); if (error) throw error; },
    onSuccess: () => void refresh(),
  });
  const delProject = useMutation({
    mutationFn: async () => { const { error } = await supabase.from('projects').delete().eq('id', id); if (error) throw error; },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['projects'] }); await qc.invalidateQueries({ queryKey: ['dashboard'] }); nav('/projects'); },
  });

  if (q.isLoading) return <Spinner />;
  const p = q.data?.project;
  if (!p) return <Alert>Project not found.</Alert>;

  return (
    <div className="space-y-6">
      <Link to="/projects" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />All projects</Link>
      {editing ? (
        <Card className="max-w-2xl p-6">
          <ProjectForm submitLabel="Save changes" onCancel={() => setEditing(false)}
            initial={{ name: p.name, description: p.description ?? '', technology_stack: p.technology_stack, github_repo: p.github_repo ?? '' }}
            onSubmit={async (v) => {
              const { error } = await supabase.from('projects').update({
                name: v.name.trim(), description: v.description.trim() || null, technology_stack: v.technology_stack, github_repo: v.github_repo.trim() || null,
              }).eq('id', id);
              if (error) throw error;
              setEditing(false); await refresh(); await qc.invalidateQueries({ queryKey: ['projects'] });
            }} />
        </Card>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">{p.name}</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{p.description || 'No description'}</p>
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {p.technology_stack.map((t) => <Badge key={t}>{t}</Badge>)}
              {p.github_repo && <Badge tone="primary">{p.github_repo}</Badge>}
              <span className="text-xs text-muted-foreground">
                Owner: {p.owner_id === session?.user.id ? 'you' : q.data?.owner?.full_name ?? q.data?.owner?.email ?? 'unassigned'} · created {formatDate(p.created_at)}
              </span>
            </div>
          </div>
          <div className="flex gap-2">
            {canWrite && <Button variant="outline" onClick={() => setEditing(true)}>Edit</Button>}
            {isAdmin && <Button variant="danger" disabled={delProject.isPending}
              onClick={() => { if (window.confirm(`Delete "${p.name}" and all its data? This cannot be undone.`)) delProject.mutate(); }}>
              <Trash2 className="h-4 w-4" />Delete</Button>}
          </div>
        </div>
      )}
      {delProject.error && <Alert>{errorMessage(delProject.error)}</Alert>}

      <Card>
        <CardHeader title="Environments" description="Each environment is a separate URL that can be tested independently." />
        {q.data?.envs.length ? (
          <ul className="divide-y divide-border">
            {q.data.envs.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <Badge tone={e.kind === 'production' ? 'warning' : 'primary'}>{e.kind}</Badge>
                <span className="min-w-0 flex-1 truncate text-sm">{e.base_url}</span>
                <Badge tone={e.verified_at ? 'success' : 'neutral'}>{e.verified_at ? 'Ownership verified' : 'Unverified'}</Badge>
                {canWrite && <button aria-label="Remove environment" className="text-muted-foreground hover:text-danger" onClick={() => delEnv.mutate(e.id)}><Trash2 className="h-4 w-4" /></button>}
              </li>
            ))}
          </ul>
        ) : <EmptyState title="No environments" body="Add the staging URL you want to test." />}
        {canWrite && (
          <div className="border-t border-border p-5">
            <div className="grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
              <Field label="Type"><Select value={kind} onChange={(e) => setKind(e.target.value as EnvironmentKind)}>{ENVIRONMENT_KINDS.map((k) => <option key={k}>{k}</option>)}</Select></Field>
              <Field label="URL"><Input placeholder="https://staging.client.com" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
              <Button onClick={() => addEnv.mutate()} disabled={addEnv.isPending}>Add</Button>
            </div>
            {envError && <div className="mt-3"><Alert>{envError}</Alert></div>}
            <p className="mt-3 text-xs text-muted-foreground">Production URLs will require domain-ownership verification before scanning (Phase 2).</p>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="Test history" />
        {q.data?.runs.length ? (
          <ul className="divide-y divide-border">
            {q.data.runs.map((r) => (
              <li key={r.id} className="flex items-center justify-between px-5 py-3 text-sm">
                <span>{formatDate(r.created_at)} · {r.kind}</span>
                <span className="text-muted-foreground">{r.passed_count} passed · {r.failed_count} failed</span>
                <Badge tone={r.status === 'completed' ? 'success' : 'neutral'}>{r.status}</Badge>
              </li>
            ))}
          </ul>
        ) : <EmptyState title="No test runs yet" body="Discovery and browser test execution ship in Phase 2. Runs will appear here with their evidence." />}
      </Card>
    </div>
  );
}
