"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

function useSafeFileInputTranslations() {
  try {
    return useTranslations("fileInput");
  } catch {
    return null;
  }
}

export interface PdfValidationProgressProps {
  progress: number;
  onCancel: () => void;
  className?: string;
}

/**
 * Shared progress + cancel UI shown while a PDF attachment's magic bytes are
 * being validated. Renders a polite status region with a progressbar and a
 * keyboard-accessible cancel button.
 */
export function PdfValidationProgress({
  progress,
  onCancel,
  className,
}: PdfValidationProgressProps) {
  const t = useSafeFileInputTranslations();
  const tr = (key: string, fallback: string) => {
    if (!t) return fallback;
    try {
      return t(key);
    } catch {
      return fallback;
    }
  };

  const clamped = Math.max(0, Math.min(100, Math.round(progress)));
  const validating = tr("validating", "Validating PDF…");
  const progressLabel = tr("progressLabel", "PDF validation progress");
  const cancelLabel = tr("cancelLabel", "Cancel PDF validation");

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn("flex flex-col items-center gap-3 py-2", className)}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="flex w-full max-w-sm items-center justify-between gap-3 text-xs">
        <span className="flex items-center gap-1.5 font-medium text-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden="true" />
          {validating}
        </span>
        <span className="font-mono font-semibold text-muted-foreground">{clamped}%</span>
      </div>
      <div
        role="progressbar"
        aria-label={progressLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
        className="h-2 w-full max-w-sm overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-150"
          style={{ width: `${clamped}%` }}
        />
      </div>
      <button
        type="button"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        }}
        aria-label={cancelLabel}
        className="rounded-md border border-border px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {tr("cancel", "Cancel")}
      </button>
    </div>
  );
}

export default PdfValidationProgress;
