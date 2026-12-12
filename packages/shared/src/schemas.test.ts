import { describe, expect, it } from 'vitest';
import { environmentSchema, parseHttpUrl, planQuotasSchema, projectSchema } from './index';

describe('parseHttpUrl', () => {
  it('accepts http and https', () => {
    expect(parseHttpUrl('https://staging.example.com/app')).not.toBeNull();
    expect(parseHttpUrl('http://localhost:3000')).not.toBeNull();
  });
  it('rejects other schemes and embedded credentials', () => {
    expect(parseHttpUrl('file:///etc/passwd')).toBeNull();
    expect(parseHttpUrl('javascript:alert(1)')).toBeNull();
    expect(parseHttpUrl('https://user:pass@example.com')).toBeNull();
    expect(parseHttpUrl('not a url')).toBeNull();
  });
});

describe('schemas', () => {
  it('validates environments', () => {
    expect(environmentSchema.safeParse({ kind: 'staging', base_url: 'https://a.dev' }).success).toBe(true);
    expect(environmentSchema.safeParse({ kind: 'qa', base_url: 'https://a.dev' }).success).toBe(false);
  });
  it('validates github repo format', () => {
    const base = { name: 'Client A', technology_stack: [] };
    expect(projectSchema.safeParse({ ...base, github_repo: 'acme/site' }).success).toBe(true);
    expect(projectSchema.safeParse({ ...base, github_repo: 'https://github.com/acme/site' }).success).toBe(false);
  });
  it('validates plan quotas', () => {
    expect(planQuotasSchema.safeParse({ max_projects: 1 }).success).toBe(false);
  });
});
