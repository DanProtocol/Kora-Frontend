/**
 * /api/upload returns stable error codes and never echoes upstream detail (#1328).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { CSRF_COOKIE, CSRF_HEADER } from "@/lib/csrf";

const WALLET = "GABC1234567890TESTADDRESS";
const BOUNDARY = "----kora-test-boundary";

const METADATA = {
  invoiceNumber: "INV-001",
  issuerAddress: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
  debtorName: "Debtor Co",
  amount: 5000,
  currency: "USDC",
  dueDate: "2025-03-01",
};

function headers(extra: Record<string, string> = {}) {
  const csrf = crypto.randomUUID();
  return new Headers({
    cookie: `${CSRF_COOKIE}=${csrf}`,
    [CSRF_HEADER]: csrf,
    authorization: "Bearer mock_upload_token",
    ...extra,
  });
}

function jsonRequest(body: unknown, extra: Record<string, string> = {}) {
  return new NextRequest("http://localhost/api/upload", {
    method: "POST",
    headers: headers({ "content-type": "application/json", ...extra }),
    body: JSON.stringify(body),
  });
}

/**
 * Multipart PDF upload. jsdom's FormData/File can't round-trip through
 * undici's multipart parser, so the parsed form is stubbed on the request.
 */
function pdfRequest(content = "%PDF-1.4 test") {
  const req = new NextRequest("http://localhost/api/upload", {
    method: "POST",
    headers: headers({ "content-type": `multipart/form-data; boundary=${BOUNDARY}` }),
    body: "",
  });
  const bytes = Buffer.from(content);
  const file = {
    name: "invoice.pdf",
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
  const fields: Record<string, unknown> = { file, walletAddress: WALLET };
  Object.defineProperty(req, "formData", { value: async () => ({ get: (k: string) => fields[k] ?? null }) });
  return req;
}

/** Structured log lines written by lib/logger (JSON via console.log outside development). */
function logLines(spy: ReturnType<typeof vi.spyOn>): Array<Record<string, unknown>> {
  return spy.mock.calls.flatMap(([line]) => {
    try {
      return [JSON.parse(String(line))];
    } catch {
      return [];
    }
  });
}

const LEAKS = /Pinata|pinata_secret|INVALID_JWT|malicious|suspicious|VirusTotal|Token expired|\{/;

async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  const body = await res.json();
  expect(body.code).toBe(code);
  expect(body.requestId).toBeTruthy();
  expect(body.error).not.toMatch(LEAKS);
  return body;
}

describe("/api/upload typed error codes (#1328)", () => {
  beforeEach(() => {
    vi.resetModules();
    (global as any).__resetIpRateLimit?.();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock("@/lib/security");
    vi.restoreAllMocks();
  });

  it("maps a Pinata JSON pin failure to upstream_error and logs the detail", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "INVALID_JWT pinata_secret" }), { status: 401 })),
    );
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { POST } = await import("../route");
    const body = await expectError(
      await POST(jsonRequest({ walletAddress: WALLET, metadata: METADATA }, { "x-request-id": "req-7" })),
      502,
      "upstream_error",
    );
    expect(body.requestId).toBe("req-7");
    expect(logLines(log)).toContainEqual(
      expect.objectContaining({ level: "error", requestId: "req-7", error: "INVALID_JWT pinata_secret", status: 401 }),
    );
  });

  it("maps a Pinata file pin failure to upstream_error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "pinata_secret quota" }), { status: 500 })),
    );
    const { POST } = await import("../route");
    await expectError(await POST(pdfRequest()), 502, "upstream_error");
  });

  it("maps unparseable upstream failures to upstream_error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 503 })));
    const { POST } = await import("../route");
    await expectError(await POST(jsonRequest({ walletAddress: WALLET, metadata: METADATA })), 502, "upstream_error");
  });

  it("returns scan_failed without scan stats", async () => {
    const orig = process.env.VIRUSTOTAL_API_KEY;
    process.env.VIRUSTOTAL_API_KEY = "vt-key";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        if (url.endsWith("/files")) return new Response(JSON.stringify({ data: { id: "a1" } }), { status: 200 });
        return new Response(
          JSON.stringify({ data: { attributes: { status: "completed", stats: { malicious: 3, suspicious: 1 } } } }),
          { status: 200 },
        );
      }),
    );
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const { POST } = await import("../route");
      await expectError(await POST(pdfRequest()), 400, "scan_failed");
      expect(logLines(log)).toContainEqual(
        expect.objectContaining({ level: "warn", stats: expect.objectContaining({ malicious: 3 }) }),
      );
    } finally {
      process.env.VIRUSTOTAL_API_KEY = orig;
    }
  });

  it("returns unauthorized without the token-validation reason", async () => {
    vi.doMock("@/lib/security", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@/lib/security")>()),
      verifyUploadToken: () => ({ ok: false, error: "Token expired" }),
    }));
    const { POST, DELETE } = await import("../route");
    const body = await expectError(await POST(jsonRequest({ walletAddress: WALLET, metadata: METADATA })), 401, "unauthorized");
    expect(body.error).toBe("Unauthorized");

    const del = await DELETE(
      new Request("http://localhost/api/upload", {
        method: "DELETE",
        headers: new Headers({ authorization: "Bearer x", "content-type": "application/json" }),
        body: JSON.stringify({ cid: "Qm" }),
      }),
    );
    await expectError(del, 401, "unauthorized");
  });

  it("returns unauthorized for a missing token", async () => {
    const { POST } = await import("../route");
    const req = jsonRequest({ walletAddress: WALLET, metadata: METADATA });
    req.headers.delete("authorization");
    await expectError(await POST(req), 401, "unauthorized");
  });

  it("returns csrf_failed when the CSRF token is missing", async () => {
    const { POST } = await import("../route");
    const res = await POST(
      new NextRequest("http://localhost/api/upload", {
        method: "POST",
        headers: new Headers({ "content-type": "application/json" }),
        body: "{}",
      }),
    );
    await expectError(res, 403, "csrf_failed");
  });

  it("returns rate_limited for the IP limiter", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => new Response(JSON.stringify({ IpfsHash: "Qm" }))));
    const { POST } = await import("../route");
    let last: Response | undefined;
    for (let i = 0; i < 11; i++) last = await POST(jsonRequest({ walletAddress: `G${i}`, metadata: METADATA }));
    await expectError(last!, 429, "rate_limited");
    expect(last!.headers.get("retry-after")).toBeTruthy();
  });

  it("returns invalid_file, invalid_request and unsupported_media_type", async () => {
    const { POST } = await import("../route");
    await expectError(await POST(pdfRequest("not a pdf")), 400, "invalid_file");
    await expectError(await POST(jsonRequest({ metadata: METADATA })), 400, "invalid_request");
    await expectError(
      await POST(new NextRequest("http://localhost/api/upload", { method: "POST", headers: headers({ "content-type": "text/plain" }), body: "x" })),
      415,
      "unsupported_media_type",
    );
  });

  it("returns not_configured when PINATA_JWT is missing", async () => {
    const orig = process.env.PINATA_JWT;
    process.env.PINATA_JWT = "";
    try {
      const { POST } = await import("../route");
      const body = await expectError(await POST(jsonRequest({ walletAddress: WALLET, metadata: METADATA })), 500, "not_configured");
      expect(body.error).not.toMatch(/JWT/);
    } finally {
      process.env.PINATA_JWT = orig;
    }
  });

  it("returns server_error for unexpected failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("socket hang up at pinata")));
    const { POST } = await import("../route");
    const body = await expectError(await POST(jsonRequest({ walletAddress: WALLET, metadata: METADATA })), 500, "server_error");
    expect(body.error).toBe("Server error");
  });
});
