"use client";

import { useEffect, useState, useCallback } from "react";
import { WifiOff, RefreshCw, Clock, CheckCircle2, XCircle, Trash2 } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Container } from "@/components/layout/Container";
import { cn } from "@/lib/utils";

// ─── Types ────────────────────────────────────────────────────────────────────

type QueuedStatus = "pending" | "retrying" | "failed";

interface QueuedTx {
  id: string;
  type: string;
  description: string;
  amount?: string;
  queuedAt: string;
  status: QueuedStatus;
  attempts: number;
}

const QUEUE_STORAGE_KEY = "kora-offline-queue";

function loadQueue(): QueuedTx[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(QUEUE_STORAGE_KEY) ?? "[]");
  } catch {
    return [];
  }
}

function saveQueue(queue: QueuedTx[]) {
  localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue));
}

// ─── Status Badge ─────────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: QueuedStatus }) {
  const configs = {
    pending: { icon: Clock, label: "Queued", cls: "bg-yellow-400/10 text-yellow-400" },
    retrying: { icon: RefreshCw, label: "Retrying…", cls: "bg-blue-400/10 text-blue-400" },
    failed: { icon: XCircle, label: "Failed", cls: "bg-red-400/10 text-red-400" },
  };
  const { icon: Icon, label, cls } = configs[status];
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", cls)}>
      <Icon className={cn("h-3 w-3", status === "retrying" && "animate-spin")} aria-hidden />
      {label}
    </span>
  );
}

// ─── Queue Row ────────────────────────────────────────────────────────────────

