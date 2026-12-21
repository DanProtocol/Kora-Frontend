import { resolveClientIp } from "@/lib/clientIp";
import { NextRequest, NextResponse } from "next/server";
import { normalizeUploadFilename } from "@/lib/uploadFilename";
import { Buffer } from "node:buffer";
import { sanitizeInput, sanitizeIpfsMetadata, verifyUploadToken } from "@/lib/security";
import { logger } from "@/lib/logger";
import { verifyCsrf } from "@/lib/csrf";
import { MAX_INVOICE_METADATA_BYTES, MAX_INVOICE_PDF_BYTES } from "@/lib/validations/upload";
import {
  detectMetadataVersion,
  legacyInvoiceMetadataSchema,
  validateInvoiceMetadata,
} from "@/lib/invoiceMetadata";

const PINATA_BASE = "https://api.pinata.cloud";
const PINATA_JWT = process.env.PINATA_JWT ?? "";
const VIRUSTOTAL_API_KEY = process.env.VIRUSTOTAL_API_KEY ?? "";

// In-memory rate limit store: walletAddress -> timestamps (ms)
// Note: Suitable only for single-instance deployments. For multi-instance deployments,
// see docs/architecture.md#redis-migration-for-rate-limiting-and-shared-state.
const RATE_LIMIT_WINDOW = 1000 * 60 * 60; // 1 hour
const RATE_LIMIT_MAX = 10;
const rateLimitMap = new Map<string, number[]>();

// In-memory rate limit store: clientIP -> timestamps (ms)
// Note: This in-memory storage is suitable only for a single-instance deployment.
// In a multi-instance (autoscaled or serverless) environment, the rate limit state
// will not be shared across instances. For multi-instance, use a centralized store like Redis.
// See docs/architecture.md#redis-migration-for-rate-limiting-and-shared-state for key schemas,
// TTLs, sequence flow, and fallback behavior.
const IP_RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const IP_RATE_LIMIT_MAX = 10;
const ipRateLimitMap = new Map<string, number[]>();
const MAX_RATE_LIMIT_KEYS = 10_000;

function pruneExpiredTimestamps(map: Map<string, number[]>, windowMs: number, now: number): void {
  for (const [key, timestamps] of map) {
    const recent = timestamps.filter((timestamp) => timestamp > now - windowMs);
    if (recent.length === 0) {
      map.delete(key);
    } else if (recent.length !== timestamps.length) {
      map.set(key, recent);
    }
  }
}

// In-memory pin ownership: CID -> wallet that pinned it through this route.
// DELETE only unpins CIDs recorded here for the caller's wallet. Same
// single-instance caveat as the rate limiters above: after a restart, or on
// another instance, the CID is unknown and unpin fails closed (403 not_owner).
// Bounded; the oldest entries are evicted first, which only ever removes access.
const PIN_OWNER_MAX = 10_000;
const pinOwnerMap = new Map<string, string>();

function recordPinOwner(cid: string | undefined, wallet: string) {
  if (!cid) return;
  pinOwnerMap.delete(cid);
  pinOwnerMap.set(cid, wallet);
  while (pinOwnerMap.size > PIN_OWNER_MAX) {
    const oldest = pinOwnerMap.keys().next().value;
    if (oldest === undefined) break;
    pinOwnerMap.delete(oldest);
  }
}

function resetIpRateLimit() {
  ipRateLimitMap.clear();
}

function makeRateLimitRoom(map: Map<string, number[]>, key: string): void {
  if (map.has(key) || map.size < MAX_RATE_LIMIT_KEYS) return;

  let oldestKey: string | undefined;
  let oldestActivity = Number.POSITIVE_INFINITY;
  for (const [candidate, timestamps] of map) {
    const lastActivity = timestamps[timestamps.length - 1] ?? 0;
    if (lastActivity < oldestActivity) {
      oldestKey = candidate;
      oldestActivity = lastActivity;
    }
  }
  if (oldestKey !== undefined) map.delete(oldestKey);
}

function checkIpRateLimit(ip: string): { allowed: boolean; retryAfter?: number } {
  const now = Date.now();
  pruneExpiredTimestamps(ipRateLimitMap, IP_RATE_LIMIT_WINDOW, now);
  const timestamps = ipRateLimitMap.get(ip) || [];
  if (timestamps.length >= IP_RATE_LIMIT_MAX) {
    const oldestTimestamp = timestamps[0];
    const timeRemainingMs = oldestTimestamp + IP_RATE_LIMIT_WINDOW - now;
    const retryAfter = Math.max(1, Math.ceil(timeRemainingMs / 1000));
    return { allowed: false, retryAfter };
  }

  makeRateLimitRoom(ipRateLimitMap, ip);
  timestamps.push(now);
  ipRateLimitMap.set(ip, timestamps);
  return { allowed: true };
}

