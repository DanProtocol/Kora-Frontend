"use client";

import React, { useEffect, useId, useRef } from "react";
import { X, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

interface BottomSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  children: React.ReactNode;
  /** Accessible label for the swipe-to-dismiss handle. Defaults to "Drag to close" */
  dragHandleLabel?: string;
}

/**
 * BottomSheet component - a slide-up panel from the bottom of the screen.
 * Mobile-optimized for responsive layouts, appears on screens below lg breakpoint.
 *
 * Dismissal methods:
 *  - Tap the backdrop overlay
 *  - Press Escape
 *  - Click the close (×) button in the header
 *  - Swipe the drag handle (or the header area) downward ≥ 80px (Issue #471)
 *
 * Keyboard support (#440): Escape closes the sheet, focus moves into the
 * panel on open and returns to the triggering element on close, and Tab is
 * trapped within the panel while it's open — mirrors the focus-trap pattern
 * already used by ShortcutReferenceModal.
 */
export function BottomSheet({
  open,
  onOpenChange,
  title,
  children,
  dragHandleLabel = "Drag to close",
}: BottomSheetProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  // ── Scroll lock ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (open) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "auto";
    }
    return () => {
      document.body.style.overflow = "auto";
    };
  }, [open]);

  // ── Keyboard: Escape + Tab trap ─────────────────────────────────────────────
  useEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    panel?.focus();

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onOpenChange(false);
        return;
      }
      if (e.key !== "Tab" || !panel) return;

      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => !el.hasAttribute("disabled"));

      if (focusable.length === 0) {
        e.preventDefault();
        panel.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previouslyFocused?.focus();
    };
  }, [open, onOpenChange]);

  // ── Touch: swipe-down to dismiss (Issue #471) ────────────────────────────────
  // Attached to the drag-handle area at the top of the panel. A downward
  // swipe of ≥ 80px closes the sheet. We do NOT call preventDefault() so
  // native scroll within the content area is unaffected.
  const touchStartY = useRef<number | null>(null);

  function handleTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    touchStartY.current = e.touches[0].clientY;
  }

  function handleTouchEnd(e: React.TouchEvent<HTMLDivElement>) {
    if (touchStartY.current === null) return;
    const delta = e.changedTouches[0].clientY - touchStartY.current;
    touchStartY.current = null;
    // 80px threshold — deliberate swipe, not an accidental nudge
    if (delta >= 80) {
      onOpenChange(false);
    }
  }

  if (!open) return null;

  return (
    <>
      {/* Backdrop - dismissible by tap */}
      <div
        className="fixed inset-0 z-40 bg-black/70 backdrop-blur-xs"
        onClick={() => onOpenChange(false)}
        aria-hidden="true"
      />

      {/* Bottom Sheet Panel */}
      <div className="fixed inset-0 z-50 flex items-end justify-center lg:hidden">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={title ? titleId : undefined}
          aria-describedby="bottom-sheet-close-hint"
          tabIndex={-1}
          className={cn(
            "relative z-50 w-full rounded-t-[32px] border border-zinc-900 bg-zinc-950 p-6 shadow-2xl shadow-black/40",
            "max-h-[90vh] overflow-hidden focus:outline-none",
            "animate-in slide-in-from-bottom-5 duration-300"
          )}
        >
          {/* Drag handle — touch target for swipe-to-dismiss.
              Also a focusable button so keyboard/AT users have a close
              alternative that does not rely solely on the gesture (#1213). */}
          <button
            type="button"
            data-testid="bottom-sheet-drag-handle"
            aria-label={dragHandleLabel}
            onClick={() => onOpenChange(false)}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            className="mx-auto mb-4 flex flex-col items-center gap-0.5 cursor-grab active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950 rounded-sm"
          >
            <span className="h-1 w-10 rounded-full bg-zinc-700" aria-hidden="true" />
            <ChevronDown className="h-3 w-3 text-zinc-600" aria-hidden="true" />
          </button>

          {/* Visually hidden description for screen readers — describes close affordances (#1213) */}
          <span id="bottom-sheet-close-hint" className="sr-only">
            Press Escape or activate the drag handle button to close this panel.
          </span>

          {/* Header with title and close button */}
          {title && (
            <div
              className="flex items-center justify-between border-b border-zinc-900 pb-4 mb-6"
            >
              <h2 id={titleId} className="text-md font-bold text-zinc-150">{title}</h2>
              <button
                onClick={() => onOpenChange(false)}
                aria-label={`Close ${title}`}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200 transition-colors"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Scrollable content area */}
          <div className={cn(
            "flex flex-col overflow-hidden",
            title ? "h-[calc(90vh-5rem)]" : "h-[calc(90vh-1.5rem)]"
          )}>
            <div className="overflow-y-auto pr-2 space-y-6">
              {children}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
