import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

/**
 * SSRF guard. Every request the browser makes goes through guardedFetch (see browser.ts), which resolves the
 * host, rejects non-public addresses and then connects to exactly the address it checked (DNS pinning), so a
 * DNS-rebinding answer between check and connect cannot reach an internal service.
 *
 * Defence in depth: production deployments must ALSO block private egress at the network level
 * (see docs/deployment.md). This module is not a substitute for that.
 */

const PUBLIC_RANGE = 'unicast';

export class BlockedAddressError extends Error {
  constructor(public readonly host: string, reason: string) {
    super(`Blocked request to ${host}: ${reason}`);
  }
}

export function isPublicAddress(ip: string): boolean {
  if (!ipaddr.isValid(ip)) return false;
  let addr = ipaddr.parse(ip);
  if (addr.kind() === 'ipv6' && (addr as ipaddr.IPv6).isIPv4MappedAddress()) {
    addr = (addr as ipaddr.IPv6).toIPv4Address();
  }
  if (addr.range() !== PUBLIC_RANGE) return false;
  if (addr.kind() === 'ipv4') {
    // ipaddr.js reports these as unicast; they are still not internet-routable or are cloud metadata adjacent.
    const blocked: Array<[string, number]> = [['100.64.0.0', 10], ['192.0.0.0', 24], ['198.18.0.0', 15], ['0.0.0.0', 8]];
    return !blocked.some(([net, bits]) => (addr as ipaddr.IPv4).match(ipaddr.IPv4.parse(net), bits));
  }
  return true;
}

export type ResolvedHost = { address: string; family: 4 | 6 };

export async function resolvePublic(host: string, allowPrivate = false): Promise<ResolvedHost> {
  const bare = host.replace(/^\[|\]$/g, '');
  const answers = isIP(bare)
    ? [{ address: bare, family: isIP(bare) as 4 | 6 }]
    : (await lookup(bare, { all: true, verbatim: true })).map((a) => ({ address: a.address, family: a.family as 4 | 6 }));
  if (answers.length === 0) throw new BlockedAddressError(host, 'no DNS answer');
  if (!allowPrivate) {
    // Every answer must be public, otherwise a resolver could alternate between a public and a private one.
    const bad = answers.find((a) => !isPublicAddress(a.address));
    if (bad) throw new BlockedAddressError(host, `resolves to non-public address ${bad.address}`);
  }
  return answers[0]!;
}

export function checkUrlShape(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new BlockedAddressError(url.host, `scheme ${url.protocol} not allowed`);
  if (url.username || url.password) throw new BlockedAddressError(url.host, 'credentials in URL');
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  if (![80, 443, 8080, 8443, 3000, 4173, 5173, 8000].includes(port)) {
    throw new BlockedAddressError(url.host, `port ${port} not allowed`);
  }
  return url;
}

/** Redact likely secrets from strings that end up in logs, results and defects. */
export function redact(text: string): string {
  return text
    .replace(/([?&](?:token|key|secret|password|passwd|pwd|auth|session|code|signature|sig)=)[^&#\s]+/gi, '$1[REDACTED]')
    .replace(/(authorization:\s*)(bearer\s+)?\S+/gi, '$1[REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[REDACTED_JWT]');
}
