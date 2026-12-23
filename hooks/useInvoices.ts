"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  useQuery,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { queryKeys } from "@/lib/queryKeys";
import { useDebouncedCallback } from "@/hooks/useDebouncedCallback";
import { useQueryTuning } from "@/lib/featureFlags";
import { MARKETPLACE_CACHE_GC_TIME_MS } from "@/lib/queryPersistence";
import { useInvoiceStore } from "@/store/invoiceStore";
import {
  fetchInvoices,
  fetchInvoiceById,
  fetchInvoicesByOwner,
  fetchInvestorPositions,
  fetchBatchInvoicesByTokenIds,
  prepareCreateInvoice,
  prepareFundInvoice,
  prepareUpdateInvoiceStatus,
} from "@/services/invoiceService";
import type {
  CreateInvoiceFormData,
  Invoice,
  InvoiceStatus,
  MarketplaceSortKey,
  PaginatedResponse,
} from "@/types";

// Re-export marketplace prefetch helpers for existing import sites.
export {
  usePrefetchInvoice,
  PREFETCH_DELAY_MS,
  MAX_CONCURRENT_PREFETCHES,
} from "./usePrefetchInvoice";

/**
 * Gate a tuned refetch interval on tab visibility.
 *
 * Returns `false` (no polling) when the interval is disabled for the active
 * network mode, or when the tab is hidden — a backgrounded tab is refreshed on
 * `visibilitychange` instead, so there is nothing to gain from polling it.
 */
function whenVisible(interval: number | false): number | false {
  if (interval === false) return false;
  if (typeof document !== "undefined" && document.visibilityState === "hidden") {
    return false;
  }
  return interval;
}

const SORT_KEY_MAP: Record<string, MarketplaceSortKey> = {
  apr: "apr",
  amount: "amount",
  dueDate: "duration",
  duration: "duration",
  due: "duration",
  listed: "createdAt",
  newest: "createdAt",
  createdAt: "createdAt",
};

function resolveMarketplaceSort(sortBy: string): {
  key: MarketplaceSortKey;
  direction: "asc" | "desc";
} {
  const rawKey = sortBy?.split("_")[0] ?? "apr";
  const key = SORT_KEY_MAP[rawKey] ?? "apr";
  // due_soonest / newest style keys
  if (sortBy === "due_soonest") return { key: "duration", direction: "asc" };
  if (sortBy === "due_latest") return { key: "duration", direction: "desc" };
  if (sortBy === "newest") return { key: "createdAt", direction: "desc" };
  const direction = sortBy?.endsWith("asc") ? "asc" : "desc";
  return { key, direction };
}

// ─── List ─────────────────────────────────────────────────────────────────────

export function useInvoices(pageOrOpts?: number | { refetchInterval?: number }, opts?: { refetchInterval?: number }) {
  const page = typeof pageOrOpts === "number" ? pageOrOpts : 1;
  const refetchInterval = typeof pageOrOpts === "object" ? pageOrOpts?.refetchInterval : opts?.refetchInterval;
  const { filters, sort } = useInvoiceStore();
  const tuning = useQueryTuning();
  return useQuery({
    queryKey: queryKeys.invoices.list(filters, sort, page),
    queryFn: () =>
      fetchInvoices(
        filters,
        { key: SORT_KEY_MAP[sort.sortBy] ?? "apr", direction: sort.sortDir },
        page
      ),
    staleTime: tuning.staleTime,
    gcTime: Math.max(tuning.gcTime, MARKETPLACE_CACHE_GC_TIME_MS),
    meta: { persistOffline: true },
    // An explicit caller-supplied interval wins over the mode default; before
    // this it was computed and then silently ignored by a hard-coded 15 s.
    refetchInterval: () => whenVisible(refetchInterval ?? tuning.listRefetchInterval),
    refetchIntervalInBackground: false,
  });
}

/** Default page size for marketplace infinite scroll. */
export const MARKETPLACE_PAGE_SIZE = 12;

/**
 * Cursor/page-based infinite invoice list for the marketplace.
 * Initial load fetches page 1 only; call fetchNextPage as the sentinel intersects.
 * Filter/sort changes reset pagination via the query key.
 */
