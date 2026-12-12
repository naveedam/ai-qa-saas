import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { passwordSchema } from '@qa/shared';
import { AuthShell } from '../components/AuthShell';
import { Alert, Button, Field, Input } from '../components/ui';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { errorMessage } from '../lib/utils';

function useForm(action: (f: FormData) => Promise<string | void>) {
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null); setInfo(null); setBusy(true);
    try { const msg = await action(new FormData(e.currentTarget)); if (msg) setInfo(msg); }
    catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  };
  return { error, info, busy, submit };
}

export function Login() {
  const { session } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const f = useForm(async (d) => {
    const { error } = await supabase.auth.signInWithPassword({ email: String(d.get('email')), password: String(d.get('password')) });
    if (error) throw error;
    nav((loc.state as { from?: string } | null)?.from ?? '/', { replace: true });
  });
  if (session) return <Navigate to="/" replace />;
  return (
    <AuthShell title="Sign in" subtitle="Welcome back to your agency workspace."
      footer={<>New here? <Link className="text-primary underline" to="/register">Create an account</Link></>}>
      <form onSubmit={f.submit} className="space-y-4">
        <Field label="Email"><Input name="email" type="email" required autoComplete="email" /></Field>
        <Field label="Password"><Input name="password" type="password" required autoComplete="current-password" /></Field>
        {f.error && <Alert>{f.error}</Alert>}
        <Button className="w-full" disabled={f.busy}>{f.busy ? 'Signing in…' : 'Sign in'}</Button>
        <p className="text-center text-sm"><Link className="text-primary underline" to="/forgot-password">Forgot password?</Link></p>
      </form>
    </AuthShell>
  );
}

export function Register() {
  const { session } = useAuth();
  const f = useForm(async (d) => {
    const password = String(d.get('password'));
    const parsed = passwordSchema.safeParse(password);
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message);
    const { data, error } = await supabase.auth.signUp({
      email: String(d.get('email')), password,
      options: { data: { full_name: String(d.get('full_name')) }, emailRedirectTo: window.location.origin },
    });
    if (error) throw error;
    if (!data.session) return 'Check your inbox to confirm your email address, then sign in.';
  });
  if (session) return <Navigate to="/" replace />;
  return (
    <AuthShell title="Create your account" subtitle="Start on the Free plan. No card required."
      footer={<>Already registered? <Link className="text-primary underline" to="/login">Sign in</Link></>}>
      <form onSubmit={f.submit} className="space-y-4">
        <Field label="Full name"><Input name="full_name" required autoComplete="name" /></Field>
        <Field label="Work email"><Input name="email" type="email" required autoComplete="email" /></Field>
        <Field label="Password" hint="At least 10 characters"><Input name="password" type="password" required autoComplete="new-password" /></Field>
        {f.error && <Alert>{f.error}</Alert>}
        {f.info && <Alert tone="success">{f.info}</Alert>}
        <Button className="w-full" disabled={f.busy}>{f.busy ? 'Creating…' : 'Create account'}</Button>
      </form>
    </AuthShell>
  );
}

export function ForgotPassword() {
  const f = useForm(async (d) => {
    const { error } = await supabase.auth.resetPasswordForEmail(String(d.get('email')), { redirectTo: `${window.location.origin}/reset-password` });
    if (error) throw error;
    return 'If that address has an account, a reset link is on its way.';
  });
  return (
    <AuthShell title="Reset your password" subtitle="We'll email you a reset link."
      footer={<Link className="text-primary underline" to="/login">Back to sign in</Link>}>
      <form onSubmit={f.submit} className="space-y-4">
        <Field label="Email"><Input name="email" type="email" required /></Field>
        {f.error && <Alert>{f.error}</Alert>}
        {f.info && <Alert tone="success">{f.info}</Alert>}
        <Button className="w-full" disabled={f.busy}>Send reset link</Button>
      </form>
    </AuthShell>
  );
}

export function ResetPassword() {
  const { session, recovering, loading } = useAuth();
  const nav = useNavigate();
  const f = useForm(async (d) => {
    const password = String(d.get('password'));
    const parsed = passwordSchema.safeParse(password);
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message);
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
    nav('/', { replace: true });
  });
  if (!loading && !session && !recovering) return <Navigate to="/forgot-password" replace />;
  return (
    <AuthShell title="Choose a new password">
      <form onSubmit={f.submit} className="space-y-4">
        <Field label="New password" hint="At least 10 characters"><Input name="password" type="password" required autoComplete="new-password" /></Field>
        {f.error && <Alert>{f.error}</Alert>}
        <Button className="w-full" disabled={f.busy}>Update password</Button>
      </form>
    </AuthShell>
  );
}
