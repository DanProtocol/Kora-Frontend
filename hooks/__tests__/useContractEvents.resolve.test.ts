import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Invoice } from "@/types/invoice";

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_STELLAR_NETWORK: "testnet",
    NEXT_PUBLIC_MARKETPLACE_CONTRACT_ID: "C_MARKET",
  },
}));
vi.mock("@/lib/stellar/client", () => ({
  getContractEvents: vi.fn(),
  subscribeContractEvents: vi.fn(),
  EVENT_POLL_FALLBACK_INTERVAL_MS: 5000,
  EVENT_STREAM_INTERVAL_MS: 1500,
}));
vi.mock("sonner", () => ({ toast: { info: vi.fn() } }));
vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));

import { resolveInvoiceForEvent } from "../useContractEvents";

function makeInvoice(tokenId: string, id = `inv-${tokenId}`): Invoice {
  return {
    id,
    tokenId,
    businessId: "biz",
    metadata: {
      invoiceNumber: `INV-${tokenId}`,
      category: "services",
      amount: 100,
      currency: "USDC",
      issueDate: "2024-01-01",
      dueDate: "2024-02-01",
      description: "",
      debtorName: "Debtor",
      jurisdiction: "US",
    },
    terms: {
      financingAmount: 100,
      advanceRate: 0.9,
      discountRate: 0.1,
      apr: 10,
      tenor: 30,
      maturityDate: "2024-02-01",
    },
    risk: { tier: "A", score: 80 },
    status: "listed",
    funding: {
      totalRaised: 0,
      targetAmount: 100,
      fundingProgress: 0,
      remainingCapacity: 100,
      investorCount: 0,
    },
    blockchain: { network: "stellar", contractId: "c", tokenId },
    documents: [],
    audit: { createdAt: "2024-01-01T00:00:00.000Z", updatedAt: "2024-01-01T00:00:00.000Z" },
  } as unknown as Invoice;
}

describe("resolveInvoiceForEvent (#1371)", () => {
  let manyInvoices: Invoice[];
  let byTokenId: Record<string, Invoice>;

  beforeEach(() => {
    manyInvoices = Array.from({ length: 5000 }, (_, i) => makeInvoice(String(i + 1)));
    byTokenId = Object.fromEntries(manyInvoices.map((inv) => [inv.tokenId, inv]));
  });

  it("looks up by key in invoicesByTokenId (O(1) path)", () => {
    const target = manyInvoices[4321];
    const resolved = resolveInvoiceForEvent(target.tokenId, {
      invoicesByTokenId: byTokenId,
      invoices: manyInvoices,
    });
    expect(resolved).toBe(target);
  });

  it("falls back to memoized tokenId index when keyed map misses", () => {
    const target = manyInvoices[4999];
    const resolved = resolveInvoiceForEvent(target.tokenId, {
      invoicesByTokenId: {},
      invoices: manyInvoices,
    });
    expect(resolved).toBe(target);
  });

  it("returns undefined for unknown token ids (fallback to invalidation)", () => {
    const resolved = resolveInvoiceForEvent("missing", {
      invoicesByTokenId: byTokenId,
      invoices: manyInvoices,
    });
    expect(resolved).toBeUndefined();
  });

  it("returns undefined when tokenId is missing", () => {
    const resolved = resolveInvoiceForEvent("", {
      invoicesByTokenId: byTokenId,
      invoices: manyInvoices,
    });
    expect(resolved).toBeUndefined();
  });

  it("keeps index fresh when store invoices reference changes", () => {
    const first = [makeInvoice("a")];
    const second = [makeInvoice("b")];
    expect(resolveInvoiceForEvent("a", { invoicesByTokenId: {}, invoices: first })?.tokenId).toBe("a");
    expect(resolveInvoiceForEvent("a", { invoicesByTokenId: {}, invoices: second })).toBeUndefined();
    expect(resolveInvoiceForEvent("b", { invoicesByTokenId: {}, invoices: second })?.tokenId).toBe("b");
  });
});