export function useInfiniteInvoices(options?: {
  pageSize?: number;
  enabled?: boolean;
}) {
  const pageSize = options?.pageSize ?? MARKETPLACE_PAGE_SIZE;
  const enabled = options?.enabled ?? true;
  const filters = useInvoiceStore((s) => s.filters);
  const sortBy = useInvoiceStore((s) => s.sortBy);
  const tuning = useQueryTuning();

  const queryClient = useQueryClient();

  // Filter controls (notably the continuous APR range slider) update the store
  // on every change. Keep the UI immediate but debounce the values that build
  // the query key so dragging a filter does not spam the indexer.
  const [queryFilters, setQueryFilters] = useState(filters);
  const commitQueryFilters = useDebouncedCallback(setQueryFilters, 400);

  useEffect(() => {
    commitQueryFilters(filters);
  }, [filters, commitQueryFilters]);

  const infiniteKey = useMemo(
    () => queryKeys.invoices.infinite(queryFilters, sortBy, pageSize),
    [queryFilters, sortBy, pageSize]
  );

  const query = useInfiniteQuery({
    queryKey: infiniteKey,
    queryFn: ({ pageParam }) =>
      fetchInvoices(
        {
          categories: queryFilters.categories,
          jurisdictions: queryFilters.jurisdictions,
          riskTiers: queryFilters.riskTiers,
          aprRange: queryFilters.aprRange,
          activeOnly: queryFilters.activeOnly,
        },
        resolveMarketplaceSort(sortBy),
        pageParam,
        pageSize
      ),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
    enabled,
    staleTime: tuning.staleTime,
    gcTime: Math.max(tuning.gcTime, MARKETPLACE_CACHE_GC_TIME_MS),
    meta: { persistOffline: true },
  });

  // Track in-flight prefetch and deduplicate repeated triggers for the same page.
  const prefetchAbortRef = useRef<AbortController | null>(null);
  const prefetchedKeyRef = useRef<string | null>(null);
  const latestRef = useRef({
    enabled,
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    data: query.data,
    infiniteKey,
    filters,
    queryFilters,
    sortBy,
    pageSize,
  });

  latestRef.current = {
    enabled,
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    data: query.data,
    infiniteKey,
    filters,
    queryFilters,
    sortBy,
    pageSize,
  };

  // Abort any in-flight prefetch immediately when query inputs change.
  useEffect(() => {
    prefetchAbortRef.current?.abort();
    prefetchAbortRef.current = null;
    prefetchedKeyRef.current = null;
  }, [filters, sortBy, pageSize, enabled]);

  useEffect(
    () => () => {
      prefetchAbortRef.current?.abort();
      prefetchAbortRef.current = null;
    },
    []
  );

  const prefetchNextPage = useCallback(async () => {
    const current = latestRef.current;
    if (!current.enabled || !current.hasNextPage || current.isFetchingNextPage) return;

    const pages = current.data?.pages;
    if (!pages || pages.length === 0) return;

    const lastPage = pages[pages.length - 1];
    if (!lastPage?.hasMore) return;

    const nextPage = lastPage.page + 1;
    const dedupKey = `${JSON.stringify(current.infiniteKey)}:${nextPage}`;
    if (prefetchedKeyRef.current === dedupKey) return;

    prefetchAbortRef.current?.abort();
    const controller = new AbortController();
    prefetchAbortRef.current = controller;
    prefetchedKeyRef.current = dedupKey;

    const targetKey = current.infiniteKey;
    const rawFiltersAtStart = current.filters;
    const targetFilters = current.queryFilters;
    const targetSort = resolveMarketplaceSort(current.sortBy);
    const targetPageSize = current.pageSize;

    try {
      const pageData = await fetchInvoices(
        {
          categories: targetFilters.categories,
          jurisdictions: targetFilters.jurisdictions,
          riskTiers: targetFilters.riskTiers,
          aprRange: targetFilters.aprRange,
          activeOnly: targetFilters.activeOnly,
        },
        targetSort,
        nextPage,
        targetPageSize
      );

      if (
        controller.signal.aborted ||
        prefetchAbortRef.current !== controller ||
        latestRef.current.filters !== rawFiltersAtStart
      ) {
        return;
      }

      queryClient.setQueryData<InfiniteData<PaginatedResponse<Invoice>, number>>(
        targetKey,
        (old) => {
          if (!old) return old;
          if (
            old.pageParams.includes(nextPage) ||
            old.pages.some((p) => p.page === nextPage)
          ) {
            return old;
          }
          return {
            pages: [...old.pages, pageData],
            pageParams: [...old.pageParams, nextPage],
          };
        }
      );
    } catch {
      // Prefetch is best-effort; clear dedup key so a later scroll retry can re-attempt.
      if (prefetchedKeyRef.current === dedupKey) {
        prefetchedKeyRef.current = null;
      }
    } finally {
      if (prefetchAbortRef.current === controller) {
        prefetchAbortRef.current = null;
      }
    }
  }, [queryClient]);

  return {
    ...query,
    prefetchNextPage,
  };
}

