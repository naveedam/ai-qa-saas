import { generateKeyPairSync, createVerify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { applyEdits, fixSchema, isEditable, unifiedDiff } from './remediate';
import { config } from './config';
import { appJwt } from './github';

describe('isEditable', () => {
  it('blocks CI, secrets, lockfiles, build output and path tricks', () => {
    for (const p of ['.github/workflows/ci.yml', '.env', 'app/.env.local', 'package-lock.json', 'node_modules/x/index.js',
      'dist/app.js', 'keys/server.pem', '../etc/passwd', '/abs.ts', 'config/credentials.json', 'logo.png']) {
      expect(isEditable(p), p).toBe(false);
    }
    for (const p of ['src/App.tsx', 'pages/contact.vue', 'app/models/user.rb', 'README.md']) expect(isEditable(p), p).toBe(true);
  });
});

describe('applyEdits', () => {
  const files = new Map([['src/a.ts', 'const x = 1;\nconst y = 2;\nconst y2 = 2;\n']]);
  it('applies an exact, unique edit', () => {
    const r = applyEdits(files, [{ path: 'src/a.ts', search: 'const x = 1;', replace: 'const x = 10;' }]);
    expect(r.error).toBeNull();
    expect(r.files.get('src/a.ts')).toContain('const x = 10;');
    expect(unifiedDiff(files, r.files)).toContain('+const x = 10;');
  });
  it('rejects non-matching, ambiguous, unknown-file and protected edits', () => {
    expect(applyEdits(files, [{ path: 'src/a.ts', search: 'nope', replace: '' }]).error).toMatch(/does not match/);
    expect(applyEdits(files, [{ path: 'src/a.ts', search: '= 2;', replace: '= 3;' }]).error).toMatch(/ambiguous/);
    expect(applyEdits(files, [{ path: 'src/b.ts', search: 'x', replace: 'y' }]).error).toMatch(/not analysed/);
    expect(applyEdits(files, [{ path: '.github/workflows/x.yml', search: 'x', replace: 'y' }]).error).toMatch(/protected/);
  });
  it('validates AI output shape', () => {
    expect(fixSchema.safeParse({ root_cause: 'short', confidence: 'high' }).success).toBe(false);
    expect(fixSchema.safeParse({ root_cause: 'The button handler throws.', confidence: 'certain' }).success).toBe(false);
    expect(fixSchema.parse({ root_cause: 'The button handler throws.', confidence: 'low' }).edits).toEqual([]);
  });
});

describe('appJwt', () => {
  it('signs a valid RS256 GitHub App token', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    config.github.appId = '123';
    config.github.privateKey = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString().replace(/\n/g, '\\n');
    const [h, b, s] = appJwt().split('.');
    const ok = createVerify('RSA-SHA256').update(`${h}.${b}`).verify(publicKey, Buffer.from(s!, 'base64url'));
    expect(ok).toBe(true);
    expect(JSON.parse(Buffer.from(b!, 'base64url').toString()).iss).toBe('123');
  });
});
