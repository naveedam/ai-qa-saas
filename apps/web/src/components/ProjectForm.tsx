import { useState } from 'react';
import { ENVIRONMENT_KINDS, TECHNOLOGIES, environmentSchema, projectSchema, type EnvironmentKind } from '@qa/shared';
import { Alert, Button, ChipSelect, Field, Input, Select, Textarea } from './ui';
import { errorMessage } from '../lib/utils';

export interface ProjectFormValues { name: string; description: string; technology_stack: string[]; github_repo: string }
export interface NewProjectSubmit extends ProjectFormValues { env?: { kind: EnvironmentKind; base_url: string } }

export function ProjectForm({ initial, withEnvironment, submitLabel, onSubmit, onCancel }: {
  initial?: ProjectFormValues; withEnvironment?: boolean; submitLabel: string;
  onSubmit: (v: NewProjectSubmit) => Promise<void>; onCancel: () => void;
}) {
  const [v, setV] = useState<ProjectFormValues>(initial ?? { name: '', description: '', technology_stack: [], github_repo: '' });
  const [kind, setKind] = useState<EnvironmentKind>('staging');
  const [url, setUrl] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const p = projectSchema.safeParse(v);
    const env = withEnvironment ? environmentSchema.safeParse({ kind, base_url: url }) : null;
    const errs: Record<string, string> = {};
    if (!p.success) p.error.issues.forEach((i) => { errs[String(i.path[0])] = i.message; });
    if (env && !env.success) errs.base_url = env.error.issues[0]?.message ?? 'Invalid URL';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try { await onSubmit({ ...v, env: env?.success ? env.data : undefined }); }
    catch (err) { setError(errorMessage(err)); setBusy(false); }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-5">
      <Field label="Project name" error={errors.name}><Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
      <Field label="Description" error={errors.description}><Textarea value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></Field>
      <Field label="Technology stack"><ChipSelect options={TECHNOLOGIES} value={v.technology_stack} onChange={(t) => setV({ ...v, technology_stack: t })} /></Field>
      <Field label="GitHub repository (optional)" error={errors.github_repo} hint="owner/repository. Connected via a GitHub App in Phase 3.">
        <Input placeholder="acme/client-site" value={v.github_repo} onChange={(e) => setV({ ...v, github_repo: e.target.value })} />
      </Field>
      {withEnvironment && (
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <Field label="Environment">
            <Select value={kind} onChange={(e) => setKind(e.target.value as EnvironmentKind)}>
              {ENVIRONMENT_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
            </Select>
          </Field>
          <Field label="Application URL" error={errors.base_url}><Input placeholder="https://staging.client.com" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
        </div>
      )}
      {error && <Alert>{error}</Alert>}
      <div className="flex gap-3">
        <Button disabled={busy}>{busy ? 'Saving…' : submitLabel}</Button>
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