type VirusScanResult =
  | { ok: true; note?: string }
  | { ok: false; error?: string; stats?: Record<string, number> };

type PinataResponse = {
  IpfsHash?: string;
  error?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function getNumber(value: unknown): number {
  return typeof value === "number" ? value : 0;
}

async function readJsonRecord(response: Response): Promise<Record<string, unknown>> {
  const parsed: unknown = await response.json();
  return isRecord(parsed) ? parsed : {};
}

function bufferToBlobPart(buffer: Buffer): ArrayBuffer {
  const arrayBuffer = new ArrayBuffer(buffer.byteLength);
  new Uint8Array(arrayBuffer).set(buffer);
  return arrayBuffer;
}

async function virusScan(buffer: Buffer, filename: string): Promise<VirusScanResult> {
  if (!VIRUSTOTAL_API_KEY) return { ok: true };

  try {
    const form = new FormData();
    form.append("file", new Blob([bufferToBlobPart(buffer)]), filename);
    form.append("file", new Blob([buffer as unknown as ArrayBuffer]), filename);

    const uploadRes = await fetch("https://www.virustotal.com/api/v3/files", {
      method: "POST",
      headers: { Authorization: `Bearer ${VIRUSTOTAL_API_KEY}` },
      body: form,
    });

    if (!uploadRes.ok) return { ok: false, error: `VirusTotal upload failed: ${uploadRes.status}` };
    const uploadJson = await readJsonRecord(uploadRes);
    const data = isRecord(uploadJson.data) ? uploadJson.data : {};
    const analysisId = getString(data.id);
    if (!analysisId) return { ok: false, error: "VirusTotal returned no analysis id" };

    // Poll analysis result (short timeout)
    const start = Date.now();
    while (Date.now() - start < 15000) {
      const analysisRes = await fetch(`https://www.virustotal.com/api/v3/analyses/${analysisId}`, {
        headers: { Authorization: `Bearer ${VIRUSTOTAL_API_KEY}` },
      });
      if (!analysisRes.ok) break;
      const analysisJson = await readJsonRecord(analysisRes);
      const analysisData = isRecord(analysisJson.data) ? analysisJson.data : {};
      const attributes = isRecord(analysisData.attributes) ? analysisData.attributes : {};
      const status = getString(attributes.status);
      if (status === "completed") {
        const rawStats = isRecord(attributes.stats) ? attributes.stats : {};
        const stats = Object.fromEntries(
          Object.entries(rawStats).map(([key, value]) => [key, getNumber(value)])
        );
        const malicious = stats.malicious ?? 0;
        const suspicious = stats.suspicious ?? 0;
        const totalThreats = malicious + suspicious;
        return { ok: totalThreats === 0, stats };
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    return { ok: true, note: "Virus scan timed out — treated as clean" };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

type MetadataCheck =
  | { ok: true; metadata: Record<string, unknown> }
  | { ok: false; status: 400 | 413; code: "invalid_metadata" | "metadata_too_large"; error: string };

/**
 * Validate JSON metadata before it is pinned. Accepts the versioned V1 invoice
 * schema and the legacy camelCase shape (lib/invoiceMetadata.ts); anything else
 * is rejected. Unknown keys are dropped, so only the known shape is pinned.
 */
function checkJsonMetadata(raw: unknown): MetadataCheck {
  if (!isRecord(raw) || Array.isArray(raw)) {
    return { ok: false, status: 400, code: "invalid_metadata", error: "metadata must be a JSON object" };
  }
  if (Buffer.byteLength(JSON.stringify(raw), "utf8") > MAX_INVOICE_METADATA_BYTES) {
    return { ok: false, status: 413, code: "metadata_too_large", error: "metadata is too large" };
  }

  const version = detectMetadataVersion(raw);
  if (version === "1.0") {
    const result = validateInvoiceMetadata(raw);
    if (result.success) return { ok: true, metadata: result.data };
  } else if (version === "legacy" && legacyInvoiceMetadataSchema.safeParse(raw).success) {
    return { ok: true, metadata: sanitizeIpfsMetadata(raw) };
  }
  return { ok: false, status: 400, code: "invalid_metadata", error: "metadata is not valid invoice metadata" };
}

function checkRateLimit(wallet: string) {
  const now = Date.now();
  pruneExpiredTimestamps(rateLimitMap, RATE_LIMIT_WINDOW, now);
  const timestamps = rateLimitMap.get(wallet) || [];
  if (timestamps.length >= RATE_LIMIT_MAX) return false;
  makeRateLimitRoom(rateLimitMap, wallet);
  timestamps.push(now);
  rateLimitMap.set(wallet, timestamps);
  return true;
}

export async function POST(req: NextRequest) {
  const requestId = (req as Request & { headers: Headers }).headers.get("x-request-id") ?? crypto.randomUUID();

  const csrfError = verifyCsrf(req);
  if (csrfError) {
    return NextResponse.json({ error: "CSRF validation failed", code: "csrf_failed", requestId }, { status: csrfError.status });
  }

  // 1. IP rate limiting (10 req/min)
  const clientIp = resolveClientIp(req.headers);
  const limitResult = checkIpRateLimit(clientIp);
  if (!limitResult.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again later.", code: "rate_limited", requestId },
      {
        status: 429,
        headers: {
          "Retry-After": String(limitResult.retryAfter ?? 60),
        },
      }
    );
  }
  try {
    if (!PINATA_JWT) {
      logger.error("[pinata-proxy] PINATA_JWT not configured", { requestId, route: "/api/upload" });
      return NextResponse.json({ error: "Upload service unavailable", code: "not_configured", requestId }, { status: 500 });
    }

    // ── Verify upload signing token (Issue #275) ──────────────────────────
    const authHeader = req.headers.get("authorization") ?? "";
    const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!bearerToken) {
      return NextResponse.json({ error: "Unauthorized: missing token", code: "unauthorized", requestId }, { status: 401 });
    }
    const authResult = verifyUploadToken(bearerToken);
    if (!authResult.ok) {
      logger.warn("[pinata-proxy] token rejected", { requestId, route: "/api/upload", reason: authResult.error });
      return NextResponse.json({ error: "Unauthorized", code: "unauthorized", requestId }, { status: 401 });
    }

    const contentType = req.headers.get("content-type") || "";

    // Handle multipart file upload
    if (contentType.startsWith("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file") as File | null;
      const wallet = form.get("walletAddress")?.toString();

      if (!file) return NextResponse.json({ error: "file is required", code: "invalid_request", requestId }, { status: 400 });
      if (!wallet) return NextResponse.json({ error: "walletAddress is required", code: "invalid_request", requestId }, { status: 400 });

      // Rate limit per wallet
      if (!checkRateLimit(wallet)) {
        return NextResponse.json({ error: "Rate limit exceeded", code: "rate_limited", requestId }, { status: 429 });
      }

      const arrayBuffer = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      // Size check
      if (buffer.length > MAX_INVOICE_PDF_BYTES) return NextResponse.json({ error: "File too large", code: "file_too_large", requestId }, { status: 400 });

      // Magic byte validation for PDF: %PDF-
      const magic = buffer.slice(0, 5).toString("utf8");
      if (magic !== "%PDF-") return NextResponse.json({ error: "Invalid PDF file", code: "invalid_file", requestId }, { status: 400 });

      // Virus scan (optional)
      const filename = normalizeUploadFilename(file.name);
      const scan = await virusScan(buffer, filename);
      if (!scan.ok) {
        logger.warn("[pinata-proxy] virus scan rejected upload", { requestId, route: "/api/upload", error: scan.error, stats: scan.stats });
        return NextResponse.json({ error: "File rejected by security scan", code: "scan_failed", requestId }, { status: 400 });
      }

      // Forward to Pinata
      const forwardForm = new FormData();
      forwardForm.append("file", new Blob([bufferToBlobPart(buffer)]), filename);
      forwardForm.append("pinataMetadata", JSON.stringify({ name: filename }));

      const pinRes = await fetch(`${PINATA_BASE}/pinning/pinFileToIPFS`, {
        method: "POST",
        headers: { Authorization: `Bearer ${PINATA_JWT}` },
        body: forwardForm,
      });

      const pinJson = (await readJsonRecord(pinRes)) as PinataResponse;
      if (!pinRes.ok) {
        logger.error("[pinata-proxy] pin failed", { requestId, route: "/api/upload", status: pinRes.status, error: pinJson?.error });
        return NextResponse.json({ error: "Upload to IPFS failed", code: "upstream_error", requestId }, { status: 502 });
      }

      recordPinOwner(pinJson.IpfsHash, authResult.walletAddress);
      logger.info("[pinata-proxy] upload", { requestId, route: "/api/upload", wallet, cid: pinJson.IpfsHash });
      return NextResponse.json({ cid: pinJson.IpfsHash });
    }

    // Handle JSON metadata upload
    if (contentType.includes("application/json")) {
      const body = await readJsonRecord(new Response(JSON.stringify(await req.json())));
      const wallet = getString(body.walletAddress);
      const metadata = body.metadata;
      const name = sanitizeInput(getString(body.name), 128) || "metadata";

      if (!wallet || !metadata) return NextResponse.json({ error: "walletAddress and metadata are required", code: "invalid_request", requestId }, { status: 400 });

      if (!checkRateLimit(wallet)) {
        return NextResponse.json({ error: "Rate limit exceeded", code: "rate_limited", requestId }, { status: 429 });
      }

      const checked = checkJsonMetadata(metadata);
      if (!checked.ok) {
        return NextResponse.json({ error: checked.error, code: checked.code, requestId }, { status: checked.status });
      }

      const pinRes = await fetch(`${PINATA_BASE}/pinning/pinJSONToIPFS`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${PINATA_JWT}`,
        },
        body: JSON.stringify({ pinataMetadata: { name }, pinataContent: checked.metadata }),
      });

      const pinJson = (await readJsonRecord(pinRes)) as PinataResponse;
      if (!pinRes.ok) {
        logger.error("[pinata-proxy] json pin failed", { requestId, route: "/api/upload", status: pinRes.status, error: pinJson?.error });
        return NextResponse.json({ error: "Upload to IPFS failed", code: "upstream_error", requestId }, { status: 502 });
      }

      recordPinOwner(pinJson.IpfsHash, authResult.walletAddress);
      logger.info("[pinata-proxy] json", { requestId, route: "/api/upload", wallet, cid: pinJson.IpfsHash });
      return NextResponse.json({ cid: pinJson.IpfsHash });
    }

    return NextResponse.json({ error: "Unsupported content type", code: "unsupported_media_type", requestId }, { status: 415 });
  } catch (err) {
    logger.error("[pinata-proxy] error", { requestId, route: "/api/upload", error: err });
    return NextResponse.json({ error: "Server error", code: "server_error", requestId }, { status: 500 });
  }
}

export namespace POST {
  export function __resetUploadRateLimits(): void {
    rateLimitMap.clear();
    ipRateLimitMap.clear();
  }

  export function __getUploadRateLimitStoreSizes(): { ip: number; wallet: number } {
    return { ip: ipRateLimitMap.size, wallet: rateLimitMap.size };
  }
}

export async function DELETE(req: Request) {
  const requestId = (req as Request & { headers: Headers }).headers.get("x-request-id") ?? crypto.randomUUID();
  try {
    const authHeader = req.headers.get("authorization") ?? "";
    const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!bearerToken) {
      return NextResponse.json({ error: "Unauthorized: missing token", code: "unauthorized", requestId }, { status: 401 });
    }
    const authResult = verifyUploadToken(bearerToken);
    if (!authResult.ok) {
      logger.warn("[pinata-proxy] token rejected", { requestId, route: "/api/upload", reason: authResult.error });
      return NextResponse.json({ error: "Unauthorized", code: "unauthorized", requestId }, { status: 401 });
    }

    const { cid } = await req.json();
    if (!cid) {
      return NextResponse.json({ error: "cid is required", code: "invalid_request", requestId }, { status: 400 });
    }

    if (pinOwnerMap.get(cid) !== authResult.walletAddress) {
      logger.warn("[pinata-proxy] unpin denied", { requestId, route: "/api/upload", cid });
      return NextResponse.json(
        { error: "Forbidden: CID was not pinned by this wallet", code: "not_owner", requestId },
        { status: 403 }
      );
    }

    if (PINATA_JWT) {
      await fetch(`${PINATA_BASE}/pinning/unpin/${cid}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${PINATA_JWT}` },
      });
    }

    pinOwnerMap.delete(cid);
    return NextResponse.json({ ok: true, cid });
  } catch (err) {
    logger.error("[pinata-proxy] unpin error", { requestId, route: "/api/upload", error: err });
    return NextResponse.json({ error: "Server error", code: "server_error", requestId }, { status: 500 });
  }
}
