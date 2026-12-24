"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import {
  useNetworkStatus,
  type NetworkStatus,
  type OverallNetworkStatus,
} from "@/hooks/useNetworkStatus";
import { useHorizonHealthToast } from "@/hooks/useHorizonHealthToast";
import { StaleDataBadge } from "@/components/layout/StaleDataBadge";
import { TooltipRoot, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { getLatestMarketplaceDataUpdatedAt } from "@/lib/queryPersistence";
import { listQueuedXdrDrafts } from "@/lib/xdrDraftQueue";
import { cn } from "@/lib/utils";
import { formatDistanceToNow } from "date-fns";
import Link from "next/link";

/** Counts above this render as "99+" so the badge keeps its size. */
export const QUEUE_BADGE_MAX = 99;

function formatQueueCount(count: number): string {
  return count > QUEUE_BADGE_MAX ? `${QUEUE_BADGE_MAX}+` : String(count);
}

const STATUS_COLOR: Record<NetworkStatus, string> = {
  operational: "bg-green-500",
  degraded: "bg-amber-500",
  down: "bg-red-500",
};

export function NetworkStatusIndicator() {
  const t = useTranslations("network");
  const queryClient = useQueryClient();
  const { health, isOnline, refresh, status } = useNetworkStatus();
  useHorizonHealthToast(health.horizon.status, isOnline, refresh);
  const [latestMarketplaceUpdatedAt, setLatestMarketplaceUpdatedAt] = useState<number | null>(() =>
    getLatestMarketplaceDataUpdatedAt(queryClient),
  );
  const [queueCount, setQueueCount] = useState(0);

  useEffect(() => {
    let active = true;
    const sync = () => {
      if (active) {
        setLatestMarketplaceUpdatedAt(getLatestMarketplaceDataUpdatedAt(queryClient));
      }
    };
    sync();

    const unsubscribe = queryClient.getQueryCache().subscribe(() => {
      // Query cache notifications can fire while another component is
      // rendering; defer so we never update state during a render phase.
      queueMicrotask(sync);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [queryClient]);

  // Poll the IndexedDB queue count on mount and whenever online status changes
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const drafts = await listQueuedXdrDrafts();
        if (!cancelled) setQueueCount(drafts.length);
      } catch {
        // IndexedDB may be unavailable (e.g. SSR, private browsing)
      }
    };
    void load();
    // Re-check on reconnect so the badge clears after auto-flush
    const handler = () => void load();
    window.addEventListener("online", handler);
    return () => {
      cancelled = true;
      window.removeEventListener("online", handler);
    };
  }, [isOnline]);

  // The hook reports "offline" separately from "down": offline means the
  // browser has no connection; down means the API itself is unavailable.
  const currentStatus: OverallNetworkStatus =
    status ?? (isOnline ? health.overall : "offline");
  const isOffline = currentStatus === "offline";
  const color =
    currentStatus === "offline" ? "bg-amber-500" : STATUS_COLOR[currentStatus];
  const networkLabel = health.network === "testnet" ? t("testnet") : t("mainnet");

  const statusLabel: Record<OverallNetworkStatus, string> = {
    operational: t("operational"),
    degraded: t("degraded"),
    down: t("down"),
    offline: t("offline"),
  };

  const statusDesc: Record<OverallNetworkStatus, string> = {
    operational: t("operationalDesc"),
    degraded: t("degradedDesc"),
    down: t("downDesc"),
    offline: t("offlineDesc"),
  };

  // Show "RPC Degraded" inline label when Soroban RPC is not operational
  const rpcDegraded = health.soroban.status !== "operational";
  const badgeLabel = isOffline
    ? t("offline")
    : rpcDegraded
      ? health.soroban.status === "down"
        ? t("rpcDown")
        : t("rpcDegraded")
      : networkLabel;

  return (
    <div
      className="flex items-center gap-2"
      data-testid="network-status-indicator"
    >
      <TooltipProvider>
        <TooltipRoot>
          <TooltipTrigger asChild>
            <div
              className="relative flex items-center gap-2 rounded-md px-2 py-1 text-xs transition-colors hover:bg-muted/50"
              role="status"
              aria-live="polite"
              aria-label={t("statusAriaLabel", {
                status: statusLabel[currentStatus],
                network: networkLabel,
              })}
            >
              <div className={cn("h-2 w-2 rounded-full", color)} aria-hidden="true" />
              <span
                className={cn(
                  "font-medium",
                  isOffline || rpcDegraded ? "text-amber-500" : "text-muted-foreground",
                )}
              >
                {badgeLabel}
              </span>
              {/* Pending queue count badge */}
              {queueCount > 0 && (
                <span
                  className="flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-black"
                  aria-label={
                    queueCount === 1
                      ? "1 pending transaction"
                      : `${queueCount} pending transactions`
                  }
                  data-testid="queue-badge"
                >
                  {formatQueueCount(queueCount)}
                </span>
              )}
            </div>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-xs">
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <div className={cn("h-2 w-2 rounded-full", color)} />
                <span className="font-semibold">
                  {statusLabel[currentStatus]}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                {statusDesc[currentStatus]}
              </p>

              <div className="space-y-1 border-t pt-2">
                <ServiceStatus
                  name={t("sorobanRpc")}
                  service={health.soroban}
                  errorLabel={t("error")}
                />
                <ServiceStatus
                  name={t("horizonApi")}
                  service={health.horizon}
                  errorLabel={t("error")}
                />
              </div>

              <div className="border-t pt-2 text-xs text-muted-foreground">
                {t("lastChecked", {
                  time: formatDistanceToNow(health.soroban.lastChecked, { addSuffix: true }),
                })}
              </div>

              {/* Pending queue link inside tooltip */}
              {queueCount > 0 && (
                <div className="border-t pt-2">
                  <Link
                    href="/offline"
                    className="flex items-center gap-1.5 text-xs text-amber-400 hover:text-amber-300 focus:outline-none focus:ring-1 focus:ring-amber-400"
                    data-testid="queue-tooltip-link"
                  >
                    <span className="flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-black">
                      {formatQueueCount(queueCount)}
                    </span>
                    {queueCount === 1
                      ? "1 signed transaction pending"
                      : `${queueCount} signed transactions pending`}
                  </Link>
                </div>
              )}

              {!isOnline && latestMarketplaceUpdatedAt ? (
                <div className="border-t pt-2">
                  <StaleDataBadge updatedAt={latestMarketplaceUpdatedAt} />
                </div>
              ) : null}
            </div>
          </TooltipContent>
        </TooltipRoot>
      </TooltipProvider>
      <StaleDataBadge updatedAt={latestMarketplaceUpdatedAt} compact />
    </div>
  );
}

function ServiceStatus({
  name,
  service,
  errorLabel,
}: {
  name: string;
  service: { status: NetworkStatus; responseTime: number; error?: string };
  errorLabel: string;
}) {
  const color = STATUS_COLOR[service.status];

  return (
    <div className="flex items-center justify-between text-xs">
      <div className="flex items-center gap-1.5">
        <div className={cn("h-1.5 w-1.5 rounded-full", color)} />
        <span>{name}</span>
      </div>
      <div className="text-muted-foreground">
        {service.status === "down" && service.error ? (
          <span className="text-red-400">{errorLabel}</span>
        ) : (
          <span>{service.responseTime}ms</span>
        )}
      </div>
    </div>
  );
}
