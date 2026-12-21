"use client";

import { useState, useEffect } from "react";
import { ShieldCheck, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

interface VerificationModalProps {
  isOpen: boolean;
  isLoading?: boolean;
  error?: string;
  actionType?: string;
  /** The challenge message that will be signed — shown to the user for transparency */
  challengeMessage?: string;
  /**
   * Epoch ms when the auth challenge nonce expires. Shown as a countdown so
   * users know they must sign before it lapses (#1215).
   */
  challengeExpiresAt?: number;
  /** Epoch ms when the current verification session expires, if still active */
  sessionExpiresAt?: number;
  onVerify: () => Promise<void>;
  onCancel: () => void;
}

function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function VerificationModal({
  isOpen,
  isLoading = false,
  error,
  actionType,
  challengeMessage,
  challengeExpiresAt,
  sessionExpiresAt,
  onVerify,
  onCancel,
}: VerificationModalProps) {
  const t = useTranslations("verification");
  const [localError, setLocalError] = useState<string | null>(null);

  // Challenge nonce countdown — shown before the user signs (#1215)
  const [nonceRemainingMs, setNonceRemainingMs] = useState<number | null>(
    challengeExpiresAt ? challengeExpiresAt - Date.now() : null
  );

  useEffect(() => {
    if (!challengeExpiresAt) {
      setNonceRemainingMs(null);
      return;
    }
    setNonceRemainingMs(challengeExpiresAt - Date.now());
    const interval = setInterval(() => {
      setNonceRemainingMs(challengeExpiresAt - Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [challengeExpiresAt]);

  // Session expiry countdown — shown after verification succeeds
  const [remainingMs, setRemainingMs] = useState<number | null>(
    sessionExpiresAt ? sessionExpiresAt - Date.now() : null
  );

  useEffect(() => {
    if (!sessionExpiresAt) {
      setRemainingMs(null);
      return;
    }

    setRemainingMs(sessionExpiresAt - Date.now());
    const interval = setInterval(() => {
      setRemainingMs(sessionExpiresAt - Date.now());
    }, 1000);

    return () => clearInterval(interval);
  }, [sessionExpiresAt]);

  const handleVerify = async () => {
    try {
      setLocalError(null);
      await onVerify();
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : t("verifying")
      );
    }
  };

  const displayError = error || localError;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-kora-muted text-primary">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </div>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {actionType
              ? t("descriptionWithAction", { actionType })
              : t("descriptionDefault")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Nonce expiry countdown (#1215) — urgent when under 60 s */}
          {nonceRemainingMs !== null && nonceRemainingMs > 0 && (
            <div
              role="timer"
              aria-live="polite"
              aria-atomic="true"
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
                nonceRemainingMs < 60_000
                  ? "border-destructive/40 bg-destructive/10 text-destructive"
                  : "border-border bg-muted/50 text-muted-foreground"
              }`}
            >
              <span aria-hidden="true">⏱</span>
              {t("challengeExpiresIn", { time: formatRemaining(nonceRemainingMs) })}
            </div>
          )}
          {nonceRemainingMs !== null && nonceRemainingMs <= 0 && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
            >
              <span aria-hidden="true">⚠</span>
              {t("challengeExpired")}
            </div>
          )}

          {remainingMs !== null && remainingMs > 0 && (
            <p className="text-xs text-muted-foreground">
              {t("sessionExpiresIn", { time: formatRemaining(remainingMs) })}
            </p>
          )}

          {challengeMessage && (
            <div
              className="rounded-lg border border-border bg-muted/50 px-3 py-2"
              aria-label={t("challengeLabel")}
            >
              <p className="text-xs text-muted-foreground mb-1">{t("messageToSign")}</p>
              <p className="font-mono text-xs text-foreground break-all">{challengeMessage}</p>
            </div>
          )}

          {displayError && (
            <p
              role="alert"
              className="rounded-lg bg-destructive/10 border border-destructive/20 px-3 py-2 text-sm text-destructive"
            >
              {displayError}
            </p>
          )}

          <div className="flex gap-3">
            <Button
              variant="outline"
              onClick={onCancel}
              disabled={isLoading}
              className="flex-1"
            >
              {t("cancel")}
            </Button>
            <Button
              onClick={handleVerify}
              disabled={isLoading}
              className="flex-1"
              aria-busy={isLoading}
            >
              {isLoading ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                  {t("verifying")}
                </>
              ) : (
                t("signAndVerify")
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
