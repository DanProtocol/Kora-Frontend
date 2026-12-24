import { NextRequest, NextResponse } from "next/server";

import { logger } from "@/lib/logger";
import { getKycStatus, setKycStatus } from "@/lib/kycSessions";
import {
  MAX_SYNAPS_WEBHOOK_BODY_BYTES,
  SYNAPS_SIGNATURE_HEADER,
  isStellarAddress,
  parseSynapsWebhook,
  verifySynapsSignature,
} from "@/lib/kycWebhook";

/**
 * Synaps KYC webhook — Issue #694.
 *
 * POST /api/webhooks/kyc
 *   Receives Synaps session callbacks, verifies the signature, validates the
 *   payload, and persists the resulting KYC status against the investor's
 *   wallet address.
 *
 * GET /api/webhooks/kyc?address=G...
 *   Returns the stored status so the client can refresh the wallet KYC tab
 *   without a full page reload.
 *
 * Logging: the webhook body is never logged. Synaps payloads carry identity
 * material, and the signature header is a shared-secret MAC — only the derived,
 * non-identifying facts (event name, mapped status, signature outcome) are
 * recorded.
 *
 * Body size: payloads over MAX_SYNAPS_WEBHOOK_BODY_BYTES are rejected with
 * 413 `payload_too_large` before the HMAC is computed, using the declared
 * content-length when present and a streaming byte cap otherwise.
 *
 * Reference: https://docs.synaps.io/webhooks
 */

const ROUTE = "/api/webhooks/kyc";

class PayloadTooLargeError extends Error {
  constructor() {
    super("Payload too large");
    this.name = "PayloadTooLargeError";
  }
}

async function readBodyWithLimit(
  request: NextRequest,
  maxBytes: number
): Promise<Uint8Array> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    const length = Number(declaredLength);
    if (Number.isFinite(length) && length > maxBytes) {
      throw new PayloadTooLargeError();
    }
  }

  if (!request.body) return new Uint8Array();

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // The request is rejected regardless of whether cancellation succeeds.
      }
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

export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = request.headers.get("x-request-id") ?? crypto.randomUUID();

  // Read exact bytes (bounded): the HMAC is over the bytes Synaps sent, so
  // re-serialising a parsed object would change the signature.
  let rawBytes: Uint8Array;
  try {
    rawBytes = await readBodyWithLimit(request, MAX_SYNAPS_WEBHOOK_BODY_BYTES);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return NextResponse.json(
        {
          success: false,
          code: "payload_too_large",
          message: `Webhook payload exceeds ${MAX_SYNAPS_WEBHOOK_BODY_BYTES} bytes`,
          requestId,
        },
        { status: 413 }
      );
    }
    return NextResponse.json(
      { success: false, message: "Unable to read request body", requestId },
      { status: 400 }
    );
  }

  const rawBody = new TextDecoder().decode(rawBytes);
  const signature = request.headers.get(SYNAPS_SIGNATURE_HEADER);
  const signatureResult = verifySynapsSignature(
    rawBytes,
    signature,
    process.env.SYNAPS_WEBHOOK_SECRET
  );

  if (signatureResult === "missing") {
    return NextResponse.json(
      { success: false, message: "Missing webhook signature", requestId },
      { status: 401 }
    );
  }
  if (signatureResult === "invalid") {
    logger.warn("Synaps webhook signature rejected", { requestId, route: ROUTE });
    return NextResponse.json(
      { success: false, message: "Invalid webhook signature", requestId },
      { status: 401 }
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json(
      { success: false, message: "Malformed JSON payload", requestId },
      { status: 400 }
    );
  }

  const parsed = parseSynapsWebhook(body);
  if (!parsed.ok) {
    return NextResponse.json(
      { success: false, message: `Invalid webhook payload: ${parsed.error}`, requestId },
      { status: 400 }
    );
  }

  const { event, sessionId, walletAddress, synapsStatus, kycStatus } = parsed.value;

  // An unmapped Synaps state is accepted (so Synaps does not retry it) but
  // never written: guessing a status for it could downgrade a verified wallet.
  // The state name is logged so ops can extend SYNAPS_STATUS_MAP; it is a
  // provider enum value, not identity data.
  if (kycStatus === null) {
    logger.warn("Synaps webhook status not mapped; ignoring", {
      requestId,
      route: ROUTE,
      event,
      synapsStatus,
    });
    return NextResponse.json({
      success: true,
      message: "Event accepted but status is not recognised",
      data: { event, kycStatus: null, applied: false },
    });
  }

  // A session with no resolvable wallet is accepted (Synaps must not retry a
  // payload we will never accept) but there is nothing local to update.
  if (!walletAddress) {
    logger.warn("Synaps webhook has no resolvable wallet alias", {
      requestId,
      route: ROUTE,
      event,
      synapsStatus,
    });
    return NextResponse.json({
      success: true,
      message: "Event accepted but no wallet alias to update",
      data: { event, kycStatus, applied: false },
    });
  }

  const record = setKycStatus(walletAddress, kycStatus, sessionId);

  logger.info("Synaps webhook applied", {
    requestId,
    route: ROUTE,
    event,
    synapsStatus,
    kycStatus: record.status,
  });

  return NextResponse.json({
    success: true,
    message: "Webhook processed successfully",
    data: {
      event,
      kycStatus: record.status,
      updatedAt: record.updatedAt,
      applied: record.status === kycStatus,
    },
  });
}

/**
 * Current KYC status for a wallet.
 *
 * Returns `none` for an address with no record rather than 404: "we have never
 * seen a verification for you" is a status, not an error, and the poller would
 * otherwise have to treat its normal steady state as a failure.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const address = request.nextUrl.searchParams.get("address");

  if (!isStellarAddress(address)) {
    return NextResponse.json(
      { success: false, message: "A valid Stellar address is required" },
      { status: 400 }
    );
  }

  const record = getKycStatus(address);

  return NextResponse.json({
    success: true,
    data: {
      kycStatus: record?.status ?? "none",
      updatedAt: record?.updatedAt ?? null,
    },
  });
}
