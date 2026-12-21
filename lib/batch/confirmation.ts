import type { BatchActionType } from "./txQueue";

export interface BatchConfirmationInput {
  action: BatchActionType;
  selectedCount: number;
  eligibleCount: number;
}

export interface BatchConfirmationSummary {
  action: BatchActionType;
  selectedCount: number;
  eligibleCount: number;
  skippedCount: number;
  hasEligible: boolean;
  hasSkipped: boolean;
}

function normalizeCount(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/**
 * Normalizes the effect summary shown in the batch confirmation modal.
 * Ineligible selections are reported as skipped so users can review the
 * actual impact before submitting.
 */
export function buildBatchConfirmationSummary({
  action,
  selectedCount,
  eligibleCount,
}: BatchConfirmationInput): BatchConfirmationSummary {
  const selected = normalizeCount(selectedCount);
  const eligible = Math.min(normalizeCount(eligibleCount), selected);
  const skipped = selected - eligible;

  return {
    action,
    selectedCount: selected,
    eligibleCount: eligible,
    skippedCount: skipped,
    hasEligible: eligible > 0,
    hasSkipped: skipped > 0,
  };
}
