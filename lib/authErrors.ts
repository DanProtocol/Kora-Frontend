/** Typed error codes returned by POST /api/auth/verify (plus limiter's rate_limited). */
export type VerifyErrorCode =
  | "challenge_expired"
  | "nonce_unknown"
  | "nonce_used"
  | "bad_signature"
  | "bad_format"
  | "rate_limited";

const KNOWN: readonly string[] = [
  "challenge_expired",
  "nonce_unknown",
  "nonce_used",
  "bad_signature",
  "bad_format",
  "rate_limited",
];

export function isVerifyErrorCode(v: unknown): v is VerifyErrorCode {
  return typeof v === "string" && KNOWN.includes(v);
}

export class VerifyError extends Error {
  constructor(public readonly code: VerifyErrorCode | undefined, message: string) {
    super(message);
    this.name = "VerifyError";
  }
}

/** Codes where fetching a fresh challenge and retrying is the right recovery. */
export function shouldRefreshChallenge(code: VerifyErrorCode | undefined): boolean {
  return code === "challenge_expired" || code === "nonce_unknown" || code === "nonce_used";
}
