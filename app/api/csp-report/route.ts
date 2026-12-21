/**
 * CSP violation reporting endpoint.
 *
 * Accepts Content Security Policy violation reports in both legacy
 * (application/csp-report) and modern (application/reports+json) formats.
 * Validates content-type, rate-limits per IP, strips PII, and logs sanitized
 * violation reports via lib/logger.
 *
 * Without this endpoint, nonce regressions and third-party script breakages
 * are discovered only via user reports instead of automated monitoring.
 */
import { createHash } from "node:crypto";
import { resolveClientIp } from "@/lib/clientIp";
import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/logger";

// Rate limit: max 10 reports per IP per 5 minutes
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_REPORTS = 10;
const MAX_BODY_SIZE_BYTES = 8192; // 8KB limit for report payloads

// In-memory rate limit store (consider Redis for multi-instance deployments)
const rateLimitStore = new Map<string, { count: number; resetAt: number }>();

function cleanupExpiredRateLimits() {
  const now = Date.now();
  for (const [ip, data] of rateLimitStore.entries()) {
    if (now >= data.resetAt) rateLimitStore.delete(ip);
  }
}

function isRateLimited(ip: string): boolean {
  cleanupExpiredRateLimits();
  const now = Date.now();
  const record = rateLimitStore.get(ip);

  if (!record || now >= record.resetAt) {
    rateLimitStore.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return false;
  }

  if (record.count >= RATE_LIMIT_MAX_REPORTS) return true;

  record.count += 1;
  return false;
}

/**
 * Strip PII and truncate document-uri to prevent logging sensitive query params.
 * CSP reports may contain full URLs including session tokens, user IDs, etc.
 */
function sanitizeViolationReport(report: unknown): unknown {
  if (typeof report !== "object" || report === null) return report;

  const sanitized: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(report)) {
    if (key === "document-uri" || key === "documentURL") {
      try {
        const url = new URL(String(value));
        sanitized[key] = `${url.origin}${url.pathname}`;
      } catch {
        sanitized[key] = "[invalid-url]";
      }
    } else if (key === "blocked-uri" || key === "blockedURL") {
      try {
        const url = new URL(String(value));
        sanitized[key] = url.origin + url.pathname;
      } catch {
        sanitized[key] = String(value);
      }
    } else if (key === "source-file" || key === "sourceFile") {
      try {
        const url = new URL(String(value));
        sanitized[key] = `${url.origin}${url.pathname}`;
      } catch {
        sanitized[key] = String(value);
      }
    } else if (key === "script-sample" || key === "scriptSample") {
      sanitized[key] = typeof value === "string" ? value.slice(0, 100) + "..." : value;
    } else {
      sanitized[key] = value;
    }
  }

  return sanitized;
}

class PayloadTooLargeError extends Error {}

async function readBodyWithLimit(req: NextRequest): Promise<Uint8Array> {
  if (!req.body) return new Uint8Array();

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    totalBytes += value.byteLength;
    if (totalBytes > MAX_BODY_SIZE_BYTES) {
      await reader.cancel();
      throw new PayloadTooLargeError();
    }
    chunks.push(value);
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

function hashClientIp(ip: string): string {
  return createHash("sha256").update(ip).digest("hex").slice(0, 16);
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const contentType = req.headers.get("content-type") || "";
  // Trusted-proxy aware: a client cannot spoof its IP via X-Forwarded-For.
  const ip = resolveClientIp(req.headers);

  if (isRateLimited(ip)) {
    return NextResponse.json(
      { error: "Rate limit exceeded" },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(RATE_LIMIT_WINDOW_MS / 1000)) },
      }
    );
  }

  const isLegacyFormat = contentType.includes("application/csp-report");
  const isModernFormat = contentType.includes("application/reports+json");

  if (!isLegacyFormat && !isModernFormat) {
    return NextResponse.json(
      { error: "Invalid content-type. Expected application/csp-report or application/reports+json" },
      { status: 400 }
    );
  }

  const contentLength = Number(req.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_SIZE_BYTES) {
    return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  }

  let body: unknown;
  try {
    const bytes = await readBodyWithLimit(req);
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return NextResponse.json({ error: "Payload too large" }, { status: 413 });
    }
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  let violations: unknown[] = [];
  if (isLegacyFormat && typeof body === "object" && body !== null && "csp-report" in body) {
    const report = (body as Record<string, unknown>)["csp-report"];
    if (report) violations = [report];
  } else if (isModernFormat && Array.isArray(body)) {
    violations = body
      .filter(
        (item: unknown) =>
          typeof item === "object" && item !== null &&
          (item as Record<string, unknown>).type === "csp-violation"
      )
      .map((item: Record<string, unknown>) => item.body);
  } else {
    return NextResponse.json({ error: "Unrecognized report format" }, { status: 400 });
  }

  if (violations.length === 0) {
    return NextResponse.json({ error: "No CSP violations in payload" }, { status: 400 });
  }

  for (const violation of violations) {
    logger.warn("CSP violation reported", {
      route: "/api/csp-report",
      clientIpHash: hashClientIp(ip),
      report: sanitizeViolationReport(violation),
    });
  }

  return new NextResponse(null, { status: 204 });
}

export namespace POST {
  export function __resetCspReportRateLimits(): void {
    rateLimitStore.clear();
  }
}
