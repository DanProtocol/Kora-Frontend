/**
 * Pure helpers for per-chart analytics CSV/PNG exports (#1196).
 */
import type {
  MonthlyReturnPoint,
  PortfolioValuePoint,
  YieldPoint,
} from "@/lib/portfolioAllocation";

export type AnalyticsChartType = "portfolio" | "yield" | "risk" | "monthly";

export interface AnalyticsChartRiskSlice {
  name: string;
  value: number;
  color?: string;
}

export interface AnalyticsChartExportData {
  portfolio: PortfolioValuePoint[];
  yieldData: YieldPoint[];
  risk: AnalyticsChartRiskSlice[];
  monthly: MonthlyReturnPoint[];
}

export const ANALYTICS_CHART_COLUMNS: Record<AnalyticsChartType, readonly string[]> = {
  portfolio: ["month", "value"],
  yield: ["month", "yield"],
  risk: ["riskTier", "allocation"],
  monthly: ["month", "return"],
};

/** DOM id attached to the visible chart figure when export actions are enabled. */
export function getAnalyticsChartElementId(type: AnalyticsChartType): string {
  return `analytics-chart-${type}`;
}

/** Dated filename for a chart export, e.g. `kora-analytics-portfolio-2026-12-17.csv`. */
export function analyticsChartExportFilename(
  type: AnalyticsChartType,
  extension: "csv" | "png",
  now: Date = new Date()
): string {
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(now.getUTCDate()).padStart(2, "0");
  return `kora-analytics-${type}-${yyyy}-${mm}-${dd}.${extension}`;
}

/** Convert chart series into plain rows keyed by {@link ANALYTICS_CHART_COLUMNS}. */
export function getAnalyticsChartCsvRows(
  type: AnalyticsChartType,
  data: AnalyticsChartExportData
): Array<Record<string, string | number>> {
  switch (type) {
    case "portfolio":
      return data.portfolio.map((point) => ({
        month: point.month,
        value: point.value,
      }));
    case "yield":
      return data.yieldData.map((point) => ({
        month: point.month,
        yield: point.yield,
      }));
    case "risk":
      return data.risk.map((slice) => ({
        riskTier: slice.name,
        allocation: slice.value,
      }));
    case "monthly":
      return data.monthly.map((point) => ({
        month: point.month,
        return: point.return,
      }));
  }
}
