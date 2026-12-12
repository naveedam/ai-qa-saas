import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import type { OrganizationRow, OrgRole, UserRow } from '@qa/shared';
import { supabase } from './supabase';

interface AuthState { session: Session | null; loading: boolean; recovering: boolean }
const AuthCtx = createContext<AuthState>({ session: null, loading: true, recovering: false });
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ session: null, loading: true, recovering: false });
  const qc = useQueryClient();
  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setState((s) => ({ ...s, session: data.session, loading: false })));
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      setState((s) => ({ session, loading: false, recovering: event === 'PASSWORD_RECOVERY' ? true : s.recovering }));
      if (event === 'SIGNED_OUT') qc.clear();
    });
    return () => data.subscription.unsubscribe();
  }, [qc]);
  return <AuthCtx.Provider value={state}>{children}</AuthCtx.Provider>;
}

export interface Membership { organization: OrganizationRow; role: OrgRole }
interface OrgState {
  profile: UserRow | null; memberships: Membership[]; current: Membership | null;
  setCurrentId: (id: string) => void; loading: boolean; error: Error | null; refetch: () => void;
}
const OrgCtx = createContext<OrgState | null>(null);
export const useOrg = () => {
  const v = useContext(OrgCtx);
  if (!v) throw new Error('useOrg outside OrgProvider');
  return v;
};
export const useCurrent = () => {
  const { current } = useOrg();
  if (!current) throw new Error('No organization selected');
  return { org: current.organization, role: current.role, canWrite: current.role !== 'viewer', isAdmin: current.role === 'owner' || current.role === 'admin' };
};

const KEY = 'qa.currentOrg';
export function OrgProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const uid = session?.user.id;
  const [selected, setSelected] = useState<string | null>(() => localStorage.getItem(KEY));
  const q = useQuery({
    queryKey: ['memberships', uid],
    enabled: Boolean(uid),
    queryFn: async () => {
      const [{ data: profile, error: e1 }, { data: members, error: e2 }] = await Promise.all([
        supabase.from('users').select('*').eq('id', uid!).maybeSingle(),
        supabase.from('organization_members').select('organization_id, role').eq('user_id', uid!),
      ]);
      if (e1) throw e1;
      if (e2) throw e2;
      const ids = (members ?? []).map((m) => m.organization_id);
      const { data: orgs, error: e3 } = ids.length
        ? await supabase.from('organizations').select('*').in('id', ids)
        : { data: [] as OrganizationRow[], error: null };
      if (e3) throw e3;
      const memberships: Membership[] = (members ?? []).flatMap((m) => {
        const organization = orgs?.find((o) => o.id === m.organization_id);
        return organization ? [{ organization, role: m.role }] : [];
      });
      return { profile, memberships };
    },
  });
  const memberships = q.data?.memberships ?? [];
  const current = memberships.find((m) => m.organization.id === selected) ?? memberships[0] ?? null;
  const setCurrentId = (id: string) => { localStorage.setItem(KEY, id); setSelected(id); };
  return (
    <OrgCtx.Provider value={{ profile: q.data?.profile ?? null, memberships, current, setCurrentId, loading: q.isLoading, error: q.error as Error | null, refetch: () => void q.refetch() }}>
      {children}
    </OrgCtx.Provider>
  );
}
