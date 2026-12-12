import { useState } from 'react';
import { NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { Bug, FolderKanban, LayoutDashboard, LogOut, Menu, Settings, ShieldCheck, X } from 'lucide-react';
import { useAuth, useOrg } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { cn } from '../lib/utils';
import { Spinner } from './ui';

const nav = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/projects', label: 'Projects', icon: FolderKanban },
  { to: '/defects', label: 'Defects', icon: Bug },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function RequireAuth() {
  const { session, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Spinner />;
  if (!session) return <Navigate to="/login" state={{ from: loc.pathname }} replace />;
  return <Outlet />;
}

export function RequireOrg() {
  const { current, loading, error, refetch } = useOrg();
  if (loading) return <Spinner />;
  if (error) {
    return (
      <div className="mx-auto max-w-lg space-y-3 p-10">
        <h1 className="text-xl font-semibold">Couldn't load your workspace</h1>
        <p className="rounded-md border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{error.message}</p>
        <button className="rounded-md border border-border px-4 py-2 text-sm" onClick={refetch}>Try again</button>
      </div>
    );
  }
  if (!current) return <Navigate to="/onboarding" replace />;
  return <Layout />;
}

function Layout() {
  const [open, setOpen] = useState(false);
  const { current, memberships, setCurrentId, profile } = useOrg();
  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 px-5 py-5">
        <ShieldCheck className="h-6 w-6 text-primary" />
        <span className="text-lg font-semibold">QA Pilot</span>
      </div>
      {memberships.length > 1 && (
        <select aria-label="Workspace" value={current?.organization.id} onChange={(e) => setCurrentId(e.target.value)}
          className="mx-3 mb-2 h-9 rounded-md border border-border bg-white px-2 text-sm">
          {memberships.map((m) => <option key={m.organization.id} value={m.organization.id}>{m.organization.name}</option>)}
        </select>
      )}
      <nav className="flex-1 space-y-1 px-3">
        {nav.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} onClick={() => setOpen(false)}
            className={({ isActive }) => cn('flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium',
              isActive ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
            <Icon className="h-4 w-4" /> {label}
          </NavLink>
        ))}
      </nav>
      <div className="border-t border-border p-3">
        <p className="truncate px-2 text-sm font-medium">{current?.organization.name}</p>
        <p className="truncate px-2 pb-2 text-xs text-muted-foreground">{profile?.email}</p>
        <button onClick={() => void supabase.auth.signOut()}
          className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-sm text-muted-foreground hover:bg-muted">
          <LogOut className="h-4 w-4" /> Sign out
        </button>
      </div>
    </div>
  );
  return (
    <div className="min-h-screen lg:flex">
      <aside className="hidden w-60 shrink-0 border-r border-border bg-white lg:block">{sidebar}</aside>
      <header className="flex items-center justify-between border-b border-border bg-white px-4 py-3 lg:hidden">
        <span className="flex items-center gap-2 font-semibold"><ShieldCheck className="h-5 w-5 text-primary" />QA Pilot</span>
        <button aria-label="Toggle menu" onClick={() => setOpen(!open)}>{open ? <X /> : <Menu />}</button>
      </header>
      {open && <div className="fixed inset-x-0 top-[53px] bottom-0 z-20 bg-white lg:hidden">{sidebar}</div>}
      <main className="min-w-0 flex-1 p-4 sm:p-8"><div className="mx-auto max-w-6xl"><Outlet /></div></main>
    </div>
  );
}
