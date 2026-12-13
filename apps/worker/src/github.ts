import { createSign } from 'node:crypto';
import { config } from './config';

/** Minimal GitHub App client: app JWT → installation token → REST calls. No third-party SDK. */

const API = 'https://api.github.com';

function b64url(input: Buffer | string) {
  return Buffer.from(input).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export function appJwt(): string {
  const { appId, privateKey } = config.github;
  if (!appId || !privateKey) throw new Error('GitHub App is not configured (GITHUB_APP_ID / GITHUB_APP_PRIVATE_KEY)');
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId }));
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(privateKey.replace(/\\n/g, '\n'));
  return `${head}.${body}.${b64url(sig)}`;
}

export class GitHubError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function gh<T = unknown>(token: string, method: string, path: string, body?: unknown, scheme = 'Bearer'): Promise<T> {
  const res = await fetch(path.startsWith('http') ? path : `${API}${path}`, {
    method,
    headers: {
      Authorization: `${scheme} ${token}`, Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'qa-pilot',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let msg = text.slice(0, 300);
    try { msg = (JSON.parse(text) as { message?: string }).message ?? msg; } catch { /* keep text */ }
    throw new GitHubError(res.status, `GitHub ${method} ${path.split('?')[0]} → ${res.status}: ${msg}`);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export async function installationToken(installationId: number): Promise<string> {
  const r = await gh<{ token: string }>(appJwt(), 'POST', `/app/installations/${installationId}/access_tokens`);
  return r.token;
}

export async function installationAccount(installationId: number): Promise<string> {
  const r = await gh<{ account: { login: string } | null }>(appJwt(), 'GET', `/app/installations/${installationId}`);
  return r.account?.login ?? 'unknown';
}

export async function listInstallationRepos(token: string): Promise<string[]> {
  const out: string[] = [];
  for (let page = 1; page <= 10; page++) {
    const r = await gh<{ repositories: Array<{ full_name: string }>; total_count: number }>(token, 'GET', `/installation/repositories?per_page=100&page=${page}`);
    out.push(...r.repositories.map((x) => x.full_name));
    if (out.length >= r.total_count || r.repositories.length === 0) break;
  }
  return out;
}

/** Exchange the one-time code from the install redirect for a user token (proves who installed the app). */
export async function exchangeOAuthCode(code: string): Promise<string> {
  const { clientId, clientSecret } = config.github;
  if (!clientId || !clientSecret) throw new Error('GitHub App OAuth is not configured (GITHUB_APP_CLIENT_ID / GITHUB_APP_CLIENT_SECRET)');
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'qa-pilot' },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
  });
  const body = (await res.json()) as { access_token?: string; error_description?: string };
  if (!body.access_token) throw new Error(`GitHub sign-in failed: ${body.error_description ?? 'code expired or already used'}`);
  return body.access_token;
}

export async function userCanAccessInstallation(userToken: string, installationId: number): Promise<boolean> {
  for (let page = 1; page <= 5; page++) {
    const r = await gh<{ installations: Array<{ id: number }> }>(userToken, 'GET', `/user/installations?per_page=100&page=${page}`);
    if (r.installations.some((i) => i.id === installationId)) return true;
    if (r.installations.length < 100) break;
  }
  return false;
}

export type RepoFile = { path: string; content: string; sha: string };

export async function repoHead(token: string, repo: string): Promise<{ branch: string; sha: string }> {
  const r = await gh<{ default_branch: string }>(token, 'GET', `/repos/${repo}`);
  const c = await gh<{ sha: string }>(token, 'GET', `/repos/${repo}/commits/${encodeURIComponent(r.default_branch)}`);
  return { branch: r.default_branch, sha: c.sha };
}

export async function repoTree(token: string, repo: string, sha: string): Promise<Array<{ path: string; size: number }>> {
  const r = await gh<{ tree: Array<{ path: string; type: string; size?: number }>; truncated: boolean }>(token, 'GET', `/repos/${repo}/git/trees/${sha}?recursive=1`);
  return r.tree.filter((t) => t.type === 'blob').map((t) => ({ path: t.path, size: t.size ?? 0 }));
}

export async function readFile(token: string, repo: string, path: string, ref: string): Promise<RepoFile | null> {
  try {
    const r = await gh<{ content?: string; encoding?: string; sha: string; type: string }>(token, 'GET',
      `/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${ref}`);
    if (r.type !== 'file' || r.encoding !== 'base64' || r.content === undefined) return null;
    return { path, content: Buffer.from(r.content, 'base64').toString('utf8'), sha: r.sha };
  } catch (e) {
    if (e instanceof GitHubError && e.status === 404) return null;
    throw e;
  }
}
