/**
 * Unit tests for CSP violation reporting endpoint.
 */
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "../route";
import { logger } from "@/lib/logger";

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn() },
}));

function makeRequest(
  body: string,
  options: { contentType?: string; ip?: string; contentLength?: string } = {},
) {
  const headers = new Headers({
    "content-type": options.contentType ?? "application/csp-report",
    "x-forwarded-for": options.ip ?? "192.0.2.1",
  });
  if (options.contentLength) headers.set("content-length", options.contentLength);

  return new NextRequest("https://kora.finance/api/csp-report", {
    method: "POST",
    headers,
    body,
  });
}

describe("POST /api/csp-report", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    POST.__resetCspReportRateLimits();
  });

  it("accepts legacy CSP reports, sanitizes them, and returns an empty 204", async () => {
    const req = makeRequest(
      JSON.stringify({
        "csp-report": {
          "document-uri": "https://kora.finance/dashboard?token=secret",
          "violated-directive": "script-src",
          "blocked-uri": "https://evil.com/malicious.js",
          "source-file": "https://kora.finance/app.js",
          "line-number": 42,
        },
      }),
    );

    const response = await POST(req);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(logger.warn).toHaveBeenCalledWith(
      "CSP violation reported",
      expect.objectContaining({
        route: "/api/csp-report",
        report: expect.objectContaining({
          "document-uri": "https://kora.finance/dashboard",
        }),
      }),
    );
  });

  it("logs only a truncated hash of the client IP", async () => {
    const ip = "203.0.113.45";
    await POST(makeRequest(JSON.stringify({ "csp-report": { "violated-directive": "img-src" } }), { ip }));

    const expectedHash = createHash("sha256").update(ip).digest("hex").slice(0, 16);
    const context = vi.mocked(logger.warn).mock.calls[0][1] as Record<string, unknown>;
    expect(context.clientIpHash).toBe(expectedHash);
    expect(JSON.stringify(context)).not.toContain(ip);
  });

  it("accepts modern Reporting API reports", async () => {
    const payload = [
      {
        type: "csp-violation",
        body: {
          documentURL: "https://kora.finance/marketplace",
          violatedDirective: "script-src-elem",
          blockedURL: "https://untrusted.com/script.js",
        },
      },
    ];

    const response = await POST(
      makeRequest(JSON.stringify(payload), { contentType: "application/reports+json" }),
    );
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("rejects invalid content types", async () => {
    const response = await POST(
      makeRequest("{}", { contentType: "application/json" }),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("Invalid content-type");
  });

  it("rejects an oversized declared content length", async () => {
    const response = await POST(
      makeRequest("{}", { contentLength: "10000" }),
    );
    expect(response.status).toBe(413);
    expect((await response.json()).error).toBe("Payload too large");
  });

  it("rejects an oversized body without a content-length header", async () => {
    const request = makeRequest(
      JSON.stringify({ "csp-report": { padding: "x".repeat(9000) } }),
    );
    expect(request.headers.has("content-length")).toBe(false);

    const response = await POST(request);
    expect(response.status).toBe(413);
    expect((await response.json()).error).toBe("Payload too large");
  });

  it("rejects malformed JSON", async () => {
    const response = await POST(makeRequest("not valid json {"));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("Invalid JSON payload");
  });

  it("rejects reports with no violations", async () => {
    const response = await POST(makeRequest(JSON.stringify({ "csp-report": null })));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("No CSP violations in payload");
  });

  it("rate limits a client after ten reports", async () => {
    const payload = JSON.stringify({ "csp-report": { "violated-directive": "img-src" } });
    for (let i = 0; i < 10; i++) {
      expect((await POST(makeRequest(payload))).status).toBe(204);
    }

    const response = await POST(makeRequest(payload));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("300");
  });
});
