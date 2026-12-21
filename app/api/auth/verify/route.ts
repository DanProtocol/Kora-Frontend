import { NextRequest, NextResponse } from "next/server";
import * as StellarSdk from "@stellar/stellar-sdk";
import { logger } from "@/lib/logger";
import { verifyCsrf } from "@/lib/csrf";
import { checkAuthRateLimit } from "@/lib/authRateLimit";
import { markWalletVerified } from "@/lib/verifiedSessions";
import {
  consumeNonce,
  getNonceCreatedAt,
  getNonceOwner,
  NONCE_TTL_MS,
} from "../challenge/store";

interface VerifyRequest {
  challenge: string;
  signature: string;
  publicKey: string;
}

/** Typed failure codes returned by POST /api/auth/verify. */
export type VerifyErrorCode =
  | "challenge_expired"
  | "nonce_unknown"
  | "nonce_used"
  | "bad_signature"
  | "bad_format"
  | "public_key_mismatch";

interface VerifyResponse {
  verified: boolean;
  expiresAt: number;
  message?: string;
  code?: VerifyErrorCode;
}

const STATUS: Record<VerifyErrorCode, number> = {
  bad_format: 400,
  challenge_expired: 401,
  nonce_unknown: 401,
  bad_signature: 401,
  nonce_used: 409,
  public_key_mismatch: 401,
};

const MESSAGES: Record<VerifyErrorCode, string> = {
  bad_format: "Invalid verification request",
  challenge_expired: "Challenge expired. Please request a new challenge.",
  nonce_unknown: "Challenge nonce not found. Please request a new challenge.",
  nonce_used: "Challenge already used. Please request a new challenge.",
  bad_signature: "Signature verification failed",
  public_key_mismatch: "Challenge was not issued to this public key",
};

/** Max tolerated clock skew for a challenge timestamp in the future. */
export const CHALLENGE_FUTURE_SKEW_MS = 30 * 1000;
/** Challenge max age — single source of truth is the nonce store's TTL. */
export const CHALLENGE_MAX_AGE_MS = NONCE_TTL_MS;

function fail(code: VerifyErrorCode): NextResponse<VerifyResponse> {
  return NextResponse.json(
    { verified: false, expiresAt: 0, code, message: MESSAGES[code] },
    { status: STATUS[code] }
  );
}

/**
 * POST /api/auth/verify
 * Verifies that a signature is valid for the given challenge and public key.
 *
 * Failures return verified:false plus a typed `code` and a 4xx status
 * (400 bad_format, 401 challenge_expired/nonce_unknown/bad_signature,
 * 409 nonce_used); internal errors return 500 with no details.
 *
 * Replay protection: the nonce must have been issued, is single-use, the
 * challenge timestamp must match the issued nonce, must not be in the future
 * beyond a small skew, and must be within the nonce TTL.
 */
export async function POST(request: NextRequest): Promise<NextResponse<VerifyResponse>> {
  const limited = checkAuthRateLimit(request, "verify");
  if (limited) return limited as NextResponse<VerifyResponse>;

  const csrfError = verifyCsrf(request);
  if (csrfError) return csrfError as NextResponse<VerifyResponse>;

  const requestId = request.headers.get("x-request-id") ?? crypto.randomUUID();
  try {
    let body: VerifyRequest;
    try {
      body = (await request.json()) as VerifyRequest;
    } catch {
      return fail("bad_format");
    }
    const { challenge, signature, publicKey } = body ?? ({} as VerifyRequest);

    if (
      typeof challenge !== "string" ||
      typeof signature !== "string" ||
      typeof publicKey !== "string" ||
      !challenge ||
      !signature ||
      !publicKey
    ) {
      return fail("bad_format");
    }

    // "Kora Protocol authentication: {timestamp}:{nonce}"
    const challengeMatch = challenge.match(
      /^Kora Protocol authentication: (G[A-Z2-7]{55}):(\d+):([a-f0-9]+)$/
    );
    if (!challengeMatch) return fail("bad_format");

    const [, challengeKey, timestampStr, nonce] = challengeMatch;
    const challengeTimestamp = parseInt(timestampStr, 10);
    const now = Date.now();

    // Future-dated challenges (beyond small skew) are never valid.
    if (challengeTimestamp - now > CHALLENGE_FUTURE_SKEW_MS) return fail("bad_format");

    const createdAt = getNonceCreatedAt(nonce);
    if (createdAt === undefined) {
      logger.warn("Verification attempt with unknown nonce", { requestId, route: "/api/auth/verify" });
      return fail("nonce_unknown");
    }

    // Timestamp must match what the server issued for this nonce.
    if (challengeTimestamp !== createdAt) return fail("bad_format");

    if (now - createdAt > CHALLENGE_MAX_AGE_MS) return fail("challenge_expired");

    // Wallet binding: the nonce must be redeemed by the key it was issued to.
    // The nonce is consumed either way so a mismatch cannot be retried.
    const ownerMatches =
      getNonceOwner(nonce) === publicKey && challengeKey === publicKey;

    if (!consumeNonce(nonce)) {
      logger.warn("Replay attack detected: nonce already used", { requestId, route: "/api/auth/verify" });
      return fail("nonce_used");
    }

    if (!ownerMatches) {
      logger.warn("Challenge nonce redeemed by a different public key", { requestId, route: "/api/auth/verify" });
      return fail("public_key_mismatch");
    }

    // Verify the signature using Stellar SDK's Keypair
    try {
      const keypair = StellarSdk.Keypair.fromPublicKey(publicKey);
      const valid = keypair.verify(
        Buffer.from(challenge, "utf-8"),
        Buffer.from(signature, "base64")
      );
      if (!valid) return fail("bad_signature");

      const SESSION_DURATION = 60 * 60 * 1000;
      const expiresAt = now + SESSION_DURATION;
      markWalletVerified(publicKey, expiresAt);
      return NextResponse.json({ verified: true, expiresAt });
    } catch (verifyError) {
      // Invalid public key / signature encoding
      logger.error("Verification error", { requestId, route: "/api/auth/verify", error: verifyError });
      return fail("bad_signature");
    }
  } catch (error) {
    logger.error("Error processing verify request", { requestId, route: "/api/auth/verify", error });
    return NextResponse.json(
      { verified: false, expiresAt: 0, message: "Internal server error" },
      { status: 500 }
    );
  }
}
