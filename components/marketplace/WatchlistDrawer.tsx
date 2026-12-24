"use client";

import Link from "next/link";
import { Bell, BellOff, Star, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useInvoiceStore } from "@/store";
import { useSettingsStore } from "@/store/settingsStore";
import { getWatchlistCapacity } from "@/hooks/useWatchlistAlerts";
import { useFormatters } from "@/hooks/useFormatters";
import { DebtorDisplay } from "@/components/invoice/DebtorDisplay";

interface WatchlistDrawerProps {
  open: boolean;
  onClose: () => void;
}

type WatchlistAlertKey = "fundingProgress" | "status" | "apr";

const PREFERENCE_KEYS: Array<{ key: WatchlistAlertKey; i18nKey: "fundingProgress" | "statusChanges" | "aprChanges" }> = [
  { key: "fundingProgress", i18nKey: "fundingProgress" },
  { key: "status", i18nKey: "statusChanges" },
  { key: "apr", i18nKey: "aprChanges" },
];

export function WatchlistDrawer({ open, onClose }: WatchlistDrawerProps) {
  const t = useTranslations("marketplace.watchlist");
  const { formatCurrency, formatApr } = useFormatters();
  const invoices = useInvoiceStore((state) => state.invoices);
  const watchedIds = useInvoiceStore((state) => state.watchedInvoiceIds);
  const preferences = useSettingsStore((state) => state.notifications);
  const setPreferences = useSettingsStore((state) => state.setNotifications);
  const toggleWatched = useInvoiceStore((state) => state.toggleWatchedInvoice);
  const watched = watchedIds
    .map((id) => invoices.find((invoice) => invoice.id === id))
    .filter((invoice): invoice is NonNullable<typeof invoice> => Boolean(invoice));
  const capacity = getWatchlistCapacity(watchedIds.length);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={t("ariaLabel")}>
      <button className="absolute inset-0 bg-black/50" onClick={onClose} aria-label={t("closeAriaLabel")} />
      <aside className="absolute right-0 top-0 flex h-full w-full max-w-md flex-col border-l border-border bg-card p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-border pb-4">
          <div>
            <p className="flex items-center gap-2 text-lg font-semibold"><Star className="h-5 w-5 fill-primary text-primary" /> {t("title")}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t("watchedCount", { count: watched.length })}</p>
            <p
              className="mt-0.5 text-[11px] text-muted-foreground"
              data-testid="watchlist-capacity"
            >
              {t("capacityLabel", { count: capacity.count, max: capacity.max })}
            </p>
          </div>
          <button className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={onClose} aria-label={t("closeAriaLabel")}><X className="h-5 w-5" /></button>
        </div>
        {capacity.atCapacity ? (
          <div
            role="status"
            data-testid="watchlist-limit-notice"
            className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200"
          >
            <p className="font-semibold">{t("limitReachedTitle")}</p>
            <p className="mt-1 text-amber-200/90">
              {t("limitReached", { max: capacity.max })}
            </p>
            <p className="mt-1 text-amber-200/70">{t("upgradeHint")}</p>
          </div>
        ) : capacity.nearCapacity ? (
          <p
            data-testid="watchlist-upgrade-hint"
            className="mt-3 text-[11px] text-amber-300/90"
          >
            {t("upgradeHint")}
          </p>
        ) : null}
        <div className="flex-1 space-y-3 overflow-y-auto py-4">
          {watched.length === 0 ? <p className="py-10 text-center text-sm text-muted-foreground">{t("emptyState")}</p> : watched.map((invoice) => (
            <div key={invoice.id} className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
              <Link href={`/marketplace/${invoice.id}`} onClick={onClose} className="min-w-0 flex-1">
                <DebtorDisplay invoice={invoice} variant="compact" className="text-sm" />
                <p className="mt-1 text-xs text-muted-foreground">{formatCurrency(invoice.funding.totalRaised, invoice.metadata.currency, true)} {t("raised")} · {formatApr(invoice.terms.apr)}</p>
              </Link>
              <button onClick={() => toggleWatched(invoice.id)} className="rounded-md p-2 text-primary hover:bg-muted" aria-label={t("unstar", { invoiceNumber: invoice.metadata.invoiceNumber })}><Star className="h-4 w-4 fill-current" /></button>
            </div>
          ))}
        </div>
        <div className="border-t border-border pt-4">
          <p className="mb-3 flex items-center gap-2 text-sm font-semibold"><Bell className="h-4 w-4" /> {t("alertPreferences")}</p>
          {PREFERENCE_KEYS.map(({ key, i18nKey }) => (
            <label key={key} className="flex cursor-pointer items-center justify-between py-2 text-sm text-muted-foreground">
              {t(i18nKey)}
              <input type="checkbox" checked={preferences[key]} onChange={(event) => setPreferences({ [key]: event.target.checked })} className="h-4 w-4 accent-primary" />
            </label>
          ))}
          {PREFERENCE_KEYS.every(({ key }) => !preferences[key]) && <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground"><BellOff className="h-3 w-3" /> {t("alertsPaused")}</p>}
        </div>
      </aside>
    </div>
  );
}
