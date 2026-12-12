import { z } from 'zod';
import { AI_TOOLS, ENVIRONMENT_KINDS, TEAM_SIZES, TECHNOLOGIES } from './constants';

/** Client-side URL check. Authoritative SSRF protection happens server-side before any browser navigation. */
export function parseHttpUrl(input: string): URL | null {
  try {
    const url = new URL(input.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null; // never store credentials inside URLs
    return url;
  } catch {
    return null;
  }
}

export const httpUrlSchema = z
  .string()
  .trim()
  .refine((v) => parseHttpUrl(v) !== null, 'Enter a valid http(s) URL without embedded credentials');

export const onboardingSchema = z.object({
  name: z.string().trim().min(2, 'Agency name must be at least 2 characters').max(80),
  team_size: z.enum(TEAM_SIZES),
  technologies: z.array(z.enum(TECHNOLOGIES)).min(1, 'Pick at least one technology'),
  ai_tools: z.array(z.enum(AI_TOOLS)),
  active_projects: z.number().int().min(0).max(1000),
});
export type OnboardingInput = z.infer<typeof onboardingSchema>;

export const projectSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  description: z.string().trim().max(500).optional(),
  technology_stack: z.array(z.string()).max(12),
  github_repo: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, 'Use the format owner/repository')
    .optional()
    .or(z.literal('')),
});
export type ProjectInput = z.infer<typeof projectSchema>;

export const environmentSchema = z.object({
  kind: z.enum(ENVIRONMENT_KINDS),
  base_url: httpUrlSchema,
});
export type EnvironmentInput = z.infer<typeof environmentSchema>;

export const passwordSchema = z.string().min(10, 'Use at least 10 characters').max(128);