function QueueRow({
  tx,
  onRetry,
  onRemove,
}: {
  tx: QueuedTx;
  onRetry: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0, marginBottom: 0 }}
      className="flex items-start gap-4 rounded-xl border border-border bg-card/60 p-4"
    >
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted">
        <Clock className="h-4 w-4 text-muted-foreground" aria-hidden />
      </div>

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-foreground capitalize">{tx.type}</span>
          <StatusBadge status={tx.status} />
        </div>
        <p className="text-xs text-muted-foreground">{tx.description}</p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5 text-xs text-muted-foreground">
          {tx.amount && <span className="font-medium text-foreground">{tx.amount}</span>}
          <span>Queued {new Date(tx.queuedAt).toLocaleTimeString()}</span>
          <span>{tx.attempts} attempt{tx.attempts !== 1 ? "s" : ""}</span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <Button
          size="sm"
          variant="outline"
          onClick={() => onRetry(tx.id)}
          disabled={tx.status === "retrying"}
          className="gap-1.5 text-xs"
          aria-label={`Retry ${tx.type} transaction`}
        >
          <RefreshCw className={cn("h-3 w-3", tx.status === "retrying" && "animate-spin")} />
          Retry
        </Button>
        <button
          type="button"
          onClick={() => onRemove(tx.id)}
          className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
          aria-label="Remove from queue"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>
    </motion.div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function OfflinePage() {
  const [isOnline, setIsOnline] = useState(false);
  const [queue, setQueue] = useState<QueuedTx[]>([]);

  useEffect(() => {
    setIsOnline(navigator.onLine);
    setQueue(loadQueue());

    const online = () => setIsOnline(true);
    const offline = () => setIsOnline(false);
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
    };
  }, []);

  const retryTx = useCallback((id: string) => {
    setQueue((prev) => {
      const updated = prev.map((tx) =>
        tx.id === id ? { ...tx, status: "retrying" as QueuedStatus, attempts: tx.attempts + 1 } : tx
      );
      saveQueue(updated);

      // Simulate retry attempt; in production wire this to your actual submit fn
      setTimeout(() => {
        setQueue((q) => {
          const next = q.map((tx) =>
            tx.id === id ? { ...tx, status: (navigator.onLine ? "pending" : "failed") as QueuedStatus } : tx
          );
          saveQueue(next);
          return next;
        });
      }, 2000);

      return updated;
    });
  }, []);

  const retryAll = useCallback(() => {
    setQueue((prev) => {
      const updated = prev.map((tx) => ({ ...tx, status: "retrying" as QueuedStatus, attempts: tx.attempts + 1 }));
      saveQueue(updated);

      setTimeout(() => {
        setQueue((q) => {
          const next = q.map((tx) => ({ ...tx, status: (navigator.onLine ? "pending" : "failed") as QueuedStatus }));
          saveQueue(next);
          return next;
        });
      }, 2000);

      return updated;
    });
  }, []);

  const removeTx = useCallback((id: string) => {
    setQueue((prev) => {
      const next = prev.filter((tx) => tx.id !== id);
      saveQueue(next);
      return next;
    });
  }, []);

  const clearAll = useCallback(() => {
    setQueue([]);
    saveQueue([]);
  }, []);

  return (
    <Container className="py-16">
      <div className="mx-auto max-w-2xl">
        {/* ── Status Banner ─────────────────────────────────────────── */}
        <div className="mb-10 flex flex-col items-center gap-4 text-center">
          <div className={cn(
            "flex h-16 w-16 items-center justify-center rounded-full",
            isOnline ? "bg-emerald-400/10" : "bg-red-400/10"
          )}>
            {isOnline
              ? <CheckCircle2 className="h-8 w-8 text-emerald-400" />
              : <WifiOff className="h-8 w-8 text-red-400" />}
          </div>
          <div>
            <h1 className="text-2xl font-bold text-foreground">
              {isOnline ? "Back Online" : "You're Offline"}
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {isOnline
                ? "Connection restored. You can now retry your queued transactions."
                : "No internet connection. Your transactions are saved and will retry when you reconnect."}
            </p>
          </div>
          {isOnline && queue.length > 0 && (
            <Button onClick={retryAll} className="gap-2">
              <RefreshCw className="h-4 w-4" />
              Retry All ({queue.length})
            </Button>
          )}
        </div>

        {/* ── Queued Transactions ───────────────────────────────────── */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-base">
              Queued Transactions
              {queue.length > 0 && (
                <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                  {queue.length}
                </span>
              )}
            </CardTitle>
            {queue.length > 0 && (
              <button
                type="button"
                onClick={clearAll}
                className="text-xs text-muted-foreground underline-offset-2 hover:text-destructive hover:underline"
              >
                Clear all
              </button>
            )}
          </CardHeader>
          <CardContent className="space-y-3 p-4">
            {queue.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-12 text-center">
                <CheckCircle2 className="h-8 w-8 text-muted-foreground" aria-hidden />
                <p className="mt-3 text-sm font-medium text-foreground">No queued transactions</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Transactions you submit while offline will appear here.
                </p>
              </div>
            ) : (
              <AnimatePresence mode="popLayout">
                {queue.map((tx) => (
                  <QueueRow key={tx.id} tx={tx} onRetry={retryTx} onRemove={removeTx} />
                ))}
              </AnimatePresence>
            )}
          </CardContent>
        </Card>
      </div>
    </Container>
import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { ReloadButton } from "./ReloadButton";
import { StaleDataBadge } from "@/components/layout/StaleDataBadge";
import { PendingTxQueuePanel } from "@/components/pwa/PendingTxQueuePanel";
import { getLatestMarketplaceDataUpdatedAt } from "@/lib/queryPersistence";

export default function OfflinePage() {
  const t = useTranslations("offline");
  const queryClient = useQueryClient();
  const cachedAt = getLatestMarketplaceDataUpdatedAt(queryClient);
  const [queueCount, setQueueCount] = useState(0);

  return (
    <div className="flex min-h-[80vh] flex-col items-center justify-center px-4 text-center">
      {/* Icon */}
      <div className="mb-8 flex h-24 w-24 items-center justify-center rounded-full border border-zinc-800 bg-zinc-900/60">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="48"
          height="48"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-zinc-500"
          aria-hidden="true"
        >
          <line x1="1" y1="1" x2="23" y2="23" />
          <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55" />
          <path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39" />
          <path d="M10.71 5.05A16 16 0 0 1 22.56 9" />
          <path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88" />
          <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
          <circle cx="12" cy="20" r="1" fill="currentColor" />
        </svg>
      </div>

      <h1 className="text-3xl font-bold tracking-tight text-zinc-100 sm:text-4xl">
        {t("title")}
      </h1>

      <p className="mt-4 max-w-md text-base text-zinc-400">{t("subtitle")}</p>

      <div className="mt-8 w-full max-w-sm rounded-xl border border-zinc-800 bg-zinc-900/40 p-5 text-left">
        <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-zinc-500">
          {t("availableOffline")}
        </p>
        <ul className="space-y-2 text-sm text-zinc-400">
          <li className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
            {t("cachedListings")}
          </li>
          <li className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
            {t("cachedAssets")}
          </li>
        </ul>
        <p className="mb-3 mt-4 text-xs font-semibold uppercase tracking-widest text-zinc-500">
          {t("requiresConnection")}
        </p>
        <ul className="space-y-2 text-sm text-zinc-400">
          <li className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-red-500" aria-hidden="true" />
            {t("walletSigning")}
          </li>
          <li className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-red-500" aria-hidden="true" />
            {t("invoiceCreation")}
          </li>
          <li className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-red-500" aria-hidden="true" />
            {t("liveData")}
          </li>
        </ul>
      </div>

      {/* Pending signed-XDR queue — visible online and offline */}
      <div className="mt-8 w-full max-w-sm text-left">
        <p className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-zinc-500">
          {t("pendingQueueTitle")}
          {queueCount > 0 && (
            <span className="inline-flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-amber-500/20 px-1 text-[10px] font-bold text-amber-400 ring-1 ring-inset ring-amber-500/30">
              {queueCount}
            </span>
          )}
        </p>
        <p className="mb-4 text-xs text-zinc-500">{t("pendingQueueDesc")}</p>
        <PendingTxQueuePanel onCountChange={setQueueCount} />
      </div>

      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <ReloadButton />
        <Link
          href="/marketplace"
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900/60 px-5 py-2.5 text-sm font-semibold text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-zinc-500/50"
        >
          {t("browseCached")}
        </Link>
      </div>

      {/* Show last-synced timestamp if marketplace data is in the cache */}
      {cachedAt ? (
        <div className="mt-4">
          <StaleDataBadge updatedAt={cachedAt} />
        </div>
      ) : null}
    </div>
  );
}
