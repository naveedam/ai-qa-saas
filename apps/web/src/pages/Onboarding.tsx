import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AI_TOOLS, TEAM_SIZES, TECHNOLOGIES, onboardingSchema } from '@qa/shared';
import { AuthShell } from '../components/AuthShell';
import { Alert, Button, ChipSelect, Field, Input, Select } from '../components/ui';
import { useOrg } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { errorMessage } from '../lib/utils';

export function Onboarding() {
  const { current, loading, error: loadError, setCurrentId } = useOrg();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [teamSize, setTeamSize] = useState<string>('2-5');
  const [tech, setTech] = useState<string[]>([]);
  const [tools, setTools] = useState<string[]>([]);
  const [projects, setProjects] = useState(1);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!loading && current) return <Navigate to="/" replace />;
  const blocked = loadError ? `Could not check for an existing workspace (${loadError.message}). Creating another may duplicate it.` : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = onboardingSchema.safeParse({ name, team_size: teamSize, technologies: tech, ai_tools: tools, active_projects: projects });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({}); setBusy(true);
    const v = parsed.data;
    const { data, error: err } = await supabase.rpc('create_organization', {
      p_name: v.name, p_team_size: v.team_size, p_technologies: v.technologies, p_ai_tools: v.ai_tools, p_active_projects: v.active_projects,
    });
    if (err) { setError(errorMessage(err)); setBusy(false); return; }
    setCurrentId(data);
    await qc.invalidateQueries({ queryKey: ['memberships'] });
    nav('/', { replace: true });
  };

  return (
    <AuthShell title="Set up your agency workspace" subtitle="This takes under a minute and tailors your defaults.">
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <Field label="Agency name" error={errors.name}><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Team size">
          <Select value={teamSize} onChange={(e) => setTeamSize(e.target.value)}>
            {TEAM_SIZES.map((s) => <option key={s} value={s}>{s} developers</option>)}
          </Select>
        </Field>
        <Field label="Development technologies" error={errors.technologies}><ChipSelect options={TECHNOLOGIES} value={tech} onChange={setTech} /></Field>
        <Field label="AI coding tools you use"><ChipSelect options={AI_TOOLS} value={tools} onChange={setTools} /></Field>
        <Field label="Active client projects">
          <Input type="number" min={0} max={1000} value={projects} onChange={(e) => setProjects(Number(e.target.value))} />
        </Field>
        {(error ?? blocked) && <Alert>{error ?? blocked}</Alert>}
        <Button className="w-full" disabled={busy || Boolean(loadError)}>{busy ? 'Creating workspace…' : 'Create workspace'}</Button>
      </form>
    </AuthShell>
  );
}
