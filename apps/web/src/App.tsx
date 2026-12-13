import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, OrgProvider } from './lib/auth';
import { isConfigured } from './lib/supabase';
import { RequireAuth, RequireOrg } from './components/Layout';
import { ForgotPassword, Login, Register, ResetPassword } from './pages/Auth';
import { Onboarding } from './pages/Onboarding';
import { Dashboard } from './pages/Dashboard';
import { Projects } from './pages/Projects';
import { ProjectNew } from './pages/ProjectNew';
import { ProjectDetail } from './pages/ProjectDetail';
import { SettingsPage } from './pages/Settings';
import { RunDetail } from './pages/RunDetail';
import { Defects } from './pages/Defects';
import { GitHubCallback } from './components/GitHub';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

export default function App() {
  if (!isConfigured) {
    return (
      <div className="mx-auto max-w-lg p-10">
        <h1 className="text-xl font-semibold">Configuration required</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> in <code>apps/web/.env.local</code> (see <code>.env.example</code>), then restart the dev server.
        </p>
      </div>
    );
  }
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <OrgProvider>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/register" element={<Register />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route element={<RequireAuth />}>
                <Route path="/onboarding" element={<Onboarding />} />
                <Route element={<RequireOrg />}>
                  <Route index element={<Dashboard />} />
                  <Route path="/projects" element={<Projects />} />
                  <Route path="/projects/new" element={<ProjectNew />} />
                  <Route path="/projects/:id" element={<ProjectDetail />} />
                  <Route path="/runs/:id" element={<RunDetail />} />
                  <Route path="/defects" element={<Defects />} />
                  <Route path="/github/callback" element={<GitHubCallback />} />
                  <Route path="/settings" element={<SettingsPage />} />
                </Route>
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </OrgProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
