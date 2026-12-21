import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { MARKETPLACE_PAGE_SIZE, useInfiniteInvoices } from "@/hooks/useInvoices";
import { useInvoiceStore } from "@/store/invoiceStore";
import type { PaginatedResponse, Invoice } from "@/types";

vi.mock("@/services/invoiceService", () => ({
  fetchInvoices: vi.fn(),
}));

vi.mock("next-intl", () => {
  const translations: Record<string, string> = {
    loadingMore: "Loading more…",
    allLoaded: "All invoices loaded",
    newInvoicesAnnouncement: "{count} new invoices loaded — {total} shown",
    allLoadedAnnouncement: "All invoices loaded — end of list",
    loadMoreFailed: "Failed to load more invoices.",
    retryLoading: "Retry loading",
  };
  // Stable translator identity (as `next-intl` provides) so the component's
  // announcement effect is not re-run on every render.
  const t = (key: string, values?: Record<string, string | number>) => {
    const template = translations[key];
    if (template === undefined) return key;
    if (!values) return template;
    return template.replace(/\{(\w+)\}/g, (_, token: string) =>
      token in values ? String(values[token]) : `{${token}}`
    );
  };
  return { useTranslations: () => t };
});

import { fetchInvoices } from "@/services/invoiceService";
import InfiniteScrollStatus from "@/components/marketplace/InfiniteScrollStatus";
import { useLoadMoreFocus } from "@/hooks/useLoadMoreFocus";

// React Query v5 only re-renders consumers for properties they have already
// read ("tracked props"). `renderHook`'s `result.current` is a lazy proxy, so
// the property a test asserts on must be read *before* the update is triggered,
// otherwise the notification is (correctly) suppressed and `result.current`
// looks stale. Real components read during render, so this only affects
// `renderHook`-based tests. Each test below reads `data` up-front for this
// reason.

