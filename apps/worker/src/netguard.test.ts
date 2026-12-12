import { describe, expect, it } from 'vitest';
import { BlockedAddressError, checkUrlShape, isPublicAddress, redact, resolvePublic } from './netguard';
import { resolveUrl } from './interpreter';
import { baselineTests } from './generate';

describe('isPublicAddress', () => {
  it('blocks private, loopback, link-local, metadata and CGNAT ranges', () => {
    for (const ip of ['127.0.0.1', '10.0.0.5', '172.16.3.4', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
      '::1', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1', '::ffff:169.254.169.254']) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
  });
  it('allows public addresses', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) expect(isPublicAddress(ip), ip).toBe(true);
  });
});

describe('resolvePublic', () => {
  it('rejects literal internal IPs and localhost', async () => {
    await expect(resolvePublic('169.254.169.254')).rejects.toBeInstanceOf(BlockedAddressError);
    await expect(resolvePublic('[::1]')).rejects.toBeInstanceOf(BlockedAddressError);
    await expect(resolvePublic('localhost')).rejects.toBeInstanceOf(BlockedAddressError);
  });
  it('allows private targets only when explicitly enabled', async () => {
    await expect(resolvePublic('127.0.0.1', true)).resolves.toMatchObject({ address: '127.0.0.1' });
  });
});

describe('checkUrlShape', () => {
  it('rejects non-http schemes, credentials and odd ports', () => {
    expect(() => checkUrlShape('file:///etc/passwd')).toThrow();
    expect(() => checkUrlShape('https://u:p@example.com')).toThrow();
    expect(() => checkUrlShape('http://example.com:6379')).toThrow();
    expect(checkUrlShape('https://example.com/a').hostname).toBe('example.com');
  });
});

describe('resolveUrl', () => {
  it('keeps navigation on the environment origin', () => {
    expect(resolveUrl('https://app.example.com/base', '/login')).toBe('https://app.example.com/login');
    expect(() => resolveUrl('https://app.example.com', 'https://evil.example.net/')).toThrow();
    expect(() => resolveUrl('https://app.example.com', '//evil.example.net/')).toThrow();
  });
});

describe('redact', () => {
  it('removes tokens from URLs and headers', () => {
    expect(redact('https://x.com/cb?code=abc123&state=1')).toBe('https://x.com/cb?code=[REDACTED]&state=1');
    expect(redact('Authorization: Bearer abc.def')).toContain('[REDACTED]');
  });
});

describe('baselineTests', () => {
  it('creates stable, valid tests per page', () => {
    const tests = baselineTests([{
      url: 'https://a.com/', path: '/', title: 'Home', status: 200, links: ['https://a.com/about'], headings: [], consoleErrors: [], screenshot: null,
      elements: [], forms: [{ selector: 'form', action: null, method: 'post', submit: 'Send', fields: [{ name: 'email', type: 'email', label: 'Email', required: true }] }],
    }]);
    const keys = tests.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('loads:/');
    expect(keys).toContain('form-required:/:0');
    expect(tests.find((t) => t.key === 'loads:/')?.severity).toBe('critical');
  });
});
