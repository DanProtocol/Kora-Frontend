import { NextRequest, NextResponse } from "next/server";
import { StrKey } from "@stellar/stellar-sdk";
import { logger } from "@/lib/logger";
import { verifyCsrf } from "@/lib/csrf";
import { checkAuthRateLimit } from "@/lib/authRateLimit";
import { generateNonceChallenge, type ChallengeResponse } from "./store";

/**
 * POST /api/auth/challenge
 * Generates a server-side nonce challenge for wallet ownership verification.
 * The client will sign this challenge with their private key.
 *
 * Replay protection:
 * - Each nonce is stored server-side and marked as used on verification.
 * - Nonces expire after 10 minutes.
 * - The verify endpoint checks and invalidates the nonce after use.
 */
export async function POST(_request: NextRequest): Promise<NextResponse> {
  const csrfError = verifyCsrf(_request);
  if (csrfError) return csrfError;

  const limited = checkAuthRateLimit(_request, "challenge");
  if (limited) return limited;

  const requestId = _request.headers.get("x-request-id") ?? crypto.randomUUID();
  const route = "/api/auth/challenge";
  let publicKey: unknown;
  try {
    publicKey = ((await _request.json()) as { publicKey?: unknown })?.publicKey;
  } catch {
    publicKey = undefined;
  }
  if (typeof publicKey !== "string" || !StrKey.isValidEd25519PublicKey(publicKey)) {
    return NextResponse.json(
      { error: "A valid Stellar publicKey is required", code: "INVALID_PUBLIC_KEY", requestId },
      { status: 400 }
    );
  }
  try {
    const data = generateNonceChallenge(publicKey);
    return NextResponse.json<ChallengeResponse>(data);
  } catch (error) {
    logger.error("Error generating challenge", { requestId, route, error });
    return NextResponse.json({ error: "Failed to generate challenge", requestId }, { status: 500 });
  }
}