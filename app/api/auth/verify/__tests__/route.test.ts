/**
 * Integration tests for POST /api/auth/verify
 *
 * Covers typed error codes + statuses (#1331), freshness / future-date /
 * timestamp-binding (#1330) and per-IP rate limiting (#1333).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import * as StellarSdk from "@stellar/stellar-sdk";
import { CSRF_COOKIE, CSRF_HEADER } from "@/lib/csrf";

const keypair = StellarSdk.Keypair.random();
const publicKey = keypair.publicKey();

function sign(challenge: string, kp = keypair): string {
  return Buffer.from(kp.sign(Buffer.from(challenge, "utf-8"))).toString("base64");
}

/** Build a challenge string in the exact format the route produces. */
function buildChallenge(ts = Date.now()): string {
  const nonce = crypto.randomUUID().replace(/-/g, "");
  return `Kora Protocol authentication: ${publicKey}:${ts}:${nonce}`;
}

/** Build a CSRF-passing POST request with a JSON (or raw) body. */
function makeRequest(body: unknown, raw = false, ip = "203.0.113.1"): NextRequest {
  const token = crypto.randomUUID();
  return new NextRequest("http://localhost/api/auth/verify", {
    method: "POST",
    headers: new Headers({
      "content-type": "application/json",
      cookie: `${CSRF_COOKIE}=${token}`,
      [CSRF_HEADER]: token,
      "x-forwarded-for": ip,
    }),
    body: raw ? (body as string) : JSON.stringify(body),
  });
}

async function setup() {
  const store = await import("../../challenge/store");
  const route = await import("../route");
  const limits = await import("@/lib/authRateLimit");
  store._clearStoreForTests();
  limits.clearAuthRateLimits();
  return { store, route, limits };
}

/** Issue a real nonce, then build the challenge for a chosen timestamp. */
function issue(store: typeof import("../../challenge/store")) {
  return store.generateNonceChallenge();
}

