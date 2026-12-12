import { describe, expect, it } from 'vitest';
import { describeStep, generatedTestSchema, stepsSchema } from './steps';

describe('stepsSchema', () => {
  it('accepts a valid step list', () => {
    const steps = stepsSchema.parse([
      { action: 'goto', path: '/login' },
      { action: 'fill', target: { label: 'Email' }, value: 'qa+test@example.com' },
      { action: 'click', target: { role: 'button', name: 'Sign in' } },
      { action: 'expectUrl', contains: '/dashboard' },
    ]);
    expect(steps.map(describeStep)[2]).toBe('Click button "Sign in"');
  });
  it('rejects unknown actions and empty lists (LLM output is never trusted)', () => {
    expect(stepsSchema.safeParse([{ action: 'eval', code: 'fetch("/")' }]).success).toBe(false);
    expect(stepsSchema.safeParse([]).success).toBe(false);
    expect(generatedTestSchema.safeParse({ title: 'x', expected_outcome: 'ok', steps: [] }).success).toBe(false);
  });
});
