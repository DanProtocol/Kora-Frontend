import type { FilterState } from "@/store/invoiceStore";
import { sanitizeQueryParam } from "@/lib/security";

export interface MarketplaceUrlState {
  filters: FilterState;
  q: string;
  sortBy: string;
  pageSize: number;
}

export interface BuildMarketplaceQueryInput {
  filters: FilterState;
  q: string;
  sortBy: string;
  pageSize: number;
  defaultPageSize: number;
}

/** Parse a marketplace query string (with or without leading "?") into state. */
export function parseMarketplaceUrlState(
  search: string,
  defaultPageSize: number
): MarketplaceUrlState {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);

  const categories = params.get("categories")?.split(",").filter(Boolean) || [];
  const jurisdictions = params.get("jurisdictions")?.split(",").filter(Boolean) || [];
  const riskTiers = params.get("riskTiers")?.split(",").filter(Boolean) || [];

  const minAprRaw = Number(params.get("minApr") ?? 0);
  const maxAprRaw = Number(params.get("maxApr") ?? 50);
  const minApr = Number.isFinite(minAprRaw) ? minAprRaw : 0;
  const maxApr = Number.isFinite(maxAprRaw) ? maxAprRaw : 50;

  const activeOnly = params.get("activeOnly") === "true";
  const showExpired =
    params.get("showExpired") === "true" || params.get("showExpired") === "1";
  const sortBy = params.get("sortBy") || "apr_desc";
  const q = sanitizeQueryParam(params.get("q"));

  const pageSizeRaw = Number(params.get("pageSize") || defaultPageSize);
  const pageSize =
    Number.isFinite(pageSizeRaw) && pageSizeRaw > 0 ? pageSizeRaw : defaultPageSize;

  return {
    filters: {
      categories,
      jurisdictions,
      riskTiers,
      aprRange: [minApr, maxApr],
      activeOnly,
      showExpired,
    },
    q,
    sortBy,
    pageSize,
  };
}

/** Serialize marketplace state into a canonical query string (no leading "?"). */
export function buildMarketplaceQuery({
  filters,
  q,
  sortBy,
  pageSize,
  defaultPageSize,
}: BuildMarketplaceQueryInput): string {
  const params = new URLSearchParams();

  if (filters.categories && filters.categories.length > 0) {
    params.set("categories", filters.categories.join(","));
  }
  if (filters.jurisdictions && filters.jurisdictions.length > 0) {
    params.set("jurisdictions", filters.jurisdictions.join(","));
  }
  if (filters.riskTiers && filters.riskTiers.length > 0) {
    params.set("riskTiers", filters.riskTiers.join(","));
  }
  if (filters.aprRange) {
    const [min, max] = filters.aprRange;
    if (min > 0) params.set("minApr", min.toString());
    if (max < 50) params.set("maxApr", max.toString());
  }
  if (filters.activeOnly) {
    params.set("activeOnly", "true");
  }
  if (filters.showExpired) {
    params.set("showExpired", "true");
  }
  if (q) {
    params.set("q", q);
  }
  if (sortBy && sortBy !== "apr_desc") {
    params.set("sortBy", sortBy);
  }
  if (pageSize !== defaultPageSize) {
    params.set("pageSize", String(pageSize));
  }

  return params.toString();
}
