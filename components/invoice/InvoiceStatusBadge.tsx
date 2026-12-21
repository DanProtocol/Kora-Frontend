"use client";

import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Clock,
  Activity,
  CheckCircle2,
  Banknote,
  AlertOctagon,
  XCircle,
  AlertTriangle,
  Loader2,
} from "lucide-react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { InvoiceStatus } from "@/types";

interface InvoiceStatusBadgeProps {
  status: InvoiceStatus;
  className?: string;
}

interface StatusConfig {
  key: string;
  colorClass: string;
  bgClass: string;
  dotClass: string;
  icon: React.ElementType;
}

const STATUS_MAP: Record<InvoiceStatus | "expired", StatusConfig> = {
  draft: {
    key: "draft",
    colorClass: "text-zinc-600 dark:text-zinc-400",
    bgClass: "bg-zinc-500/10 border-zinc-500/20 dark:bg-zinc-400/10 dark:border-zinc-400/20",
    dotClass: "bg-zinc-600 dark:bg-zinc-400",
    icon: Clock,
  },
  pending_mint: {
    key: "pendingMint",
    colorClass: "text-zinc-600 dark:text-zinc-400",
    bgClass: "bg-zinc-500/10 border-zinc-500/20 dark:bg-zinc-400/10 dark:border-zinc-400/20",
    dotClass: "bg-zinc-600 dark:bg-zinc-400",
    icon: Loader2,
  },
  listed: {
    key: "listed",
    colorClass: "text-teal-700 dark:text-teal-300",
    bgClass: "bg-teal-500/10 border-teal-600/30 dark:bg-teal-400/10 dark:border-teal-400/30",
    dotClass: "bg-teal-600 dark:bg-teal-300",
    icon: Activity,
  },
  partially_funded: {
    key: "partiallyFunded",
    colorClass: "text-teal-700 dark:text-teal-300",
    bgClass: "bg-teal-500/10 border-teal-600/30 dark:bg-teal-400/10 dark:border-teal-400/30",
    dotClass: "bg-teal-600 dark:bg-teal-300",
    icon: Activity,
  },
  active: {
    key: "active",
    colorClass: "text-teal-700 dark:text-teal-300",
    bgClass: "bg-teal-500/10 border-teal-600/30 dark:bg-teal-400/10 dark:border-teal-400/30",
    dotClass: "bg-teal-600 dark:bg-teal-300",
    icon: Activity,
  },
  fully_funded: {
    key: "fullyFunded",
    colorClass: "text-blue-700 dark:text-blue-300",
    bgClass: "bg-blue-500/10 border-blue-600/30 dark:bg-blue-400/10 dark:border-blue-400/30",
    dotClass: "bg-blue-600 dark:bg-blue-300",
    icon: Banknote,
  },
  repaid: {
    key: "repaid",
    colorClass: "text-green-700 dark:text-green-300",
    bgClass: "bg-green-500/10 border-green-600/30 dark:bg-green-400/10 dark:border-green-400/30",
    dotClass: "bg-green-600 dark:bg-green-300",
    icon: CheckCircle2,
  },
  defaulted: {
    key: "defaulted",
    colorClass: "text-red-700 dark:text-red-300",
    bgClass: "bg-red-500/10 border-red-600/30 dark:bg-red-400/10 dark:border-red-400/30",
    dotClass: "bg-red-600 dark:bg-red-300",
    icon: AlertOctagon,
  },
  cancelled: {
    key: "cancelled",
    colorClass: "text-zinc-600 dark:text-zinc-400",
    bgClass: "bg-zinc-500/10 border-zinc-500/20 dark:bg-zinc-400/10 dark:border-zinc-400/20",
    dotClass: "bg-zinc-600 dark:bg-zinc-400",
    icon: XCircle,
  },
  expired: {
    key: "expired",
    colorClass: "text-amber-800 dark:text-amber-300",
    bgClass: "bg-amber-500/10 border-amber-600/30 dark:bg-amber-400/10 dark:border-amber-400/30",
    dotClass: "bg-amber-700 dark:bg-amber-300",
    icon: AlertTriangle,
  },
};

export function InvoiceStatusBadge({ status, className }: InvoiceStatusBadgeProps) {
  const t = useTranslations("invoiceStatus");
  const config = STATUS_MAP[status] || STATUS_MAP.pending_mint;
  const Icon = config.icon;
  const label = t(`${config.key}.label`);
  const description = t(`${config.key}.description`);
  const action = t(`${config.key}.action`);

  return (
    <TooltipPrimitive.Provider delayDuration={200}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>
          <motion.div
            layout
            data-testid="invoice-status-badge"
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold uppercase tracking-wider transition-colors",
              config.bgClass,
              config.colorClass,
              className
            )}
          >
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={status}
                initial={{ opacity: 0, scale: 0.5 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.5 }}
                transition={{ duration: 0.2 }}
                className="flex items-center gap-1.5"
              >
                <span className="relative flex h-2 w-2" aria-hidden="true">
                  <span
                    className={cn(
                      "absolute inline-flex h-full w-full animate-ping rounded-full opacity-75",
                      config.dotClass
                    )}
                  />
                  <span
                    className={cn(
                      "relative inline-flex h-2 w-2 rounded-full",
                      config.dotClass
                    )}
                  />
                </span>
                <Icon className="h-3 w-3" aria-hidden="true" />
                {label}
              </motion.span>
            </AnimatePresence>
          </motion.div>
        </TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            sideOffset={5}
            className="z-50 max-w-[200px] overflow-hidden rounded-md border border-border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-md animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2"
          >
            <div className="space-y-1">
              <p className="font-semibold text-popover-foreground">{label}</p>
              <p className="text-xs text-muted-foreground">{description}</p>
              <p className="mt-1 text-xs font-medium text-primary">
                {t("nextLabel", { action })}
              </p>
            </div>
            <TooltipPrimitive.Arrow className="fill-border" />
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