// ─── Detail ───────────────────────────────────────────────────────────────────

const ACTIVE_STATUSES = new Set(["listed", "partially_funded"]);

export function useInvoice(id: string, walletAddress?: string) {
  const tuning = useQueryTuning();
  return useQuery({
    queryKey: queryKeys.invoices.detail(id),
    queryFn: () => fetchInvoiceById(id, walletAddress),
    enabled: !!id,
    staleTime: tuning.staleTime,
    gcTime: Math.max(tuning.gcTime, MARKETPLACE_CACHE_GC_TIME_MS),
    meta: { persistOffline: true },
    refetchInterval: (query) => {
      // Only invoices that can still change are worth polling at all: a
      // settled or fully-funded invoice is terminal until an event says
      // otherwise, and events invalidate this key directly.
      const status = query.state.data?.status;
      if (!status || !ACTIVE_STATUSES.has(status)) return false;
      if ((query.state.data?.funding.fundingProgress ?? 0) >= 1) return false;
      return whenVisible(tuning.detailRefetchInterval);
    },
    refetchIntervalInBackground: false,
  });
}

// ─── SME invoices ─────────────────────────────────────────────────────────────

export function useSMEInvoices(address: string | undefined) {
  const tuning = useQueryTuning();
  return useQuery({
    queryKey: queryKeys.invoices.byOwner(address ?? ""),
    queryFn: () => fetchInvoicesByOwner(address!),
    enabled: !!address,
    staleTime: tuning.staleTime,
    gcTime: tuning.gcTime,
    // Backstop poll, gated on tab visibility. Disabled entirely in mock mode.
    refetchInterval: () => whenVisible(tuning.ownerRefetchInterval),
    refetchIntervalInBackground: false,
  });
}

// ─── Batch polling ────────────────────────────────────────────────────────────

/**
 * Batch-fetch and poll a set of invoices by tokenId.
 *
 * - Batches calls in chunks of 20 (enforced in the service layer).
 * - Polling runs every 30 s, paused when the page is hidden (Page Visibility API)
 *   OR when the sentinel element is not in the viewport (Intersection Observer).
 * - In mock mode the service returns from MOCK_INVOICES — no RPC calls are made.
 * - Results are merged into invoiceStore.invoicesByTokenId keyed by tokenId.
 *
 * @param tokenIds        Array of on-chain tokenId strings to watch.
 * @param walletAddress   Used as fee-source for read simulations (live mode only).
 * @param sentinelRef     Optional ref to an element; polling pauses when it leaves
 *                        the viewport (Intersection Observer). Falls back to page
 *                        visibility alone when omitted.
 */
