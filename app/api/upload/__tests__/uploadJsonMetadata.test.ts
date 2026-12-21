/**
 * POST /api/upload (application/json) validates metadata before pinning (#1327).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { CSRF_COOKIE, CSRF_HEADER } from "@/lib/csrf";
import { MAX_INVOICE_METADATA_BYTES } from "@/lib/validations/upload";

const WALLET = "GABC1234567890TESTADDRESS";
const CID = "QmMetadataCid1234567890";

const V1_METADATA = {
  metadata_version: "1.0",
  name: "Invoice INV-2024-0001",
  description: "Enterprise software services",
  image: "ipfs://QmXoypizjW3WknFiJnKLwHCnL72vedxjQkDDP1mXWo6uco",
  invoice_number: "INV-2024-0001",
  amount: 250000,
  currency: "USDC",
  due_date: "2025-03-01",
  issuer: { address: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN", name: "TechBridge" },
  debtor: { name: "Safaricom PLC", privacy: "full" },
};

const LEGACY_METADATA = {
  invoiceNumber: "INV-001",
  issuerName: "Acme Ltd",
  issuerAddress: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
  debtorName: "Debtor Co",
  debtorAddress: "1 Main St",
  amount: 5000,
  currency: "USDC",
  issueDate: "2025-01-01",
  dueDate: "2025-03-01",
  description: "Consulting",
  jurisdiction: "KE",
  category: "technology",
  documentHash: "QmXoypizjW3WknFiJnKLwHCnL72vedxjQkDDP1mXWo6uco",
  documentUrl: "https://gateway.pinata.cloud/ipfs/QmXoypizjW3WknFiJnKLwHCnL72vedxjQkDDP1mXWo6uco",
};

function jsonRequest(body: unknown): NextRequest {
  const csrf = crypto.randomUUID();
  return new NextRequest("http://localhost/api/upload", {
    method: "POST",
    headers: new Headers({
      "content-type": "application/json",
      cookie: `${CSRF_COOKIE}=${csrf}`,
      [CSRF_HEADER]: csrf,
      authorization: "Bearer mock_upload_token",
    }),
    body: JSON.stringify(body),
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

function pinnedBody(): { pinataMetadata: { name: string }; pinataContent: Record<string, unknown> } {
  const call = fetchMock.mock.calls.find(([url]) => String(url).includes("pinJSONToIPFS"));
  return JSON.parse(call![1].body as string);
}

describe("POST /api/upload JSON metadata validation (#1327)", () => {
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

  it("pins valid V1 invoice metadata", async () => {
    const { POST } = await import("../route");
    const res = await POST(jsonRequest({ walletAddress: WALLET, metadata: V1_METADATA, name: "invoice-meta" }));
    expect(res.status).toBe(200);
    expect((await res.json()).cid).toBe(CID);
    expect(pinnedBody().pinataContent).toMatchObject({ invoice_number: "INV-2024-0001", amount: 250000 });
  });

  it("pins valid legacy invoice metadata", async () => {
    const { POST } = await import("../route");
    const res = await POST(jsonRequest({ walletAddress: WALLET, metadata: LEGACY_METADATA }));
    expect(res.status).toBe(200);
    expect(pinnedBody().pinataContent).toMatchObject({
      invoiceNumber: "INV-001",
      issuerName: "Acme Ltd",
      amount: 5000,
    });
  });

  it("strips unknown keys instead of pinning them", async () => {
    const { POST } = await import("../route");
    await POST(
      jsonRequest({ walletAddress: WALLET, metadata: { ...V1_METADATA, extra: "x", nested: { a: { b: 1 } } } }),
    );
    const content = pinnedBody().pinataContent;
    expect(content).not.toHaveProperty("extra");
    expect(content).not.toHaveProperty("nested");

    vi.resetModules();
    (global as any).__resetIpRateLimit?.();
    fetchMock.mockClear();
    const { POST: POST2 } = await import("../route");
    await POST2(jsonRequest({ walletAddress: WALLET, metadata: { ...LEGACY_METADATA, __proto__x: 1, junk: "y" } }));
    const legacy = pinnedBody().pinataContent;
    expect(legacy).not.toHaveProperty("junk");
    expect(legacy).not.toHaveProperty("__proto__x");
  });

  it("strips markup from pinned string fields", async () => {
    const { POST } = await import("../route");
    await POST(
      jsonRequest({ walletAddress: WALLET, metadata: { ...LEGACY_METADATA, description: "<b>hi</b><script>x</script>" } }),
    );
    expect(String(pinnedBody().pinataContent.description)).not.toMatch(/[<>]/);
  });

  it.each([
    ["an array", [V1_METADATA]],
    ["a string", "not-an-object"],
    ["a number", 42],
  ])("returns 400 invalid_metadata for %s", async (_label, metadata) => {
    const { POST } = await import("../route");
    const res = await POST(jsonRequest({ walletAddress: WALLET, metadata }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("invalid_metadata");
    expect(body.requestId).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["arbitrary JSON", { hello: "world" }],
    ["V1 missing required fields", { metadata_version: "1.0", name: "x" }],
    ["unsupported version", { ...V1_METADATA, metadata_version: "9.9" }],
    ["legacy missing required fields", { invoiceNumber: "INV-1", amount: 5 }],
  ])("returns 400 invalid_metadata for %s", async (_label, metadata) => {
    const { POST } = await import("../route");
    const res = await POST(jsonRequest({ walletAddress: WALLET, metadata }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("invalid_metadata");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 413 metadata_too_large for oversized metadata", async () => {
    const { POST } = await import("../route");
    const big = { ...LEGACY_METADATA, description: "a".repeat(MAX_INVOICE_METADATA_BYTES) };
    const res = await POST(jsonRequest({ walletAddress: WALLET, metadata: big }));
    expect(res.status).toBe(413);
    expect((await res.json()).code).toBe("metadata_too_large");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("drops deeply nested objects that fit under the size cap", async () => {
    let deep: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 1_000; i++) deep = { d: deep };
    const { POST } = await import("../route");
    const res = await POST(jsonRequest({ walletAddress: WALLET, metadata: { ...V1_METADATA, deep } }));
    expect(res.status).toBe(200);
    expect(pinnedBody().pinataContent).not.toHaveProperty("deep");
  });

  it("sanitizes the pin name (control chars, markup, length)", async () => {
    const { POST } = await import("../route");
    await POST(
      jsonRequest({ walletAddress: WALLET, metadata: LEGACY_METADATA, name: `<i>inv</i>\u0000\n${"n".repeat(500)}` }),
    );
    const { name } = pinnedBody().pinataMetadata;
    expect(name.startsWith("inv")).toBe(true);
    expect(name).not.toMatch(/[\u0000-\u001f<>]/);
    expect(name.length).toBeLessThanOrEqual(128);
  });

  it("falls back to 'metadata' when the name sanitizes to empty", async () => {
    const { POST } = await import("../route");
    await POST(jsonRequest({ walletAddress: WALLET, metadata: LEGACY_METADATA, name: "<b></b>\u0007" }));
    expect(pinnedBody().pinataMetadata.name).toBe("metadata");
  });
});
