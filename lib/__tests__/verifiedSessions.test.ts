import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  markWalletVerified,
  isWalletVerified,
  clearVerifiedSessions,
  verifiedSessionCount,
  MAX_VERIFIED_SESSIONS,
} from "../verifiedSessions";

describe("verifiedSessions registry", () => {
  beforeEach(() => {
    clearVerifiedSessions();
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());

  it("verifies a marked wallet and rejects unknown ones", () => {
    markWalletVerified("A", Date.now() + 1000);
    expect(isWalletVerified("A")).toBe(true);
    expect(isWalletVerified("B")).toBe(false);
  });

  it("never exceeds the cap and evicts oldest first (evicted wallet must re-verify)", () => {
    const exp = Date.now() + 60_000;
    for (let i = 0; i < MAX_VERIFIED_SESSIONS + 5; i++) markWalletVerified(`W${i}`, exp);
    expect(verifiedSessionCount()).toBe(MAX_VERIFIED_SESSIONS);
    expect(isWalletVerified("W0")).toBe(false);
    expect(isWalletVerified(`W${MAX_VERIFIED_SESSIONS + 4}`)).toBe(true);
  });

  it("sweeps expired entries on write", () => {
    markWalletVerified("old", Date.now() + 10);
    vi.advanceTimersByTime(100);
    markWalletVerified("new", Date.now() + 1000);
    expect(verifiedSessionCount()).toBe(1);
  });

  it("re-verifying refreshes expiry and recency", () => {
    markWalletVerified("A", Date.now() + 10);
    markWalletVerified("A", Date.now() + 5000);
    vi.advanceTimersByTime(100);
    expect(isWalletVerified("A")).toBe(true);
    expect(verifiedSessionCount()).toBe(1);
  });

  it("clearVerifiedSessions empties the registry", () => {
    markWalletVerified("A", Date.now() + 1000);
    clearVerifiedSessions();
    expect(verifiedSessionCount()).toBe(0);
  });
});
