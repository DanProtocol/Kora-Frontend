import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useInfiniteInvoices } from "@/hooks/useInvoices";
import { useInvoiceStore } from "@/store/invoiceStore";
import type { Invoice, PaginatedResponse } from "@/types";

vi.mock("@/services/invoiceService", () => ({
  fetchInvoices: vi.fn(),
}));

import { fetchInvoices } from "@/services/invoiceService";

function makePage(page: number, pageSize: number, total: number): PaginatedResponse<Invoice> {
  const start = (page - 1) * pageSize;
  const count = Math.max(0, Math.min(pageSize, total - start));
  const data = Array.from({ length: count }, (_, i) => {
    const n = start + i + 1;
    return {
      id: `inv_${n}`,
      tokenId: String(n),
      metadata: {
        debtorName: `Debtor ${n}`,
        invoiceNumber: `INV-${n}`,
        category: "technology",
        issuerName: `SME ${n}`,
      },
    } as unknown as Invoice;
  });
  return {
    data,
    total,
    page,
    pageSize,
    hasMore: start + pageSize < total,
  };
}

function createWrapper() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
    },
  });
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return { client, wrapper: Wrapper };
}

describe("useInfiniteInvoices prefetchNextPage (#1194)", () => {
  beforeEach(() => {
    vi.mocked(fetchInvoices).mockReset();
    useInvoiceStore.setState({
      filters: {
        categories: [],
        jurisdictions: [],
        riskTiers: [],
        aprRange: [0, 50],
        activeOnly: false,
        showExpired: false,
      },
      sortBy: "apr_desc",
    });
  });

  it("prefetches the next page once and deduplicates repeat calls", async () => {
    vi.mocked(fetchInvoices).mockImplementation((_f, _s, page = 1, pageSize = 12) =>
      Promise.resolve(makePage(page, pageSize, 36))
    );

    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useInfiniteInvoices({ pageSize: 12 }), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetchInvoices).toHaveBeenCalledTimes(1);

    await act(async () => {
      await Promise.all([
        result.current.prefetchNextPage(),
        result.current.prefetchNextPage(),
      ]);
    });

    expect(fetchInvoices).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fetchInvoices).mock.calls[1][2]).toBe(2);
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
  });

  it("discards an in-flight prefetch when filters change", async () => {
    let resolvePage2: ((value: PaginatedResponse<Invoice>) => void) | undefined;
    vi.mocked(fetchInvoices).mockImplementation((_f, _s, page = 1, pageSize = 12) => {
      if (page === 2) {
        return new Promise((resolve) => {
          resolvePage2 = resolve;
        });
      }
      return Promise.resolve(makePage(page, pageSize, 36));
    });

    const { wrapper } = createWrapper();
    const { result, rerender } = renderHook(() => useInfiniteInvoices({ pageSize: 12 }), {
      wrapper,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    act(() => {
      void result.current.prefetchNextPage();
    });

    act(() => {
      useInvoiceStore.setState({
        filters: {
          categories: ["technology"],
          jurisdictions: [],
          riskTiers: [],
          aprRange: [0, 50],
          activeOnly: false,
          showExpired: false,
        },
      });
      rerender();
    });

    await act(async () => {
      resolvePage2?.(makePage(2, 12, 36));
    });

    expect(result.current.data?.pages).toHaveLength(1);
  });

  it("fails silently when prefetch rejects and allows a retry", async () => {
    let page2Attempts = 0;
    vi.mocked(fetchInvoices).mockImplementation((_f, _s, page = 1, pageSize = 12) => {
      if (page === 2) {
        page2Attempts += 1;
        if (page2Attempts === 1) {
          return Promise.reject(new Error("offline"));
        }
      }
      return Promise.resolve(makePage(page, pageSize, 36));
    });

    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useInfiniteInvoices({ pageSize: 12 }), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    await act(async () => {
      await result.current.prefetchNextPage();
    });
    expect(result.current.data?.pages).toHaveLength(1);

    await act(async () => {
      await result.current.prefetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    expect(page2Attempts).toBe(2);
  });

  it("does not prefetch when there is no next page or when disabled", async () => {
    vi.mocked(fetchInvoices).mockImplementation((_f, _s, page = 1, pageSize = 12) =>
      Promise.resolve(makePage(page, pageSize, 5))
    );

    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useInfiniteInvoices({ pageSize: 12 }), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(false);

    await act(async () => {
      await result.current.prefetchNextPage();
    });
    expect(fetchInvoices).toHaveBeenCalledTimes(1);

    const disabledHook = renderHook(() => useInfiniteInvoices({ pageSize: 12, enabled: false }), {
      wrapper: createWrapper().wrapper,
    });
    await act(async () => {
      await disabledHook.result.current.prefetchNextPage();
    });
    expect(fetchInvoices).toHaveBeenCalledTimes(1);
  });
});
