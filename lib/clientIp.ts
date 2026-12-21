/**
 * Trusted client IP resolution for API rate limiters (#1337).
 *
 * `TRUSTED_PROXY_HOPS` is the number of trusted reverse proxies in front of the
 * app (default 1). The client IP is the entry that many positions from the
 * RIGHT of `x-forwarded-for`, so entries a client prepends (spoofing) are
 * ignored. `0` means no proxy is trusted and `x-forwarded-for` is ignored.
 *
 * When no valid IP can be resolved, a per-request-unique key is returned
 * (never a shared constant), so unidentifiable clients cannot share a bucket.
 *
 * An invalid `TRUSTED_PROXY_HOPS` throws a typed `ClientIpConfigError`.
 */
import { isIP } from "net";

export class ClientIpConfigError extends Error {
  readonly code = "INVALID_TRUSTED_PROXY_HOPS";
  constructor(value: string) {
    super(`TRUSTED_PROXY_HOPS must be an integer between 0 and 10, got "${value}"`);
    this.name = "ClientIpConfigError";
  }
}

export const DEFAULT_TRUSTED_PROXY_HOPS = 1;
const MAX_HOPS = 10;

export function getTrustedProxyHops(raw: string | undefined = process.env.TRUSTED_PROXY_HOPS): number {
  if (raw === undefined) return DEFAULT_TRUSTED_PROXY_HOPS;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) throw new ClientIpConfigError(raw);
  const n = Number(trimmed);
  if (n > MAX_HOPS) throw new ClientIpConfigError(raw);
  return n;
}

/** Strip brackets / port and validate as IPv4 or IPv6; returns null if invalid. */
function normalizeIp(entry: string): string | null {
  let v = entry.trim();
  if (!v) return null;
  const bracket = v.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (bracket) v = bracket[1];
  else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(v)) v = v.slice(0, v.lastIndexOf(":"));
  return isIP(v) ? v.toLowerCase() : null;
}

export function resolveClientIp(
  headers: Pick<Headers, "get">,
  hops: number = getTrustedProxyHops()
): string {
  const xff = headers.get("x-forwarded-for");
  if (hops > 0 && xff) {
    const parts = xff.split(",");
    const entry = parts[parts.length - hops];
    const ip = entry === undefined ? null : normalizeIp(entry);
    if (ip) return ip;
  }
  return `unresolved:${crypto.randomUUID()}`;
}
