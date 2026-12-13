import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AI_TOOLS, TEAM_SIZES, TECHNOLOGIES, formatPrice, onboardingSchema, passwordSchema } from '@qa/shared';
import { GitHubCard } from '../components/GitHub';
import { Alert, Badge, Button, Card, CardHeader, ChipSelect, Field, Input, Select, Spinner } from '../components/ui';
import { useCurrent, useOrg } from '../lib/auth';
import { usePlan } from '../lib/queries';
import { supabase } from '../lib/supabase';
import { errorMessage } from '../lib/utils';

type Msg = { tone: 'success' | 'danger'; text: string } | null;
const Notice = ({ m }: { m: Msg }) => (m ? <Alert tone={m.tone}>{m.text}</Alert> : null);

function AgencyCard() {
  const { org, isAdmin } = useCurrent();
  const qc = useQueryClient();
  const [name, setName] = useState(org.name);
  const [team, setTeam] = useState(org.team_size ?? '2-5');
  const [tech, setTech] = useState(org.technologies);
  const [tools, setTools] = useState(org.ai_tools);
  const [active, setActive] = useState(org.active_client_projects ?? 0);
  const [retention, setRetention] = useState(org.retention_days);
  const [msg, setMsg] = useState<Msg>(null);
  useEffect(() => { setName(org.name); }, [org.name]);
  const save = async () => {
    const parsed = onboardingSchema.safeParse({ name, team_size: team, technologies: tech, ai_tools: tools, active_projects: active });
    if (!parsed.success) return setMsg({ tone: 'danger', text: parsed.error.issues[0]?.message ?? 'Invalid input' });
    const { error } = await supabase.from('organizations').update({
      name: name.trim(), team_size: team, technologies: tech, ai_tools: tools, active_client_projects: active,
      retention_days: Math.min(730, Math.max(7, retention)),
    }).eq('id', org.id);
    if (error) return setMsg({ tone: 'danger', text: errorMessage(error) });
    await qc.invalidateQueries({ queryKey: ['memberships'] });
    setMsg({ tone: 'success', text: 'Workspace settings saved.' });
  };
  return (
    <Card>
      <CardHeader title="Agency profile" description={isAdmin ? 'Workspace-wide settings' : 'Only owners and admins can edit these settings'} />
      <fieldset disabled={!isAdmin} className="space-y-4 p-5">
        <Field label="Agency name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Team size"><Select value={team} onChange={(e) => setTeam(e.target.value)}>{TEAM_SIZES.map((s) => <option key={s}>{s}</option>)}</Select></Field>
        <Field label="Technologies"><ChipSelect options={TECHNOLOGIES} value={tech} onChange={setTech} /></Field>
        <Field label="AI coding tools"><ChipSelect options={AI_TOOLS} value={tools} onChange={setTools} /></Field>
        <Field label="Active client projects"><Input type="number" min={0} value={active} onChange={(e) => setActive(Number(e.target.value))} /></Field>
        <Field label="Data retention (days)" hint="Screenshots and run evidence older than this will be deleted automatically (retention job coming soon).">
          <Input type="number" min={7} max={730} value={retention} onChange={(e) => setRetention(Number(e.target.value))} />
        </Field>
        <Notice m={msg} />
        {isAdmin && <Button type="button" onClick={() => void save()}>Save changes</Button>}
      </fieldset>
    </Card>
  );
}

function ProfileCard() {
  const { profile } = useOrg();
  const qc = useQueryClient();
  const [name, setName] = useState(profile?.full_name ?? '');
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState<Msg>(null);
  const [pwMsg, setPwMsg] = useState<Msg>(null);
  return (
    <Card>
      <CardHeader title="Your profile" description={profile?.email} />
      <div className="space-y-4 p-5">
        <Field label="Full name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Notice m={msg} />
        <Button type="button" onClick={() => void (async () => {
          const { error } = await supabase.from('users').update({ full_name: name.trim() }).eq('id', profile!.id);
          if (error) return setMsg({ tone: 'danger', text: errorMessage(error) });
          await qc.invalidateQueries({ queryKey: ['memberships'] });
          setMsg({ tone: 'success', text: 'Profile updated.' });
        })()}>Save profile</Button>
        <hr className="border-border" />
        <Field label="New password" hint="At least 10 characters"><Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        <Notice m={pwMsg} />
        <Button type="button" variant="outline" onClick={() => void (async () => {
          const ok = passwordSchema.safeParse(pw);
          if (!ok.success) return setPwMsg({ tone: 'danger', text: ok.error.issues[0]?.message ?? 'Invalid password' });
          const { error } = await supabase.auth.updateUser({ password: pw });
          if (error) return setPwMsg({ tone: 'danger', text: error.message });
          setPw(''); setPwMsg({ tone: 'success', text: 'Password updated.' });
        })()}>Change password</Button>
      </div>
    </Card>
  );
}

function PlanCard() {
  const { org } = useCurrent();
  const q = usePlan(org.id);
  if (q.isLoading) return <Card><Spinner /></Card>;
  if (!q.data) return null;
  const { plan, quotas, runsUsed } = q.data;
  const pct = Math.min(100, (runsUsed / quotas.monthly_test_runs) * 100);
  return (
    <Card>
      <CardHeader title="Plan & usage" action={<Badge tone="primary">{plan.name} · {formatPrice(plan.price_cents)}</Badge>} />
      <div className="space-y-4 p-5 text-sm">
        <div>
          <div className="mb-1 flex justify-between"><span>Test runs this month</span><span>{runsUsed} / {quotas.monthly_test_runs}</span></div>
          <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary" style={{ width: `${pct}%` }} /></div>
        </div>
        <ul className="grid gap-1 text-muted-foreground sm:grid-cols-2">
          <li>Projects: up to {quotas.max_projects}</li>
          <li>AI analysis: {quotas.ai_analysis}</li>
          <li>Fix suggestions: {quotas.fix_suggestions ? 'included' : 'not included'}</li>
          <li>Regression verification: {quotas.regression_verification ? 'included' : 'not included'}</li>
          <li>QA report export: {quotas.report_export ? 'included' : 'not included'}</li>
        </ul>
        <p className="text-xs text-muted-foreground">Self-service upgrades and billing arrive in Phase 5.</p>
      </div>
    </Card>
  );
}

export function SettingsPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <div className="grid gap-6 lg:grid-cols-2">
        <AgencyCard />
        <div className="space-y-6"><ProfileCard /><GitHubCard /><PlanCard /></div>
      </div>
    </div>
  );
}
