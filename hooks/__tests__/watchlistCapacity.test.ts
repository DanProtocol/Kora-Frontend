import { describe, it, expect, vi, beforeEach } from "vitest";
import { getWatchlistCapacity } from "@/hooks/useWatchlistAlerts";
import { MAX_WATCHLIST_ITEMS, useInvoiceStore } from "@/store/invoiceStore";

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_STELLAR_NETWORK: "testnet",
    NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE: "Test SDF Network ; September 2015",
  },
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

describe("getWatchlistCapacity", () => {
  it("reports remaining capacity and near-capacity state", () => {
    expect(getWatchlistCapacity(10, 50)).toEqual({
      count: 10,
      max: 50,
      remaining: 40,
      atCapacity: false,
      nearCapacity: false,
    });
    expect(getWatchlistCapacity(46, 50)).toMatchObject({
      remaining: 4,
      nearCapacity: true,
      atCapacity: false,
    });
  });

  it("flags the limit and clamps out-of-range counts", () => {
    expect(getWatchlistCapacity(MAX_WATCHLIST_ITEMS)).toMatchObject({
      remaining: 0,
      atCapacity: true,
    });
    expect(getWatchlistCapacity(999).count).toBe(MAX_WATCHLIST_ITEMS);
  });
});

describe("watchlist store capacity", () => {
  beforeEach(() => {
    useInvoiceStore.setState({
      watchedInvoiceIds: Array.from(
        { length: MAX_WATCHLIST_ITEMS },
        (_, index) => `inv_${index}`
      ),
    });
  });

  it("returns limit-reached and keeps the list unchanged when full", () => {
    const result = useInvoiceStore
      .getState()
      .toggleWatchedInvoice("inv_overflow");

    expect(result).toBe("limit-reached");
    expect(useInvoiceStore.getState().watchedInvoiceIds).toHaveLength(
      MAX_WATCHLIST_ITEMS
    );
    expect(useInvoiceStore.getState().watchedInvoiceIds).not.toContain(
      "inv_overflow"
    );
  });

  it("can always remove an existing item at capacity", () => {
    const result = useInvoiceStore.getState().toggleWatchedInvoice("inv_0");

    expect(result).toBe("removed");
    expect(useInvoiceStore.getState().watchedInvoiceIds).toHaveLength(
      MAX_WATCHLIST_ITEMS - 1
    );
  });
});
