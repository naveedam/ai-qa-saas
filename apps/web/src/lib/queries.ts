import { useQuery } from '@tanstack/react-query';
import { planQuotasSchema } from '@qa/shared';
import { supabase } from './supabase';

export function usePlan(orgId: string) {
  return useQuery({
    queryKey: ['plan', orgId],
    queryFn: async () => {
      const { data: sub, error } = await supabase.from('subscriptions').select('*').eq('organization_id', orgId).maybeSingle();
      if (error) throw error;
      const { data: plan, error: e2 } = await supabase.from('plans').select('*').eq('key', sub?.plan_key ?? 'free').single();
      if (e2) throw e2;
      const start = sub?.current_period_start ?? new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
      const { data: usage, error: e3 } = await supabase.from('usage_events').select('quantity').eq('organization_id', orgId).eq('kind', 'test_run').gte('occurred_at', start);
      if (e3) throw e3;
      return { plan, quotas: planQuotasSchema.parse(plan.quotas), runsUsed: (usage ?? []).reduce((n, u) => n + u.quantity, 0) };
    },
  });
}