describe("POST /api/auth/verify", () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("returns 403 without CSRF", async () => {
    const { route } = await setup();
    const res = await route.POST(
      new NextRequest("http://localhost/api/auth/verify", { method: "POST", body: "{}" }),
    );
    expect(res.status).toBe(403);
  });

  it("verifies a fresh issued challenge (happy path)", async () => {
    const { store, route } = await setup();
    const { challenge } = issue(store);
    const res = await route.POST(makeRequest({ challenge, signature: sign(challenge), publicKey }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.verified).toBe(true);
    expect(body.expiresAt).toBeGreaterThan(Date.now());
  });

  it("malformed JSON → 400 bad_format", async () => {
    const { route } = await setup();
    const res = await route.POST(makeRequest("{nope", true));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("bad_format");
  });

  it("missing fields → 400 bad_format", async () => {
    const { route } = await setup();
    const res = await route.POST(makeRequest({ challenge: "x" }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toMatchObject({ verified: false, code: "bad_format" });
  });

  it("bad challenge format → 400 bad_format", async () => {
    const { route } = await setup();
    const res = await route.POST(makeRequest({ challenge: "garbage", signature: "c2ln", publicKey }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("bad_format");
  });

  it("unknown nonce → 401 nonce_unknown", async () => {
    const { route } = await setup();
    const challenge = `Kora Protocol authentication: ${Date.now()}:${"a".repeat(64)}`;
    const res = await route.POST(makeRequest({ challenge, signature: sign(challenge), publicKey }));
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("nonce_unknown");
  });

  it("replayed nonce → 409 nonce_used", async () => {
    const { store, route } = await setup();
    const { challenge } = issue(store);
    const body = { challenge, signature: sign(challenge), publicKey };
    await route.POST(makeRequest(body));
    const res = await route.POST(makeRequest(body));
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("nonce_used");
  });

  it("wrong signature → 401 bad_signature", async () => {
    const { store, route } = await setup();
    const { challenge } = issue(store);
    const other = StellarSdk.Keypair.random();
    const res = await route.POST(makeRequest({ challenge, signature: sign(challenge, other), publicKey }));
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("bad_signature");
  });

  it("invalid public key → 401 bad_signature", async () => {
    const { store, route } = await setup();
    const { challenge } = issue(store);
    const res = await route.POST(makeRequest({ challenge, signature: sign(challenge), publicKey: "nope" }));
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("bad_signature");
  });

  it("rejects a future-dated challenge beyond the skew → 400 bad_format", async () => {
    const { store, route } = await setup();
    const { nonce } = issue(store);
    const challenge = `Kora Protocol authentication: ${Date.now() + 60_000}:${nonce}`;
    const res = await route.POST(makeRequest({ challenge, signature: sign(challenge), publicKey }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("bad_format");
  });

  it("rejects a timestamp that does not match the issued nonce → 400 bad_format", async () => {
    const { store, route } = await setup();
    const { nonce, timestamp } = issue(store);
    const challenge = `Kora Protocol authentication: ${timestamp + 1}:${nonce}`;
    const res = await route.POST(makeRequest({ challenge, signature: sign(challenge), publicKey }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("bad_format");
  });

  it("accepts exactly at the max age and rejects 1ms past it (boundary)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    const { store, route } = await setup();
    const a = issue(store);
    vi.setSystemTime(1_700_000_000_000 + route.CHALLENGE_MAX_AGE_MS);
    const ok = await route.POST(makeRequest({ challenge: a.challenge, signature: sign(a.challenge), publicKey }));
    expect((await ok.json()).verified).toBe(true);

    vi.setSystemTime(1_800_000_000_000);
    const b = issue(store);
    vi.setSystemTime(1_800_000_000_000 + route.CHALLENGE_MAX_AGE_MS + 1);
    const late = await route.POST(makeRequest({ challenge: b.challenge, signature: sign(b.challenge), publicKey }));
    expect(late.status).toBe(401);
    expect((await late.json()).code).toBe("challenge_expired");
  });

  it("max age derives from the store's NONCE_TTL_MS", async () => {
    const { store, route } = await setup();
    expect(route.CHALLENGE_MAX_AGE_MS).toBe(store.NONCE_TTL_MS);
  });

  // ── Rate limiting (#1333) ───────────────────────────────────────────────────

  it("returns 429 with Retry-After past the limit, other IPs unaffected, window resets", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    vi.stubEnv("AUTH_RATE_LIMIT_MAX", "2");
    vi.stubEnv("AUTH_RATE_LIMIT_WINDOW_MS", "60000");
    const { route } = await setup();
    const bad = () => makeRequest({}, false, "198.51.100.7");
    expect((await route.POST(bad())).status).toBe(400);
    expect((await route.POST(bad())).status).toBe(400);
    const limited = await route.POST(bad());
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await route.POST(makeRequest({}, false, "198.51.100.8"))).status).toBe(400);

    vi.setSystemTime(1_700_000_000_000 + 60_001);
    expect((await route.POST(bad())).status).toBe(400);
  });

  it("invalid limiter env falls back to defaults", async () => {
    vi.stubEnv("AUTH_RATE_LIMIT_MAX", "abc");
    vi.stubEnv("AUTH_RATE_LIMIT_WINDOW_MS", "-5");
    const { route } = await setup();
    for (let i = 0; i < 20; i++) {
      expect((await route.POST(makeRequest({}))).status).toBe(400);
    }
    expect((await route.POST(makeRequest({}))).status).toBe(429);
  });

  // ── Wallet binding (#1332) ────────────────────────────────────────────────

  it("verifies when the key matches the one the nonce was issued to", async () => {
    const { generateNonceChallenge } = await import("../../challenge/store");
    const { POST } = await import("../route");
    const { challenge } = generateNonceChallenge(publicKey);
    const res = await POST(
      makeRequest({ challenge, signature: signChallenge(challenge), publicKey }),
    );
    expect((await res.json()).verified).toBe(true);
  });

  it("rejects with PUBLIC_KEY_MISMATCH when another key redeems the nonce, and burns the nonce", async () => {
    const { generateNonceChallenge } = await import("../../challenge/store");
    const { POST } = await import("../route");
    const attacker = StellarSdk.Keypair.random();
    const { challenge } = generateNonceChallenge(publicKey);
    const attackerSig = Buffer.from(
      attacker.sign(Buffer.from(challenge, "utf-8")),
    ).toString("base64");

    const bad = await (
      await POST(
        makeRequest({ challenge, signature: attackerSig, publicKey: attacker.publicKey() }),
      )
    ).json();
    expect(bad.verified).toBe(false);
    expect(bad.code).toBe("PUBLIC_KEY_MISMATCH");

    // Nonce is single-use even after a mismatch: the rightful owner can't reuse it.
    const retry = await (
      await POST(
        makeRequest({ challenge, signature: signChallenge(challenge), publicKey }),
      )
    ).json();
    expect(retry.verified).toBe(false);
    expect(retry.message).toMatch(/already used/i);
  });
});
