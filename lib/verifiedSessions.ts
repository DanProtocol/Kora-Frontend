/**
 * In-memory registry of wallet addresses that completed the
 * /api/auth/challenge -> /api/auth/verify signature flow, keyed by address
 * with the session's expiry. Upload token verification consults this so
 * pinning can only be authorized for a wallet that actually proved
 * ownership through the challenge flow (Issue #275 follow-up).
 *
 * Note: single-instance in-memory store, same limitation as the existing
 * upload rate limiter — use a shared store (Redis) for multi-instance deploys.
 * See docs/architecture.md#redis-migration-for-rate-limiting-and-shared-state.
 */

/** Maximum number of verified wallets kept in memory (oldest-first eviction). */
export const MAX_VERIFIED_SESSIONS = 1000;

const verifiedWallets = new Map<string, number>(); // walletAddress -> expiresAt (ms)

export function markWalletVerified(walletAddress: string, expiresAt: number): void {
  // Sweep expired entries on write.
  const now = Date.now();
  for (const [addr, exp] of verifiedWallets) {
    if (now > exp) verifiedWallets.delete(addr);
  }
  // Delete first so re-verifying refreshes expiry AND insertion order.
  verifiedWallets.delete(walletAddress);
  // Evict oldest (Map preserves insertion order) to stay within the cap.
  while (verifiedWallets.size >= MAX_VERIFIED_SESSIONS) {
    const oldest = verifiedWallets.keys().next().value;
    if (oldest === undefined) break;
    verifiedWallets.delete(oldest);
  }
  verifiedWallets.set(walletAddress, expiresAt);
}

export function isWalletVerified(walletAddress: string): boolean {
  const expiresAt = verifiedWallets.get(walletAddress);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    verifiedWallets.delete(walletAddress);
    return false;
  }
  return true;
}

/** Exposed for testing only — clears all state between test cases. */
export function clearVerifiedSessions(): void {
  verifiedWallets.clear();
}

/** Exposed for testing only — returns the current registry size. */
export function verifiedSessionCount(): number {
  return verifiedWallets.size;
}
