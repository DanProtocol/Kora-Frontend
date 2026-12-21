"use client";

import { useEffect, useState, useCallback } from "react";
import { Clock, AlertTriangle, RefreshCw } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

// ─── Types ────────────────────────────────────────────────────────────────────

interface NonceCountdownProps {
  /**
   * Unix timestamp (seconds) when the challenge nonce expires.
   * Obtained from the auth challenge response.
   */
  expiresAt: number;
  /**
   * Called when the countdown reaches zero so the parent can disable
   * the verify button and prompt the user to request a new challenge.
   */
  onExpired?: () => void;
  /**
   * Called when the user requests a fresh nonce (re-challenge).
   */
  onRefresh?: () => void;
  /**
   * Show warning colour below this many seconds remaining. Default: 30.
   */
  warnBelowSeconds?: number;
  className?: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function secsLeft(expiresAt: number): number {
  return Math.max(0, expiresAt - Math.floor(Date.now() / 1000));
}

function formatCountdown(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

// ─── Component ────────────────────────────────────────────────────────────────

/**
 * Displays a live countdown for an auth-challenge nonce expiry.
 * Turns amber below `warnBelowSeconds`, red when expired.
 *
 * @example
 * <NonceCountdown
 *   expiresAt={challengeResponse.expiresAt}
 *   onExpired={() => setVerifyDisabled(true)}
 *   onRefresh={requestNewChallenge}
 * />
 */
export function NonceCountdown({
  expiresAt,
  onExpired,
  onRefresh,
  warnBelowSeconds = 30,
  className,
}: NonceCountdownProps) {
  const [remaining, setRemaining] = useState(() => secsLeft(expiresAt));
  const expired = remaining === 0;

  const tick = useCallback(() => {
    const s = secsLeft(expiresAt);
    setRemaining(s);
    if (s === 0) onExpired?.();
  }, [expiresAt, onExpired]);

  useEffect(() => {
    // Recalculate immediately when expiresAt changes (new challenge issued).
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [tick]);

  const isWarning = remaining > 0 && remaining <= warnBelowSeconds;

  const colorCls = expired
    ? "text-red-400 bg-red-400/10 border-red-400/20"
    : isWarning
    ? "text-yellow-400 bg-yellow-400/10 border-yellow-400/20"
    : "text-emerald-400 bg-emerald-400/10 border-emerald-400/20";

  return (
    <div className={cn("flex flex-col items-start gap-2", className)}>
      <div
        className={cn(
          "inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors duration-500",
          colorCls
        )}
        role="timer"
        aria-live="polite"
        aria-label={expired ? "Challenge expired" : `Challenge expires in ${formatCountdown(remaining)}`}
      >
        <AnimatePresence mode="wait" initial={false}>
          {expired ? (
            <motion.span
              key="expired-icon"
              initial={{ scale: 0.7, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              <AlertTriangle className="h-4 w-4" aria-hidden />
            </motion.span>
          ) : (
            <motion.span
              key="clock-icon"
              initial={{ scale: 0.7, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              <Clock className={cn("h-4 w-4", isWarning && "animate-pulse")} aria-hidden />
            </motion.span>
          )}
        </AnimatePresence>

        <span>
          {expired ? "Challenge expired" : `Expires in ${formatCountdown(remaining)}`}
        </span>
      </div>

      {/* Warning / expired hint */}
      <AnimatePresence>
        {(isWarning || expired) && (
          <motion.p
            key="hint"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className="text-xs text-muted-foreground"
          >
            {expired
              ? "This challenge has expired. Request a new one to continue."
              : "Challenge expiring soon. Complete verification before it expires."}
          </motion.p>
        )}
      </AnimatePresence>

      {/* Refresh button — shown only when expired and a handler is provided */}
      {expired && onRefresh && (
        <motion.div
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <Button
            size="sm"
            variant="outline"
            onClick={onRefresh}
            className="mt-1 gap-2"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Request new challenge
          </Button>
        </motion.div>
      )}
    </div>
  );
}
