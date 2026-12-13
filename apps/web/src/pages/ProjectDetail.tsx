import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { ProjectEnvironmentRow } from '@qa/shared';
import { RepoPicker } from '../components/GitHub';
import { ENVIRONMENT_KINDS, environmentSchema, type EnvironmentKind } from '@qa/shared';
import { ArrowLeft, Play, Radar, ShieldCheck, Trash2 } from 'lucide-react';
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, Select, Spinner } from '../components/ui';
import { ProjectForm } from '../components/ProjectForm';
import { useAuth, useCurrent } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { errorMessage, formatDate, formatDateTime, runTone } from '../lib/utils';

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

  const [runError, setRunError] = useState<string | null>(null);
  const [verifyOpen, setVerifyOpen] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ['project', id],
    refetchInterval: (query) => (query.state.data?.runs.some((r) => r.status === 'queued' || r.status === 'running')
      || query.state.data?.envs.some((e) => e.verification_requested_at) ? 3000 : false),
    queryFn: async () => {
      const [p, e, r, t] = await Promise.all([
        supabase.from('projects').select('*').eq('id', id).eq('organization_id', org.id).maybeSingle(),
        supabase.from('project_environments').select('*').eq('project_id', id).order('created_at'),
        supabase.from('test_runs').select('*').eq('project_id', id).order('created_at', { ascending: false }).limit(10),
        supabase.from('test_cases').select('id, title, severity, enabled, source').eq('project_id', id).order('created_at').limit(200),
      ]);
      if (p.error) throw p.error;
      const owner = p.data?.owner_id
        ? (await supabase.from('users').select('full_name, email').eq('id', p.data.owner_id).maybeSingle()).data
        : null;
      return { project: p.data, envs: e.data ?? [], runs: r.data ?? [], tests: t.data ?? [], owner };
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
  const startRun = useMutation({
    mutationFn: async ({ env, kind }: { env: string; kind: 'discovery' | 'full' }) => {
      const { data, error } = await supabase.rpc('request_run', { p_environment: env, p_kind: kind });
      if (error) throw error;
      return data;
    },
    onSuccess: (runId) => { setRunError(null); void qc.invalidateQueries({ queryKey: ['plan'] }); nav(`/runs/${runId}`); },
    onError: (e) => setRunError(errorMessage(e)),
  });
  const verify = useMutation({
    mutationFn: async (envId: string) => { const { error } = await supabase.rpc('request_environment_verification', { p_environment: envId }); if (error) throw error; },
    onSuccess: () => void refresh(),
  });
  const toggleTest = useMutation({
    mutationFn: async ({ testId, enabled }: { testId: string; enabled: boolean }) => {
      const { error } = await supabase.from('test_cases').update({ enabled }).eq('id', testId); if (error) throw error;
    },
    onSuccess: () => void refresh(),
  });
  const delProject = useMutation({
    mutationFn: async () => { const { error } = await supabase.from('projects').delete().eq('id', id); if (error) throw error; },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['projects'] }); await qc.invalidateQueries({ queryKey: ['dashboard'] }); nav('/projects'); },
  });

  if (q.isLoading) return <Spinner />;
  const activeRun = q.data?.runs.find((r) => r.status === 'queued' || r.status === 'running');
  const active = Boolean(activeRun);
  const origin = (u: string) => { try { return new URL(u).origin; } catch { return u; } };
  const verifiedOrigins = new Set((q.data?.envs ?? []).filter((x) => x.verified_at).map((x) => origin(x.base_url)));
  const verifiedOrigin = (u: string) => verifiedOrigins.has(origin(u));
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
            <div className="mt-3"><RepoPicker projectId={p.id} value={p.github_repo} canWrite={canWrite} /></div>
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
        {runError && <div className="px-5 pt-4"><Alert>{runError}</Alert></div>}
        {activeRun && (
          <div className="px-5 pt-4">
            <Alert tone="neutral">
              A {activeRun.kind === 'discovery' ? 'discovery' : 'QA check'} is {activeRun.status}. New runs can start when it finishes.{' '}
              <Link className="font-medium underline" to={`/runs/${activeRun.id}`}>View run</Link>
            </Alert>
          </div>
        )}
        {q.data?.envs.length ? (
          <ul className="divide-y divide-border">
            {q.data.envs.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <Badge tone={e.kind === 'production' ? 'warning' : 'primary'}>{e.kind}</Badge>
                <span className="min-w-0 flex-1 truncate text-sm">{e.base_url}</span>
                <Badge tone={verifiedOrigin(e.base_url) ? 'success' : 'neutral'}>{verifiedOrigin(e.base_url) ? 'Ownership verified' : 'Unverified'}</Badge>
                {canWrite && (
                  <div className="flex gap-2">
                    {!verifiedOrigin(e.base_url)
                      ? <Button size="sm" variant="outline" onClick={() => setVerifyOpen(verifyOpen === e.id ? null : e.id)}><ShieldCheck className="h-4 w-4" />Verify</Button>
                      : <>
                        <Button size="sm" variant="outline" disabled={startRun.isPending || active} title="Crawl the site and (re)generate tests" onClick={() => startRun.mutate({ env: e.id, kind: 'discovery' })}><Radar className="h-4 w-4" />Discover</Button>
                        <Button size="sm" disabled={startRun.isPending || active} onClick={() => startRun.mutate({ env: e.id, kind: 'full' })}><Play className="h-4 w-4" />Run QA check</Button>
                      </>}
                    <button aria-label="Remove environment" className="text-muted-foreground hover:text-danger" onClick={() => { if (window.confirm(`Remove ${e.base_url}?`)) delEnv.mutate(e.id); }}><Trash2 className="h-4 w-4" /></button>
                  </div>
                )}
                {verifyOpen === e.id && <VerifyPanel env={e} pending={verify.isPending} onVerify={() => verify.mutate(e.id)} />}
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
            <p className="mt-3 text-xs text-muted-foreground">Every URL needs one-time ownership verification before it can be scanned. Verifying one environment covers all environments on the same domain.</p>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="Test history" />
        {q.data?.runs.length ? (
          <ul className="divide-y divide-border">
            {q.data.runs.map((r) => (
              <li key={r.id}>
                <Link to={`/runs/${r.id}`} className="flex items-center justify-between gap-3 px-5 py-3 text-sm hover:bg-muted/50">
                  <span className="w-44">{formatDateTime(r.created_at)}</span>
                  <span className="w-24 text-muted-foreground">{r.kind === 'full' ? 'QA check' : r.kind}</span>
                  <span className="flex-1 text-muted-foreground">{r.kind === 'discovery' ? '' : `${r.passed_count} passed · ${r.failed_count} failed${r.blocked_count ? ` · ${r.blocked_count} blocked` : ''}`}</span>
                  <Badge tone={runTone(r.status)}>{r.status}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        ) : <EmptyState title="No test runs yet" body="Add an environment, then press Run QA check. The first run discovers your pages and generates tests automatically." />}
      </Card>

      <Card>
        <CardHeader title="Tests" description="Generated from discovery. Turn off any test you don't want in future runs." />
        {q.data?.tests.length ? (
          <ul className="max-h-[28rem] divide-y divide-border overflow-y-auto">
            {q.data.tests.map((t) => (
              <li key={t.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                <input type="checkbox" aria-label={`Enable ${t.title}`} checked={t.enabled} disabled={!canWrite || toggleTest.isPending}
                  onChange={(ev) => toggleTest.mutate({ testId: t.id, enabled: ev.target.checked })} />
                <span className={`min-w-0 flex-1 truncate ${t.enabled ? '' : 'text-muted-foreground line-through'}`}>{t.title}</span>
                <Badge>{t.severity}</Badge>
              </li>
            ))}
          </ul>
        ) : <EmptyState title="No tests yet" body="Tests are created by discovery." />}
      </Card>
    </div>
  );
}

function VerifyPanel({ env, pending, onVerify }: { env: ProjectEnvironmentRow; pending: boolean; onVerify: () => void }) {
  const origin = new URL(env.base_url).origin;
  return (
    <div className="w-full space-y-3 rounded-md border border-border bg-muted/40 p-4 text-sm">
      <p className="font-medium">Prove you control {origin}</p>
      <p>Do <span className="font-medium">one</span> of these on the live site, then press Check now:</p>
      <ol className="list-decimal space-y-2 pl-5">
        <li>Serve a text file at <code className="break-all">{origin}/.well-known/qa-pilot-verification.txt</code> containing:
          <pre className="mt-1 overflow-x-auto rounded bg-white p-2 font-mono text-xs">{env.verification_token}</pre></li>
        <li>Or add this tag inside <code>&lt;head&gt;</code> of {env.base_url}:
          <pre className="mt-1 overflow-x-auto rounded bg-white p-2 font-mono text-xs">{`<meta name="qa-pilot-verification" content="${env.verification_token}">`}</pre></li>
      </ol>
      {env.verification_error && !env.verification_requested_at && <Alert>{env.verification_error}</Alert>}
      <Button size="sm" onClick={onVerify} disabled={pending || Boolean(env.verification_requested_at)}>
        {env.verification_requested_at ? 'Checking…' : 'Check now'}
      </Button>
    </div>
  );
}
