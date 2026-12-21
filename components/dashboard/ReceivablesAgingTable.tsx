"use client";

import { useState, useCallback, useId } from "react";
import { ArrowUp, ArrowDown, ArrowUpDown } from "lucide-react";
import { cn, formatCurrency } from "@/lib/utils";
import type { Invoice } from "@/types";

/** Aging bucket boundaries in days. */
const BUCKETS = [
  { label: "Current", min: 0, max: 30 },
  { label: "31–60 days", min: 31, max: 60 },
  { label: "61–90 days", min: 61, max: 90 },
  { label: "91+ days", min: 91, max: Infinity },
] as const;

type BucketLabel = (typeof BUCKETS)[number]["label"];

interface AgingRow {
  debtor: string;
  current: number;
  "31–60 days": number;
  "61–90 days": number;
  "91+ days": number;
  total: number;
}

type SortKey = keyof AgingRow;
type SortDir = "asc" | "desc" | null;

function daysOverdue(repaymentDate: string): number {
  const due = new Date(repaymentDate);
  const now = new Date();
  due.setHours(0, 0, 0, 0);
  now.setHours(0, 0, 0, 0);
  const diff = now.getTime() - due.getTime();
  return diff > 0 ? Math.ceil(diff / 86_400_000) : 0;
}

function buildAgingRows(invoices: Invoice[]): AgingRow[] {
  const map = new Map<string, AgingRow>();

  for (const inv of invoices) {
    if (!["listed", "partially_funded", "fully_funded", "active"].includes(inv.status)) continue;
    const debtor = inv.metadata.debtorName;
    const days = daysOverdue(inv.terms.repaymentDate);
    const amount = inv.metadata.amount;

    if (!map.has(debtor)) {
      map.set(debtor, {
        debtor,
        "current": 0,
        "31–60 days": 0,
        "61–90 days": 0,
        "91+ days": 0,
        total: 0,
      });
    }
    const row = map.get(debtor)!;
    const bucket = BUCKETS.find((b) => days >= b.min && days <= b.max);
    if (bucket) {
      const key = bucket.label === "Current" ? "current" : bucket.label;
      row[key] += amount;
    }
    row.total += amount;
  }

  return Array.from(map.values());
}

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: "debtor", label: "Debtor" },
  { key: "current", label: "Current" },
  { key: "31–60 days", label: "31–60 days" },
  { key: "61–90 days", label: "61–90 days" },
  { key: "91+ days", label: "91+ days" },
  { key: "total", label: "Total" },
];

function nextSort(current: SortDir): SortDir {
  if (current === null) return "asc";
  if (current === "asc") return "desc";
  return null;
}

interface Props {
  invoices: Invoice[];
  caption?: string;
}

export function ReceivablesAgingTable({ invoices, caption = "Receivables aging by debtor" }: Props) {
  const captionId = useId();
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>(null);

  const rows = buildAgingRows(invoices);

  const sorted = [...rows].sort((a, b) => {
    if (!sortKey || !sortDir) return 0;
    const av = a[sortKey];
    const bv = b[sortKey];
    const mult = sortDir === "asc" ? 1 : -1;
    if (typeof av === "string" && typeof bv === "string") {
      return av.localeCompare(bv) * mult;
    }
    return ((av as number) - (bv as number)) * mult;
  });

  const handleSort = useCallback(
    (key: SortKey) => {
      if (sortKey !== key) {
        setSortKey(key);
        setSortDir("asc");
      } else {
        const next = nextSort(sortDir);
        setSortDir(next);
        if (next === null) setSortKey(null);
      }
    },
    [sortKey, sortDir]
  );

  const ariaSortAttr = (key: SortKey): React.AriaAttributes["aria-sort"] => {
    if (sortKey !== key || !sortDir) return "none";
    return sortDir === "asc" ? "ascending" : "descending";
  };

  const SortIcon = ({ col }: { col: SortKey }) => {
    if (sortKey !== col || !sortDir)
      return <ArrowUpDown className="ml-1 inline h-3.5 w-3.5 text-muted-foreground" aria-hidden />;
    return sortDir === "asc" ? (
      <ArrowUp className="ml-1 inline h-3.5 w-3.5 text-primary" aria-hidden />
    ) : (
      <ArrowDown className="ml-1 inline h-3.5 w-3.5 text-primary" aria-hidden />
    );
  };

  if (rows.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">No receivables data.</p>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table
        className="w-full text-sm"
        aria-labelledby={captionId}
        role="grid"
      >
        <caption id={captionId} className="sr-only">
          {caption}
        </caption>
        <thead className="sticky top-0 z-10 bg-card/95 backdrop-blur">
          <tr role="row">
            {COLUMNS.map(({ key, label }) => (
              <th
                key={key}
                scope="col"
                aria-sort={ariaSortAttr(key)}
                className={cn(
                  "px-3 py-2 text-left font-medium text-muted-foreground",
                  key !== "debtor" && "text-right"
                )}
              >
                <button
                  type="button"
                  className={cn(
                    "inline-flex items-center gap-0.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1",
                    "hover:text-foreground transition-colors",
                    key !== "debtor" && "flex-row-reverse"
                  )}
                  onClick={() => handleSort(key)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      handleSort(key);
                    }
                  }}
                  aria-label={`Sort by ${label}${sortKey === key && sortDir ? `, currently ${sortDir}ending` : ""}`}
                >
                  {label}
                  <SortIcon col={key} />
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <tr
              key={row.debtor}
              role="row"
              className="border-t border-border hover:bg-muted/30 transition-colors"
            >
              <td className="px-3 py-2 font-medium text-foreground">{row.debtor}</td>
              <td className="px-3 py-2 text-right text-foreground">{row.current > 0 ? formatCurrency(row.current, "USDC", true) : "—"}</td>
              <td className="px-3 py-2 text-right text-amber-500">{row["31–60 days"] > 0 ? formatCurrency(row["31–60 days"], "USDC", true) : "—"}</td>
              <td className="px-3 py-2 text-right text-orange-500">{row["61–90 days"] > 0 ? formatCurrency(row["61–90 days"], "USDC", true) : "—"}</td>
              <td className="px-3 py-2 text-right text-red-500">{row["91+ days"] > 0 ? formatCurrency(row["91+ days"], "USDC", true) : "—"}</td>
              <td className="px-3 py-2 text-right font-semibold text-foreground">{formatCurrency(row.total, "USDC", true)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
