import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import { Card } from '../components/ui';
import { ProjectForm } from '../components/ProjectForm';
import { useAuth, useCurrent } from '../lib/auth';
import { supabase } from '../lib/supabase';

export function ProjectNew() {
  const { org, canWrite } = useCurrent();
  const { session } = useAuth();
  const nav = useNavigate();
  const qc = useQueryClient();
  if (!canWrite) return <Navigate to="/projects" replace />;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold">New client project</h1>
      <Card className="p-6">
        <ProjectForm withEnvironment submitLabel="Create project" onCancel={() => nav('/projects')}
          onSubmit={async (v) => {
            const { data: project, error } = await supabase.from('projects').insert({
              organization_id: org.id, name: v.name.trim(), description: v.description.trim() || null,
              technology_stack: v.technology_stack, github_repo: v.github_repo.trim() || null, owner_id: session?.user.id ?? null,
            }).select().single();
            if (error) throw error;
            if (v.env) {
              const { error: e2 } = await supabase.from('project_environments').insert({
                organization_id: org.id, project_id: project.id, kind: v.env.kind, base_url: v.env.base_url.trim(), is_primary: true,
              });
              if (e2) throw new Error(`Project created, but the environment could not be saved: ${e2.message}`);
            }
            await qc.invalidateQueries({ queryKey: ['projects'] });
            await qc.invalidateQueries({ queryKey: ['dashboard'] });
            nav(`/projects/${project.id}`);
          }} />
      </Card>
    </div>
  );
}
