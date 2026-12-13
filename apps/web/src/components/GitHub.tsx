import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Github } from 'lucide-react';
import { Alert, Badge, Button, Card, CardHeader, Select, Spinner } from './ui';
import { useCurrent } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { errorMessage } from '../lib/utils';

const APP_SLUG = import.meta.env.VITE_GITHUB_APP_SLUG as string | undefined;

export type GitHubIntegration = { id: string; external_account: string | null; metadata: { installation_id?: number; repos?: string[] } };

export function useGitHub(orgId: string) {
  return useQuery({
    queryKey: ['github', orgId],
    queryFn: async () => {
      const { data, error } = await supabase.from('integrations').select('id, external_account, metadata')
        .eq('organization_id', orgId).eq('provider', 'github').eq('status', 'active').maybeSingle();
      if (error) throw error;
      return data as GitHubIntegration | null;
    },
  });
}

export function installUrl(orgId: string) {
  return APP_SLUG ? `https://github.com/apps/${APP_SLUG}/installations/new?state=${orgId}` : null;
}

/** Settings card: connect / reconnect / disconnect the GitHub App. */
export function GitHubCard() {
  const { org, isAdmin } = useCurrent();
  const gh = useGitHub(org.id);
  const qc = useQueryClient();
  const disconnect = useMutation({
    mutationFn: async (id: string) => { const { error } = await supabase.from('integrations').delete().eq('id', id); if (error) throw error; },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['github'] }),
  });
  const url = installUrl(org.id);
  const repos = gh.data?.metadata.repos ?? [];
  return (
    <Card>
      <CardHeader title="GitHub" description="Lets QA Pilot read code to explain defects and open fix pull requests — only after a person approves each one." />
      <div className="space-y-3 p-5 text-sm">
        {gh.isLoading ? <Spinner /> : gh.data ? (
          <>
            <p className="flex items-center gap-2"><Github className="h-4 w-4" /> Connected to <span className="font-medium">{gh.data.external_account}</span> · {repos.length} repositor{repos.length === 1 ? 'y' : 'ies'}</p>
            {isAdmin && (
              <div className="flex gap-2">
                {url && <a href={url}><Button size="sm" variant="outline">Change repositories</Button></a>}
                <Button size="sm" variant="outline" onClick={() => { if (window.confirm('Disconnect GitHub? Fix suggestions and pull requests will stop working.')) disconnect.mutate(gh.data!.id); }}>Disconnect</Button>
              </div>
            )}
          </>
        ) : url ? (
          isAdmin ? <a href={url}><Button><Github className="h-4 w-4" /> Connect GitHub</Button></a> : <p className="text-muted-foreground">Ask a workspace owner or admin to connect GitHub.</p>
        ) : <Alert tone="neutral">GitHub is not configured for this deployment yet (missing VITE_GITHUB_APP_SLUG).</Alert>}
        {disconnect.error && <Alert>{errorMessage(disconnect.error)}</Alert>}
      </div>
    </Card>
  );
}

/** Project page: choose which connected repository holds this project's code. */
export function RepoPicker({ projectId, value, canWrite }: { projectId: string; value: string | null; canWrite: boolean }) {
  const { org } = useCurrent();
  const gh = useGitHub(org.id);
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: async (repo: string) => {
      const { error } = await supabase.from('projects').update({ github_repo: repo || null }).eq('id', projectId);
      if (error) throw error;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['project', projectId] }),
  });
  if (gh.isLoading) return null;
  if (!gh.data) return <p className="text-sm text-muted-foreground">Connect GitHub in <Link className="text-primary underline" to="/settings">Settings</Link> to get root-cause analysis and fix pull requests.</p>;
  const repos = gh.data.metadata.repos ?? [];
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <span className="font-medium">Code repository</span>
      <Select className="h-9 w-auto min-w-64" aria-label="GitHub repository" value={value ?? ''} disabled={!canWrite || save.isPending}
        onChange={(e) => save.mutate(e.target.value)}>
        <option value="">Not linked</option>
        {value && !repos.includes(value) && <option value={value}>{value} (no access)</option>}
        {repos.map((r) => <option key={r} value={r}>{r}</option>)}
      </Select>
      {save.error && <span className="text-danger">{errorMessage(save.error)}</span>}
    </div>
  );
}

/** Landing page for the GitHub App "Setup URL" redirect. */
export function GitHubCallback() {
  const [params] = useSearchParams();
  const { org } = useCurrent();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [jobId, setJobId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const started = useRef(false);
  const installationId = Number(params.get('installation_id'));
  const code = params.get('code');
  const state = params.get('state');

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!installationId || !code) { setErr('GitHub did not return an authorization code. In the GitHub App settings, turn on "Request user authorization (OAuth) during installation", then try again.'); return; }
    if (state && state !== org.id) { setErr('This GitHub installation was started from a different workspace. Switch workspace and try again.'); return; }
    void supabase.rpc('request_github_link', { p_org: org.id, p_installation_id: installationId, p_code: code })
      .then(({ data, error }) => (error ? setErr(errorMessage(error)) : setJobId(data)));
  }, [installationId, code, state, org.id]);

  const job = useQuery({
    queryKey: ['job', jobId], enabled: !!jobId,
    refetchInterval: (q) => (['completed', 'failed'].includes(q.state.data?.status ?? '') ? false : 3000),
    queryFn: async () => (await supabase.from('jobs').select('status, error_message').eq('id', jobId!).single()).data,
  });
  useEffect(() => {
    if (job.data?.status === 'completed') { void qc.invalidateQueries({ queryKey: ['github'] }); nav('/settings'); }
  }, [job.data?.status, nav, qc]);

  return (
    <div className="mx-auto max-w-lg space-y-4 py-10">
      <h1 className="text-2xl font-semibold">Connecting GitHub</h1>
      {err ? <Alert>{err}</Alert> : job.data?.status === 'failed' ? <Alert>{job.data.error_message}</Alert> : (
        <Card className="space-y-3 p-5 text-sm"><Spinner /><p>Confirming the installation with GitHub… this takes about a minute.</p></Card>
      )}
      <Link className="text-sm text-primary underline" to="/settings">Back to Settings</Link>
      {job.data?.status === 'failed' && <Badge tone="danger">failed</Badge>}
    </div>
  );
}
