"use client";

import { motion } from "framer-motion";
import { useMemo, useCallback, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
const YieldVarianceChart = dynamic(() => import("@/components/analytics/YieldVarianceChart"), {
  ssr: false,
});

const AnalyticsCharts = dynamic(() => import("@/components/analytics/AnalyticsCharts"), {
  ssr: false,
  loading: () => <AnalyticsSkeleton />,
});

const YieldProjectionCalculator = dynamic(
  () =>
    import("@/components/dashboard/YieldProjectionCalculator").then(
      (mod) => mod.YieldProjectionCalculator
    ),
  {
    ssr: false,
    loading: () => (
      <div className="h-[400px] w-full animate-pulse rounded-xl border border-zinc-800 bg-zinc-950/50" />
    ),
  }
);
import { BarChart3, DollarSign, TrendingUp, Shield } from "lucide-react";
import { AnalyticsSkeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/LocaleProvider";
import { StatCard } from "@/components/ui/stat-card";
import { useWallet } from "@/hooks/useWallet";
import { useFormatters } from "@/hooks/useFormatters";
import { usePositions } from "@/hooks/usePositions";
import {
  buildDigestDocument,
  buildDigestMailto,
  digestDashboardLink,
  digestFilename,
} from "@/lib/portfolioDigest";
import { renderDigestPdf } from "@/lib/portfolioDigestPdf";
import {
  useUIStore,
  useInvoiceStore,
  DEFAULT_FILTERS as MARKETPLACE_DEFAULT_FILTERS,
} from "@/store";
import { Button } from "@/components/ui/button";
import { useTranslations } from "next-intl";
import { PrintButton, PrintLayout } from "@/components/ui/print-layout";
import { exportChartPng, exportCsv, exportPdf } from "@/lib/export";
import {
  ANALYTICS_CHART_COLUMNS,
  analyticsChartExportFilename,
  getAnalyticsChartCsvRows,
  getAnalyticsChartElementId,
  type AnalyticsChartType,
} from "@/lib/analyticsChartExport";
import { VintageCohortTable } from "@/components/analytics/VintageCohortTable";
import {
  PORTFOLIO_EXPORT_HEADERS,
  filterPositionsForExport,
  positionsToExportRows,
  portfolioExportFilename,
  portfolioPdfFilename,
  resolveDateRangeBounds,
} from "@/lib/portfolioExport";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { AnalyticsFilterBar } from "@/components/analytics/AnalyticsFilterBar";
import {
  filtersFromParams,
  filtersToParams,
  type AnalyticsFilters,
} from "@/lib/analyticsFilters";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import {
  aggregatePositions,
  buildPortfolioTimeSeries,
  marketplacePathForAllocation,
  allocationToMarketplaceFilters,
} from "@/lib/portfolioAllocation";

// ── Page ──────────────────────────────────────────────────────────────────────

function PortfolioAnalyticsInner() {
  const { isConnected, address } = useWallet();
  const { setWalletModalOpen } = useUIStore();
  const { setFilters, resetFilters } = useInvoiceStore();
  const t = useTranslations("analytics");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { copy, copied, error: copyError } = useCopyToClipboard();

  // Single positionsQuery — refetch every 30 s while tab is visible
  const positionsQuery = usePositions(address ?? undefined, { refetchInterval: 30_000 });

  const { formatCurrency, formatPercentage, formatNumber } = useFormatters();
  const filters = useMemo(() => filtersFromParams(searchParams), [searchParams]);

  const handleFiltersChange = useCallback(
    (next: AnalyticsFilters) => {
      const params = filtersToParams(next, searchParams);
      const qs = params.toString();
      router.replace(qs ? `?${qs}` : "?", { scroll: false });
    },
    [router, searchParams]
  );

  // Issue #1178: expose a canonical, shareable URL for the current cohort.
  // Unrelated params (UTMs, etc.) are preserved by filtersToParams.
  const handleCopyLink = useCallback(async () => {
    const params = filtersToParams(filters, searchParams);
    const qs = params.toString();
    const url = `${window.location.origin}${pathname}${qs ? `?${qs}` : ""}`;
    await copy(url);
  }, [copy, filters, pathname, searchParams]);

  const handleRiskSegmentClick = useCallback(
    (riskTier: string) => {
      const allocationFilter = { dimension: "riskTier" as const, value: riskTier };
      resetFilters();
      setFilters({
        ...MARKETPLACE_DEFAULT_FILTERS,
        ...allocationToMarketplaceFilters(allocationFilter),
      });
      router.push(marketplacePathForAllocation(allocationFilter));
    },
    [resetFilters, setFilters, router]
  );

  const positionsData = useMemo(() => positionsQuery.data ?? [], [positionsQuery.data]);
  const filteredPositions = useMemo(
    () => filterPositionsForExport(positionsData, filters),
    [positionsData, filters]
  );
  const exportRows = useMemo(() => positionsToExportRows(filteredPositions), [filteredPositions]);
  const hasExportData = exportRows.length > 0;

  // ── PDF digest (#602) ─────────────────────────────────────────────────────
  const [isGeneratingDigest, setIsGeneratingDigest] = useState(false);
  const [chartExportError, setChartExportError] = useState<string | null>(null);

  // Composed from the *unfiltered* list plus the active filters:
  // `buildDigestDocument` re-applies them, so the digest provably reflects
  // the same rows the page is showing. Shared by the PDF and mailto actions
  // so both read from one source of truth.
  const buildDigest = useCallback(
    () =>
      buildDigestDocument({
        positions: positionsData,
        filters,
        formatCurrency: (value) => formatCurrency(value, "USDC"),
        formatPercent: (value) => formatPercentage(value, 2),
      }),
    [positionsData, filters, formatCurrency, formatPercentage]
  );

  const handleDownloadDigest = useCallback(async () => {
    setIsGeneratingDigest(true);
    try {
      await renderDigestPdf(buildDigest(), { filename: digestFilename() });
    } catch (error) {
      console.error("[analytics] digest generation failed", error);
    } finally {
      setIsGeneratingDigest(false);
    }
  }, [buildDigest]);

  // Issue #710: mailto share for advisors/forwarding — summary stats only,
  // no position-level rows (see buildDigestMailto's doc comment for why).
  const handleShareDigest = useCallback(() => {
    window.location.href = buildDigestMailto(
      buildDigest(),
      (value) => formatCurrency(value, "USDC"),
      "",
      digestDashboardLink(window.location.origin)
    );
  }, [buildDigest, formatCurrency]);

  // The same filtered live positions drive the charts, table, and exports.
  // Explicit mock mode is handled by usePositions; an empty live portfolio
  // produces a zero baseline instead of fabricated growth.
  const { portfolio, yieldData, monthly } = useMemo(() => {
    const { from, to } = resolveDateRangeBounds(
      filters.dateRange,
      filters.customDateRange
    );
    return buildPortfolioTimeSeries(filteredPositions, to ?? from ?? new Date());
  }, [filteredPositions, filters.dateRange, filters.customDateRange]);
  const risk = useMemo(() => {
    const slices = aggregatePositions(filteredPositions, "riskTier").map((s) => ({
      name: s.name,
      value: Math.round(s.percent * 10) / 10,
      color: s.color,
    }));
    if (filters.riskTier === "all") return slices;
    return slices.filter((d) => d.name === filters.riskTier);
  }, [filteredPositions, filters.riskTier]);
  const totalInvested = filteredPositions.reduce(
    (sum, position) => sum + position.investedAmount,
    0
  );
  const totalExpected = filteredPositions.reduce(
    (sum, position) => sum + position.expectedReturn,
    0
  );
  const totalYield = totalExpected - totalInvested;
  const averageApr = filteredPositions.length
    ? filteredPositions.reduce((sum, position) => sum + (position.invoice?.terms.apr ?? 0), 0) /
      filteredPositions.length
    : 0;

  const defaultTier = useMemo(() => {
    const RISK_TIERS_LIST = ["AAA", "AA", "A", "BBB", "BB", "B", "CCC"];
    const validPositions = filteredPositions.filter(
      (p) => p.invoice?.riskTier && RISK_TIERS_LIST.includes(p.invoice.riskTier)
    );
    if (validPositions.length === 0) {
      return "A";
    }
    let totalWeight = 0;
    let weightedSum = 0;
    for (const pos of validPositions) {
      const tier = pos.invoice!.riskTier!;
      const weight = pos.investedAmount;
      const index = RISK_TIERS_LIST.indexOf(tier);
      weightedSum += index * weight;
      totalWeight += weight;
    }
    if (totalWeight === 0) return "A";
    const avgIndex = Math.round(weightedSum / totalWeight);
    return RISK_TIERS_LIST[avgIndex] || "A";
  }, [filteredPositions]);

  const stats = [
    {
      label: t("stats.totalDeployed"),
      value: formatCurrency(totalInvested, "USDC", true),
      change: t("stats.positionsCount", { count: filteredPositions.length }),
      changePositive: true,
      icon: <DollarSign className="h-4 w-4" />,
    },
    {
      label: t("stats.totalYield"),
      value: formatCurrency(totalYield, "USDC", true),
      change:
        totalInvested > 0
          ? t("stats.return", { percent: formatPercentage((totalYield / totalInvested) * 100, 1) })
          : t("stats.return", { percent: formatPercentage(0, 1) }),
      changePositive: true,
      icon: <TrendingUp className="h-4 w-4" />,
    },
    {
      label: t("stats.activePositions"),
      value: formatNumber(filteredPositions.length),
      icon: <BarChart3 className="h-4 w-4" />,
    },
    {
      label: t("stats.averageApr"),
      value: formatPercentage(averageApr, 1),
      change: t("stats.acrossFilteredPositions"),
      changePositive: true,
      icon: <Shield className="h-4 w-4" />,
    },
  ];

  const handleExportCsv = useCallback(() => {
    if (!hasExportData) return;
    exportCsv(exportRows as Record<string, unknown>[], portfolioExportFilename(), [
      ...PORTFOLIO_EXPORT_HEADERS,
    ]);
  }, [exportRows, hasExportData]);

  /**
   * Issue #605: cohorts export on their own axis. They are one row per month,
   * not per position, so they cannot share the position CSV's headers.
   */
  const handleExportCohorts = useCallback(
    (rows: Array<Record<string, string | number>>) => {
      if (rows.length === 0) return;
      exportCsv(
        rows as Record<string, unknown>[],
        portfolioExportFilename().replace(/\.csv$/, "-vintage-cohorts.csv"),
        Object.keys(rows[0])
      );
    },
    []
  );

  const handleExportPdf = useCallback(() => {
    if (!hasExportData) return;
    void exportPdf("analytics-report", portfolioPdfFilename());
  }, [hasExportData]);

  const analyticsChartTitle = useCallback(
    (type: AnalyticsChartType) => {
      switch (type) {
        case "portfolio":
          return t("charts.titles.portfolio");
        case "yield":
          return t("charts.titles.yield");
        case "risk":
          return t("charts.titles.risk");
        case "monthly":
          return t("charts.titles.monthly");
      }
    },
    [t]
  );

  const handleExportChartCsv = useCallback(
    (type: AnalyticsChartType) => {
      const rows = getAnalyticsChartCsvRows(type, {
        portfolio,
        yieldData,
        risk,
        monthly,
      });
      if (rows.length === 0) return;
      setChartExportError(null);
      try {
        exportCsv(
          rows as Record<string, unknown>[],
          analyticsChartExportFilename(type, "csv"),
          [...ANALYTICS_CHART_COLUMNS[type]],
          {
            locale,
            headerLabels: {
              month: t("charts.columns.month"),
              value: t("charts.columns.value"),
              yield: t("charts.columns.yield"),
              riskTier: t("charts.columns.riskTier"),
              allocation: t("charts.columns.allocation"),
              return: t("charts.columns.return"),
            },
          }
        );
      } catch (error) {
        console.error("[analytics] chart CSV export failed", error);
        setChartExportError(
          t("charts.exportError", { chart: analyticsChartTitle(type) })
        );
      }
    },
    [portfolio, yieldData, risk, monthly, t, locale, analyticsChartTitle]
  );

  const handleExportChartPng = useCallback(
    async (type: AnalyticsChartType) => {
      setChartExportError(null);
      const ok = await exportChartPng(
        getAnalyticsChartElementId(type),
        analyticsChartExportFilename(type, "png")
      );
      if (!ok) {
        setChartExportError(
          t("charts.exportError", { chart: analyticsChartTitle(type) })
        );
      }
    },
    [t, analyticsChartTitle]
  );

  if (!isConnected) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 text-center"
      >
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-muted">
          <BarChart3 className="h-6 w-6 text-muted-foreground" />
        </div>
        <h2 className="text-2xl font-semibold text-foreground">{t("connectTitle")}</h2>
        <p className="max-w-sm text-sm text-muted-foreground">{t("connectDesc")}</p>
        <Button onClick={() => setWalletModalOpen(true)} className="mt-4">
          <span>{tCommon("connectWallet")}</span>
        </Button>
      </motion.div>
    );
  }

  return (
    <ErrorBoundary>
      <PrintLayout
        title="Kora Portfolio Analytics"
        subtitle="Invoice financing portfolio performance"
      >
        <div id="analytics-report" className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
          {/* Header */}
          <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
            <div data-tour="analytics-header">
              <h1 className="text-2xl font-bold text-zinc-100">{t("title")}</h1>
              <p className="mt-1 text-sm text-zinc-500">{t("subtitle")}</p>
            </div>
            <div className="flex items-center gap-2 print:hidden">
              <button
                type="button"
                data-testid="analytics-copy-link"
                aria-label={t("copyLink")}
                title={t("copyLink")}
                className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm text-zinc-200 transition-colors hover:bg-zinc-700"
                onClick={() => void handleCopyLink()}
              >
                {t("copyLink")}
              </button>
              <span role="status" aria-live="polite" className="sr-only">
                {copied ? t("linkCopied") : copyError ? t("linkCopyFailed") : ""}
              </span>
              <button
                type="button"
                disabled={!hasExportData}
                aria-disabled={!hasExportData}
                className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm text-zinc-200 transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-zinc-800"
                onClick={handleExportCsv}
              >
                Export CSV
              </button>
              <button
                type="button"
                disabled={!hasExportData}
                aria-disabled={!hasExportData}
                className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm text-zinc-200 transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-zinc-800"
                onClick={handleExportPdf}
              >
                Export PDF
              </button>
              {/*
                PDF digest (#602) — distinct from "Export PDF", which
                screenshots this page. The digest is a branded, text-based
                summary of the filtered portfolio with sensitive columns
                redacted, meant to be filed or forwarded.
              */}
              <button
                type="button"
                disabled={!hasExportData || isGeneratingDigest}
                aria-disabled={!hasExportData || isGeneratingDigest}
                aria-label="Download portfolio PDF digest"
                className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm text-zinc-200 transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-zinc-800"
                onClick={handleDownloadDigest}
              >
                {isGeneratingDigest ? "Generating…" : "PDF Digest"}
              </button>
              {/*
                Issue #710: one-click mailto for forwarding the digest summary
                to an advisor — the PDF itself stays on-device, this only
                opens the user's mail client with the summary pre-filled.
              */}
              <button
                type="button"
                disabled={!hasExportData}
                aria-disabled={!hasExportData}
                aria-label="Share portfolio digest via email"
                className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm text-zinc-200 transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-zinc-800"
                onClick={handleShareDigest}
              >
                Share via Email
              </button>
              <PrintButton />
            </div>
          </div>

          {/* Filter bar — changes push new URL params, charts re-slice instantly */}
          <div className="mb-6 print:hidden">
            <AnalyticsFilterBar filters={filters} onChange={handleFiltersChange} />
          </div>

          {/* Stat cards */}
          <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {stats.map((stat, i) => (
              <motion.div
                key={stat.label}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.07 }}
              >
                <StatCard {...stat} />
              </motion.div>
            ))}
          </div>

          {/* Yield Projection Calculator — code-split via lib/lazyModules */}
          <div className="mb-6 print-hidden">
            <YieldProjectionCalculator defaultTier={defaultTier} />
          </div>

          {/* Charts */}
          <AnalyticsCharts
            portfolio={portfolio}
            yieldData={yieldData}
            monthly={monthly}
            risk={risk}
            isLoading={positionsQuery.isLoading}
            onRiskSegmentClick={handleRiskSegmentClick}
            positions={filteredPositions}
            onExportCsv={handleExportChartCsv}
            onExportPng={handleExportChartPng}
          />
          {chartExportError && (
            <p
              role="alert"
              data-testid="analytics-chart-export-error"
              className="mb-6 text-xs text-red-400"
            >
              {chartExportError}
            </p>
          )}

          {/* Issue #605: cohorts are built from the *filtered* positions, so the
              vintage view respects the same date-range and risk filters as every
              other panel on this page. */}
          <VintageCohortTable
            className="mt-10 rounded-xl border border-zinc-800 p-4"
            positions={filteredPositions}
            onExport={handleExportCohorts}
          />

          {/* Filtered positions — included in PDF/print layout */}
          <section
            id="portfolio-export-table"
            className="mt-10 overflow-hidden rounded-xl border border-zinc-800"
            aria-label="Filtered portfolio positions"
          >
            <div className="border-b border-zinc-800 px-4 py-3">
              <h2 className="text-sm font-semibold text-zinc-100">
                Positions ({filteredPositions.length})
              </h2>
              <p className="mt-0.5 text-xs text-zinc-500">
                Live positions matching the active filters
              </p>
            </div>
            {hasExportData ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-xs">
                  <thead className="bg-zinc-900/80 text-zinc-400">
                    <tr>
                      {PORTFOLIO_EXPORT_HEADERS.map((header) => (
                        <th key={header} className="px-3 py-2 font-medium">
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {exportRows.map((row) => (
                      <tr
                        key={`${row["Invoice ID"]}-${row["Transaction Hash"]}`}
                        className="border-t border-zinc-800/80 text-zinc-200"
                      >
                        {PORTFOLIO_EXPORT_HEADERS.map((header) => (
                          <td key={header} className="px-3 py-2 font-mono tabular-nums">
                            {row[header] === "" ? "—" : String(row[header])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="px-4 py-8 text-center text-sm text-zinc-500">
                No positions match the current filters.
              </p>
            )}
          </section>
        </div>
      </PrintLayout>
    </ErrorBoundary>
  );
}

import { Suspense } from "react";

export default function PortfolioAnalyticsPage() {
  return (
    <Suspense fallback={<AnalyticsSkeleton />}>
      <PortfolioAnalyticsInner />
    </Suspense>
  );
}