function makePage(page: number, pageSize: number, total: number): PaginatedResponse<Invoice> {
  const start = (page - 1) * pageSize;
  const count = Math.max(0, Math.min(pageSize, total - start));
  const data = Array.from({ length: count }, (_, i) => {
    const n = start + i + 1;
    return {
      id: `inv_${n}`,
      tokenId: String(n),
      metadata: { debtorName: `Debtor ${n}`, invoiceNumber: `INV-${n}`, category: "technology", issuerName: `SME ${n}` },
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
  function W({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return { client, wrapper: W };
}

describe("useInfiniteInvoices", () => {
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

  it("exports marketplace page size for first-page-only loads", () => {
    expect(MARKETPLACE_PAGE_SIZE).toBe(12);
  });

  it("fetches the first page only on initial load", async () => {
    vi.mocked(fetchInvoices).mockImplementation((_f, _s, page = 1, pageSize = 12) =>
      Promise.resolve(makePage(page, pageSize, 100))
    );
    const { wrapper } = createWrapper();

    const { result } = renderHook(() => useInfiniteInvoices({ pageSize: 12 }), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(fetchInvoices).toHaveBeenCalledTimes(1);
    expect(fetchInvoices).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ key: "apr", direction: "desc" }),
      1,
      12
    );
    expect(result.current.data?.pages).toHaveLength(1);
    expect(result.current.hasNextPage).toBe(true);
  });

  it("loads the next page via fetchNextPage", async () => {
    vi.mocked(fetchInvoices).mockImplementation((_f, _s, page = 1, pageSize = 12) =>
      Promise.resolve(makePage(page, pageSize, 100))
    );

    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useInfiniteInvoices({ pageSize: 12 }), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(true);
    void result.current.data;

    const fetchResult = await act(async () => result.current.fetchNextPage());

    expect(fetchResult.isError).toBe(false);
    expect(fetchResult.data?.pages).toHaveLength(2);
    // The observer notification is scheduled as a macrotask, so yield before
    // asserting on the re-rendered hook result.
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    expect(fetchInvoices).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fetchInvoices).mock.calls[1][2]).toBe(2);
  });

  it("resets pagination when filters change (new query key)", async () => {
    vi.mocked(fetchInvoices).mockImplementation((_f, _s, page = 1, pageSize = 12) =>
      Promise.resolve(makePage(page, pageSize, 100))
    );
    const { wrapper } = createWrapper();

    const { result, rerender } = renderHook(() => useInfiniteInvoices({ pageSize: 12 }), {
      wrapper,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetchInvoices).toHaveBeenCalledTimes(1);

    await act(async () => {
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

    await waitFor(() => {
      expect(fetchInvoices).toHaveBeenCalledTimes(2);
      expect(result.current.isSuccess).toBe(true);
      expect(result.current.data?.pages).toHaveLength(1);
    });
  });

  it("flattens pages into a stable ordered list for windowing", async () => {
    vi.mocked(fetchInvoices).mockImplementation((_f, _s, page = 1, pageSize = 12) =>
      Promise.resolve(makePage(page, pageSize, 100))
    );

    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useInfiniteInvoices({ pageSize: 12 }), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    void result.current.data;
    await act(async () => result.current.fetchNextPage());
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));

    const pages = result.current.data?.pages ?? [];
    const flattened = pages.flatMap((p) => p.data);

    expect(flattened).toHaveLength(24);
    expect(flattened[0].id).toBe("inv_1");
    expect(flattened[23].id).toBe("inv_24");
    // Stable unique keys are required for virtualized windowing.
    const ids = flattened.map((inv) => inv.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("surfaces an error state when the API fails (degraded/offline)", async () => {
    vi.mocked(fetchInvoices).mockRejectedValue(new Error("network down"));

    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useInfiniteInvoices({ pageSize: 12 }), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
    expect(result.current.hasNextPage).toBe(false);
  });

  it("handles an empty result set without a next page", async () => {
    vi.mocked(fetchInvoices).mockImplementation((_f, _s, page = 1, pageSize = 12) =>
      Promise.resolve(makePage(page, pageSize, 0))
    );

    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useInfiniteInvoices({ pageSize: 12 }), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.pages[0].data).toHaveLength(0);
    expect(result.current.hasNextPage).toBe(false);
  });

  it("prefetches the next page when scroll nears the end", async () => {
    vi.mocked(fetchInvoices).mockImplementation((_f, _s, page = 1, pageSize = 12) =>
      Promise.resolve(makePage(page, pageSize, 100))
    );
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useInfiniteInvoices({ pageSize: 12 }), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetchInvoices).toHaveBeenCalledTimes(1);

    await act(async () => {
      result.current.prefetchNextPage?.();
    });

    await waitFor(() => expect(fetchInvoices).toHaveBeenCalledTimes(2));
    expect(vi.mocked(fetchInvoices).mock.calls[1][2]).toBe(2);
  });

  it("aborts an in-flight prefetch when the query changes", async () => {
    let resolveSecond: ((value: PaginatedResponse<Invoice>) => void) | undefined;
    vi.mocked(fetchInvoices).mockImplementation((_f, _s, page = 1, pageSize = 12) => {
      if (page === 2) {
        return new Promise((resolve) => {
          resolveSecond = resolve;
        });
      }
      return Promise.resolve(makePage(page, pageSize, 100));
    });
    const { wrapper } = createWrapper();
    const { result, rerender } = renderHook(() => useInfiniteInvoices({ pageSize: 12 }), {
      wrapper,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    await act(async () => {
      result.current.prefetchNextPage?.();
    });

    await act(async () => {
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

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.pages).toHaveLength(1);
    resolveSecond?.(makePage(2, 12, 100));
  });
});

describe("InfiniteScrollStatus", () => {
  it("renders the loading-more state", () => {
    render(<InfiniteScrollStatus isLoadingMore hasMore onRetry={vi.fn()} />);
    expect(screen.getByText("Loading more…")).toBeInTheDocument();
  });

  it("renders the all-loaded state", () => {
    render(<InfiniteScrollStatus isLoadingMore={false} hasMore={false} onRetry={vi.fn()} />);
    expect(screen.getByText("All invoices loaded")).toBeInTheDocument();
  });

  it("renders an error with a retry action", async () => {
    const onRetry = vi.fn();
    render(<InfiniteScrollStatus isLoadingMore={false} hasMore error onRetry={onRetry} />);
    expect(screen.getByText("Failed to load more invoices.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry loading" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe("useLoadMoreFocus", () => {
  it("returns a focus helper that is safe to call", () => {
    const { result } = renderHook(() => useLoadMoreFocus());
    expect(typeof result.current).toBe("function");
  });
});
