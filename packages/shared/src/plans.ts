import { z } from 'zod';

/** Shape of plans.quotas (jsonb). The database `plans` table is the source of truth; edit quotas there. */
export const planQuotasSchema = z.object({
  max_projects: z.number().int().positive(),
  monthly_test_runs: z.number().int().positive(),
  ai_analysis: z.enum(['limited', 'full']),
  fix_suggestions: z.boolean(),
  regression_verification: z.boolean(),
  report_export: z.boolean(),
  team_access: z.boolean(),
});
export type PlanQuotas = z.infer<typeof planQuotasSchema>;

export const formatPrice = (cents: number): string =>
  cents === 0 ? 'Free' : `$${(cents / 100).toFixed(0)}/month`;
