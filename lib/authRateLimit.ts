/**
 * Per-IP rate limiter for /api/auth/challenge and /api/auth/verify (#1333).
 *
 * Same style as the feedback/upload limiters: in-memory fixed window,
 * 429 + Retry-After. Single-instance only — use a shared store (Redis) for
 * multi-instance deploys (docs/architecture.md#redis-migration-for-rate-limiting-and-shared-state).
 *
 * Env (invalid / non-positive values fall back to the default with a warning):
 *   AUTH_RATE_LIMIT_MAX        requests per window per IP (default 20)
 *   AUTH_RATE_LIMIT_WINDOW_MS  window length in ms (default 60000)
 */
import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/logger";

export const DEFAULT_AUTH_RATE_LIMIT_MAX = 20;
export const DEFAULT_AUTH_RATE_LIMIT_WINDOW_MS = 60_000;

function positiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    logger.warn(`Invalid ${name}="${raw}"; using default ${fallback}`);
    return fallback;
  }
  return n;
}

interface Entry {
  count: number;
  resetAt: number;
}
const stores = new Map<string, Map<string, Entry>>();

function clientKey(req: NextRequest): string {
  // Rightmost x-forwarded-for entry is the one appended by our own proxy;
  // leftmost entries are client-controlled and spoofable.
  const parts = (req.headers.get("x-forwarded-for") ?? "").split(",");
  const ip = parts[parts.length - 1]?.trim() || req.headers.get("x-real-ip")?.trim();
  // No identifiable IP: per-request-unique key, never a shared bucket.
  return ip || `unresolved:${crypto.randomUUID()}`;
}

/** Returns a 429 response when the caller is over the limit, otherwise null. */
export function checkAuthRateLimit(req: NextRequest, scope: string): NextResponse | null {
  const max = positiveInt("AUTH_RATE_LIMIT_MAX", DEFAULT_AUTH_RATE_LIMIT_MAX);
  const windowMs = positiveInt("AUTH_RATE_LIMIT_WINDOW_MS", DEFAULT_AUTH_RATE_LIMIT_WINDOW_MS);
  const now = Date.now();
  let store = stores.get(scope);
  if (!store) stores.set(scope, (store = new Map()));

  for (const [k, e] of store) if (now >= e.resetAt) store.delete(k);

  const key = clientKey(req);
  const entry = store.get(key);
  if (!entry) {
    store.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }
  entry.count += 1;
  if (entry.count > max) {
    const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return NextResponse.json(
      { error: "Too many requests. Please try again later.", code: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(retryAfter) } }
    );
  }
  return null;
}

/** Test seam: clear all limiter state. */
export function clearAuthRateLimits(): void {
  stores.clear();
}
