import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchWithCsrf, getCsrfToken, setCsrfWalletAddress } from "@/lib/csrfClient";

type CsrfResponse = {
  ok: boolean;
  json: () => Promise<{ token: string }>;
};

describe("client CSRF token cache", () => {
  beforeEach(() => {
    setCsrfWalletAddress(null);
  });

  afterEach(() => {
    setCsrfWalletAddress(null);
    vi.unstubAllGlobals();
  });

  it("deduplicates concurrent requests for the same wallet", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ token: "token-a" }),
    } satisfies CsrfResponse);
    vi.stubGlobal("fetch", fetchMock);

    setCsrfWalletAddress("GADDRESSA");
    await expect(Promise.all([getCsrfToken(), getCsrfToken()])).resolves.toEqual([
      "token-a",
      "token-a",
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("discards an old response and refreshes for the latest wallet after a switch", async () => {
    let resolveOldResponse!: (response: CsrfResponse) => void;
    const oldResponse = new Promise<CsrfResponse>((resolve) => {
      resolveOldResponse = resolve;
    });
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(oldResponse)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ token: "token-b" }),
      } satisfies CsrfResponse);
    vi.stubGlobal("fetch", fetchMock);

    setCsrfWalletAddress("GADDRESSA");
    setCsrfWalletAddress("GADDRESSB");
    const tokenPromise = getCsrfToken();
    resolveOldResponse({ ok: true, json: async () => ({ token: "token-a" }) });

    await expect(tokenPromise).resolves.toBe("token-b");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("fetchWithCsrf (#1336)", () => {
  afterEach(() => {
    setCsrfWalletAddress(null);
    vi.unstubAllGlobals();
  });

  const csrf = (token: string) => ({ ok: true, json: async () => ({ token }) });
  const forbidden = (error: string) =>
    new Response(JSON.stringify({ error }), { status: 403 });

  it("refreshes the token once on 'CSRF token missing' and retries", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/auth/csrf") return csrf(fetchMock.mock.calls.length > 2 ? "t2" : "t1");
      const t = new Headers(init?.headers).get("x-kora-csrf");
      return t === "t2" ? new Response("{}", { status: 200 }) : forbidden("CSRF token missing");
    });
    vi.stubGlobal("fetch", fetchMock);
    setCsrfWalletAddress(null);
    const res = await fetchWithCsrf("/api/x", { method: "POST" });
    expect(res.status).toBe(200);
    const posts = fetchMock.mock.calls.filter(([u]) => u === "/api/x");
    expect(posts).toHaveLength(2);
  });

  it("surfaces the error after one refresh (no infinite loop)", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url === "/api/auth/csrf" ? csrf("t") : forbidden("CSRF token missing"),
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await fetchWithCsrf("/api/x", { method: "POST" });
    expect(res.status).toBe(403);
    expect(fetchMock.mock.calls.filter(([u]) => u === "/api/x")).toHaveLength(2);
  });

  it("does not retry other errors", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url === "/api/auth/csrf" ? csrf("t") : forbidden("CSRF token mismatch"),
    );
    vi.stubGlobal("fetch", fetchMock);
    await fetchWithCsrf("/api/x", { method: "POST" });
    expect(fetchMock.mock.calls.filter(([u]) => u === "/api/x")).toHaveLength(1);
  });
});