export function useBatchInvoicePolling(
  tokenIds: string[],
  walletAddress: string | undefined,
  sentinelRef?: React.RefObject<Element | null>
) {
  const queryClient = useQueryClient();
  const { mergeInvoicesBatch } = useInvoiceStore();
  const tuning = useQueryTuning();

  // Track intersection visibility via a ref so the refetchInterval closure
  // always reads the latest value without causing re-renders.
  const isVisibleRef = useRef(true);

  useEffect(() => {
    if (!sentinelRef?.current) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        isVisibleRef.current = entry.isIntersecting;
      },
      { threshold: 0 }
    );

    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [sentinelRef]);

  const enabled = tokenIds.length > 0 && !!walletAddress;

  const query = useQuery({
    queryKey: queryKeys.invoices.batch(tokenIds),
    queryFn: async () => {
      const invoices = await fetchBatchInvoicesByTokenIds(tokenIds, walletAddress!);
      // Merge into Zustand store so the rest of the UI stays in sync
      mergeInvoicesBatch(invoices);
      return invoices;
    },
    enabled,
    staleTime: tuning.staleTime,
    gcTime: tuning.gcTime,
    refetchInterval: () => {
      // Pause when the sentinel element has scrolled out of view. Tab
      // visibility and the mode default are handled by whenVisible().
      if (!isVisibleRef.current) {
        return false;
      }
      return whenVisible(tuning.batchRefetchInterval);
    },
    refetchIntervalInBackground: false,
  });

  // Also listen to the Page Visibility API and manually trigger a refetch when
  // the tab becomes visible again so the data is fresh immediately on return.
  useEffect(() => {
    if (!enabled) return;

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        queryClient.invalidateQueries({
          queryKey: queryKeys.invoices.batch(tokenIds),
        });
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
    // tokenIds is an array — stringify to avoid stale closure on identity change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, queryClient, tokenIds.join(",")]);

  return query;
}

// ─── Investor positions ───────────────────────────────────────────────────────

export function useInvestorPositions(address: string | undefined) {
  const tuning = useQueryTuning();
  return useQuery({
    queryKey: queryKeys.invoices.positions(address ?? ""),
    queryFn: () => fetchInvestorPositions(address!),
    enabled: !!address,
    staleTime: tuning.staleTime,
    gcTime: tuning.gcTime,
  });
}

// ─── Create invoice mutation ──────────────────────────────────────────────────

export function useInvoiceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      formData,
      ownerAddress,
      onProgress,
    }: {
      formData: CreateInvoiceFormData;
      ownerAddress: string;
      onProgress?: (p: number) => void;
    }) => {
      if (typeof window !== "undefined" && !window.navigator.onLine) {
        return Promise.reject(new Error("You're offline. Reconnect to create an invoice."));
      }
      return prepareCreateInvoice(formData, ownerAddress, onProgress);
    },

    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.invoices.all });
    },
  });
}

// ─── Update invoice status mutation ──────────────────────────────────────────

export function useUpdateStatusMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      tokenId,
      from,
      to,
      ownerAddress,
    }: {
      tokenId: string;
      from: InvoiceStatus;
      to: InvoiceStatus;
      ownerAddress: string;
    }) => {
      if (typeof window !== "undefined" && !window.navigator.onLine) {
        return Promise.reject(new Error("You're offline. Reconnect to update invoice status."));
      }
      return prepareUpdateInvoiceStatus(tokenId, from, to, ownerAddress);
    },

    onSettled: (_data, _err, { tokenId, ownerAddress }) => {
      // Invalidate both the owner query and the individual detail so the UI
      // reflects the new status immediately after confirmation.
      queryClient.invalidateQueries({ queryKey: queryKeys.invoices.byOwner(ownerAddress) });
      queryClient.invalidateQueries({ queryKey: queryKeys.invoices.detail(tokenId) });
    },
  });
}

export function useFundInvoiceMutation() {
  const queryClient = useQueryClient();
  const { updateInvoiceFunding } = useInvoiceStore();

  return useMutation({
    mutationFn: ({
      tokenId,
      amount,
      investorAddress,
    }: {
      tokenId: string;
      amount: number;
      investorAddress: string;
    }) => {
      if (typeof window !== "undefined" && !window.navigator.onLine) {
        return Promise.reject(new Error("You're offline. Reconnect to fund this invoice."));
      }
      return prepareFundInvoice(tokenId, amount, investorAddress);
    },

    onMutate: async ({ tokenId, amount }) => {
      const { invoices } = useInvoiceStore.getState();
      const invoice = invoices.find((i) => i.tokenId === tokenId);
      if (invoice) {
        updateInvoiceFunding(invoice.id, invoice.funding.totalRaised + amount);
      }
    },

    onSettled: (_data, _err, { tokenId }) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.invoices.detail(tokenId),
      });
    },
  });
}
