/**
 * DELETE /api/upload only unpins CIDs that were pinned by the same wallet (#1326).
 *
 * verifyUploadToken is mocked so tokens map to distinct wallets:
 *   "token-owner" → OWNER, "token-other" → OTHER.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { CSRF_COOKIE, CSRF_HEADER } from "@/lib/csrf";

const OWNER = "GOWNERWALLETADDRESS";
const OTHER = "GOTHERWALLETADDRESS";
const CID = "QmOwnedCid1234567890";

/** Legacy-shape invoice metadata (valid for the JSON upload branch). */
const METADATA = {
  invoiceNumber: "INV-1",
  issuerAddress: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
  debtorName: "Debtor Co",
  amount: 100,
  currency: "USDC",
  dueDate: "2025-03-01",
};

vi.mock("@/lib/security", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/security")>();
  return {
    ...actual,
    verifyUploadToken: (token: string) =>
      token === "token-owner"
        ? { ok: true, walletAddress: OWNER }
        : token === "token-other"
          ? { ok: true, walletAddress: OTHER }
          : { ok: false, error: "Invalid token" },
  };
});

function pinRequest(token: string, metadata: Record<string, unknown> = METADATA) {
  const csrf = crypto.randomUUID();
  return new NextRequest("http://localhost/api/upload", {
    method: "POST",
    headers: new Headers({
      "content-type": "application/json",
      cookie: `${CSRF_COOKIE}=${csrf}`,
      [CSRF_HEADER]: csrf,
      authorization: `Bearer ${token}`,
    }),
    body: JSON.stringify({ walletAddress: OWNER, metadata }),
  });
}

function unpinRequest(token: string, cid = CID) {
  return new Request("http://localhost/api/upload", {
    method: "DELETE",
    headers: new Headers({ "content-type": "application/json", authorization: `Bearer ${token}` }),
    body: JSON.stringify({ cid }),
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

function unpinCalls() {
  return fetchMock.mock.calls.filter(([url]) => String(url).includes("/pinning/unpin/"));
}

describe("DELETE /api/upload ownership (#1326)", () => {
  beforeEach(() => {
    vi.resetModules();
    (global as any).__resetIpRateLimit?.();
    fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ IpfsHash: CID }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lets the pinning wallet unpin its CID", async () => {
    const { POST, DELETE } = await import("../route");
    expect((await POST(pinRequest("token-owner"))).status).toBe(200);

    const res = await DELETE(unpinRequest("token-owner"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, cid: CID });
    expect(unpinCalls()).toHaveLength(1);
  });

  it("returns 403 not_owner and never calls Pinata for another wallet", async () => {
    const { POST, DELETE } = await import("../route");
    await POST(pinRequest("token-owner"));

    const res = await DELETE(unpinRequest("token-other"));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe("not_owner");
    expect(body.requestId).toBeTruthy();
    expect(unpinCalls()).toHaveLength(0);
  });

  it("fails closed for an unknown CID (e.g. after a restart)", async () => {
    const { DELETE } = await import("../route");
    const res = await DELETE(unpinRequest("token-owner", "QmNeverPinnedHere"));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("not_owner");
    expect(unpinCalls()).toHaveLength(0);
  });

  it("forgets ownership after a successful unpin", async () => {
    const { POST, DELETE } = await import("../route");
    await POST(pinRequest("token-owner"));
    expect((await DELETE(unpinRequest("token-owner"))).status).toBe(200);
    expect((await DELETE(unpinRequest("token-owner"))).status).toBe(403);
  });

  it("does not record ownership when Pinata rejects the pin", async () => {
    fetchMock.mockImplementationOnce(async () =>
      new Response(JSON.stringify({ error: "boom" }), { status: 500 }),
    );
    const { POST, DELETE } = await import("../route");
    expect((await POST(pinRequest("token-owner"))).status).toBe(502);
    expect((await DELETE(unpinRequest("token-owner"))).status).toBe(403);
  });

  it("still requires a valid token before checking ownership", async () => {
    const { DELETE } = await import("../route");
    const res = await DELETE(unpinRequest("bad-token"));
    expect(res.status).toBe(401);
    expect(unpinCalls()).toHaveLength(0);
  });

  it("evicts the oldest entries without granting access to other wallets", async () => {
    const { POST, DELETE } = await import("../route");
    // First pin is CID; then fill the map past its 10k bound with other CIDs.
    await POST(pinRequest("token-owner"));
    let n = 0;
    fetchMock.mockImplementation(async () =>
      new Response(JSON.stringify({ IpfsHash: `QmFill${n++}` }), { status: 200 }),
    );
    for (let i = 0; i < 10_000; i++) {
      (global as any).__resetIpRateLimit?.();
      // Wallet rate limit is per body walletAddress; vary it so fills aren't throttled.
      const csrf = crypto.randomUUID();
      await POST(
        new NextRequest("http://localhost/api/upload", {
          method: "POST",
          headers: new Headers({
            "content-type": "application/json",
            cookie: `${CSRF_COOKIE}=${csrf}`,
            [CSRF_HEADER]: csrf,
            authorization: "Bearer token-other",
          }),
          body: JSON.stringify({ walletAddress: `GFILL${i}`, metadata: METADATA }),
        }),
      );
    }
    // CID was evicted: even its real owner now fails closed, and nobody else gains access.
    expect((await DELETE(unpinRequest("token-owner"))).status).toBe(403);
    expect((await DELETE(unpinRequest("token-other"))).status).toBe(403);
    // The newest fill entry is still owned by OTHER only.
    expect((await DELETE(unpinRequest("token-owner", `QmFill${n - 1}`))).status).toBe(403);
    expect((await DELETE(unpinRequest("token-other", `QmFill${n - 1}`))).status).toBe(200);
  }, 60_000);
});
