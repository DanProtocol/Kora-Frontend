"use client";

import React from "react";
import { AlertTriangle } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { buildBatchConfirmationSummary } from "@/lib/batch/confirmation";
import type { BatchActionType } from "@/lib/batch/txQueue";

export interface BatchConfirmSummaryProps {
  action: BatchActionType;
  selectedCount: number;
  eligibleCount: number;
  className?: string;
}

/**
 * Summarizes the effects of a batch cancel/repay before confirmation,
 * including how many selected invoices are eligible and how many are skipped.
 */
export function BatchConfirmSummary({
  action,
  selectedCount,
  eligibleCount,
  className,
}: BatchConfirmSummaryProps) {
  const t = useTranslations("batchToolbar.confirmSummary");
  const summary = buildBatchConfirmationSummary({
    action,
    selectedCount,
    eligibleCount,
  });

  const actionLabel = action === "cancel" ? t("cancelAction") : t("repayAction");
  const effectText =
    action === "cancel"
      ? t("cancelEffect", { count: summary.eligibleCount })
      : t("repayEffect", { count: summary.eligibleCount });

  return (
    <section
      data-testid="batch-confirm-summary"
      aria-label={t("heading")}
      className={cn(
        "space-y-3 rounded-lg border border-border bg-muted/30 p-3 text-sm",
        className
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold text-foreground">{t("heading")}</p>
        <span
          className={cn(
            "text-xs font-medium",
            action === "cancel" ? "text-destructive" : "text-primary"
          )}
        >
          {actionLabel}
        </span>
      </div>

      <dl className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-md bg-background/60 px-2 py-1.5">
          <dt className="text-[11px] text-muted-foreground">{t("selected")}</dt>
          <dd className="font-semibold text-foreground">{summary.selectedCount}</dd>
        </div>
        <div className="rounded-md bg-background/60 px-2 py-1.5">
          <dt className="text-[11px] text-muted-foreground">{t("eligible")}</dt>
          <dd className="font-semibold text-foreground">{summary.eligibleCount}</dd>
        </div>
        <div className="rounded-md bg-background/60 px-2 py-1.5">
          <dt className="text-[11px] text-muted-foreground">{t("skipped")}</dt>
          <dd className="font-semibold text-foreground">{summary.skippedCount}</dd>
        </div>
      </dl>

      {summary.hasEligible ? (
        <p className="text-muted-foreground">{effectText}</p>
      ) : (
        <p className="flex items-start gap-2 text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t("noneEligible")}</span>
        </p>
      )}
    </section>
  );
}
