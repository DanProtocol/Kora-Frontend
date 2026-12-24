/**
 * WatchlistDrawer — Issue #1401.
 *
 * Covers the empty state, watched invoice rows, removal, navigation back to an
 * invoice, close affordances, capacity messaging, alert preference toggles and
 * localized copy across every supported catalog.
 */

import type { ReactNode, MouseEvent, AnchorHTMLAttributes } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";

import { LocaleProvider } from "@/i18n/LocaleProvider";
import type { Locale } from "@/i18n/config";
import en from "@/messages/en.json";
import es from "@/messages/es.json";
import ar from "@/messages/ar.json";
import ptBR from "@/messages/pt-BR.json";
import { WatchlistDrawer } from "../WatchlistDrawer";
import { MAX_WATCHLIST_ITEMS, useInvoiceStore } from "@/store/invoiceStore";
import {
  DEFAULT_NOTIFICATION_PREFS,
  useSettingsStore,
  type NotificationPrefs,
} from "@/store/settingsStore";
import type { Invoice } from "@/types";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    onClick,
    ...props
  }: {
    href: string;
    children: ReactNode;
    onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "onClick">) => (
    <a
      href={href}
      onClick={(event) => {
        event.preventDefault();
        onClick?.(event);
      }}
      {...props}
    >
      {children}
    </a>
  ),
}));

// `@/store` re-exports walletStore, which validates `env` at import time.
vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_STELLAR_NETWORK: "testnet",
    NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE: "Test SDF Network ; September 2015",
  },
}));

interface InvoiceFixture {
  invoiceNumber?: string;
  debtorName?: string;
  totalRaised?: number;
  apr?: number;
}

function makeInvoice(id: string, overrides: InvoiceFixture = {}): Invoice {
  return {
    id,
    tokenId: `token_${id}`,
    contractAddress: "CCONTRACT",
    ipfsCid: "QmIPFS",
    metadata: {
      invoiceNumber: overrides.invoiceNumber ?? `INV-${id}`,
      issuerName: "Issuer Corp",
      issuerAddress: "GISSUER",
      debtorName: overrides.debtorName ?? "Acme Corp",
      debtorAddress: "123 Market Street",
      amount: 100000,
      currency: "USDC",
      issueDate: "2026-01-01",
      dueDate: "2026-06-01",
      description: "Test invoice",
      jurisdiction: "US",
      category: "technology",
      documentHash: "QmHash",
      documentUrl: "https://ipfs.io/ipfs/QmHash",
    },
    terms: {
      discountRate: 0.05,
      apr: overrides.apr ?? 12.5,
      financingAmount: 95000,
      minInvestment: 1000,
      maxInvestment: 50000,
      tenor: 90,
      repaymentDate: "2026-06-01",
    },
    funding: {
      totalRaised: overrides.totalRaised ?? 47000,
      targetAmount: 95000,
      fundingProgress: 0.5,
      investorCount: 10,
      remainingCapacity: 48000,
    },
    riskTier: "A",
    riskScore: 78,
    debtorPrivacy: "full",
    status: "partially_funded",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ownerAddress: "GOWNER",
  } as Invoice;
}

const INVOICES = [
  makeInvoice("inv-1", { invoiceNumber: "INV-001", debtorName: "Acme Corp" }),
  makeInvoice("inv-2", {
    invoiceNumber: "INV-002",
    debtorName: "Beta LLC",
    totalRaised: 1200,
    apr: 9.75,
  }),
  makeInvoice("inv-3", { invoiceNumber: "INV-003", debtorName: "Gamma Inc" }),
];

function setWatchlist(
  invoices: Invoice[],
  watchedInvoiceIds: string[],
  notifications: Partial<NotificationPrefs> = {}
) {
  useInvoiceStore.setState({ invoices, watchedInvoiceIds });
  useSettingsStore.setState({
    notifications: { ...DEFAULT_NOTIFICATION_PREFS, ...notifications },
  });
}

const ALL_MESSAGES: Record<Locale, Record<string, unknown>> = {
  en,
  es,
  ar,
  "pt-BR": ptBR,
};

function renderDrawer({
  open = true,
  onClose = vi.fn(),
  locale = "en",
}: {
  open?: boolean;
  onClose?: () => void;
  locale?: Locale;
} = {}) {
  return render(
    <LocaleProvider allMessages={ALL_MESSAGES} initialLocale={locale}>
      <WatchlistDrawer open={open} onClose={onClose} />
    </LocaleProvider>
  );
}

describe("WatchlistDrawer", () => {
  beforeEach(() => {
    setWatchlist(INVOICES, ["inv-1"]);
  });

  it("renders nothing when closed", () => {
    const { container } = renderDrawer({ open: false });

    expect(container).toBeEmptyDOMElement();
  });

  it("shows the empty state when no invoices are watched", () => {
    setWatchlist(INVOICES, []);
    renderDrawer();

    const dialog = screen.getByRole("dialog", { name: "Invoice watchlist" });
    expect(within(dialog).getByText("Watchlist")).toBeInTheDocument();
    expect(within(dialog).getByText("0 watched invoices")).toBeInTheDocument();
    expect(within(dialog).getByTestId("watchlist-capacity")).toHaveTextContent(
      `0 of ${MAX_WATCHLIST_ITEMS} watchlist slots used`
    );
    expect(
      within(dialog).getByText("Star an invoice to track it here.")
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole("link")).not.toBeInTheDocument();
  });

  it("lists watched invoices with debtor, raised amount, APR and unstar action", () => {
    setWatchlist(INVOICES, ["inv-1", "inv-2"]);
    renderDrawer();

    const dialog = screen.getByRole("dialog", { name: "Invoice watchlist" });
    expect(within(dialog).getByText("2 watched invoices")).toBeInTheDocument();
    expect(within(dialog).getByTestId("watchlist-capacity")).toHaveTextContent(
      `2 of ${MAX_WATCHLIST_ITEMS} watchlist slots used`
    );

    const firstLink = within(dialog).getByRole("link", { name: /Acme Corp/ });
    expect(firstLink).toHaveAttribute("href", "/marketplace/inv-1");
    expect(firstLink).toHaveTextContent("$47.0K USDC raised · 12.50% APR");

    const secondLink = within(dialog).getByRole("link", { name: /Beta LLC/ });
    expect(secondLink).toHaveAttribute("href", "/marketplace/inv-2");
    expect(secondLink).toHaveTextContent("$1.2K USDC raised · 9.75% APR");

    expect(
      within(dialog).getByRole("button", { name: "Unstar INV-001" })
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Unstar INV-002" })
    ).toBeInTheDocument();
    expect(within(dialog).queryByText("Gamma Inc")).not.toBeInTheDocument();
  });

  it("removes an invoice from the watchlist and shows the empty state", () => {
    renderDrawer();

    fireEvent.click(screen.getByRole("button", { name: "Unstar INV-001" }));

    expect(useInvoiceStore.getState().watchedInvoiceIds).toEqual([]);
    expect(screen.queryByText("Acme Corp")).not.toBeInTheDocument();
    expect(
      screen.getByText("Star an invoice to track it here.")
    ).toBeInTheDocument();
    expect(screen.getByText("0 watched invoices")).toBeInTheDocument();
  });

  it("keeps other watched invoices after removing one", () => {
    setWatchlist(INVOICES, ["inv-1", "inv-2"]);
    renderDrawer();

    fireEvent.click(screen.getByRole("button", { name: "Unstar INV-001" }));

    expect(useInvoiceStore.getState().watchedInvoiceIds).toEqual(["inv-2"]);
    expect(screen.queryByText("Acme Corp")).not.toBeInTheDocument();
    expect(screen.getByText("Beta LLC")).toBeInTheDocument();
    expect(screen.getByText("1 watched invoice")).toBeInTheDocument();
  });

  it("links each watched invoice to its marketplace page and closes on navigation", () => {
    const onClose = vi.fn();
    renderDrawer({ onClose });

    const link = screen.getByRole("link", { name: /Acme Corp/ });
    expect(link).toHaveAttribute("href", "/marketplace/inv-1");
    fireEvent.click(link);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from both the backdrop and the close button", () => {
    const onClose = vi.fn();
    renderDrawer({ onClose });

    const closeButtons = screen.getAllByRole("button", {
      name: "Close watchlist",
    });
    expect(closeButtons).toHaveLength(2);

    fireEvent.click(closeButtons[0]);
    fireEvent.click(closeButtons[1]);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("omits watched IDs whose invoice is no longer present", () => {
    setWatchlist([INVOICES[0]], ["inv-1", "deleted-invoice"]);
    renderDrawer();

    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByText("Acme Corp")).toBeInTheDocument();
    expect(screen.getByText("1 watched invoice")).toBeInTheDocument();
  });

  it("toggles alert preferences in the settings store", () => {
    renderDrawer();

    const funding = screen.getByRole("checkbox", { name: "Funding progress" });
    const status = screen.getByRole("checkbox", { name: "Status changes" });
    const apr = screen.getByRole("checkbox", { name: "APR changes" });

    expect(funding).toBeChecked();
    expect(status).toBeChecked();
    expect(apr).not.toBeChecked();
    expect(screen.queryByText("Alerts are paused.")).not.toBeInTheDocument();

    fireEvent.click(apr);
    expect(apr).toBeChecked();
    expect(useSettingsStore.getState().notifications.apr).toBe(true);

    fireEvent.click(funding);
    fireEvent.click(status);
    fireEvent.click(apr);

    expect(useSettingsStore.getState().notifications).toMatchObject({
      fundingProgress: false,
      status: false,
      apr: false,
    });
    expect(screen.getByText("Alerts are paused.")).toBeInTheDocument();
  });

  it("shows the upgrade hint near capacity without the limit notice", () => {
    const invoices = Array.from({ length: 45 }, (_, i) =>
      makeInvoice(`inv-${i}`, { invoiceNumber: `INV-${i}` })
    );
    setWatchlist(
      invoices,
      invoices.map((invoice) => invoice.id)
    );
    renderDrawer();

    expect(screen.getByTestId("watchlist-capacity")).toHaveTextContent(
      `45 of ${MAX_WATCHLIST_ITEMS} watchlist slots used`
    );
    expect(screen.getByTestId("watchlist-upgrade-hint")).toHaveTextContent(
      "Upgrade your plan to unlock more watchlist slots and priority alerts."
    );
    expect(
      screen.queryByTestId("watchlist-limit-notice")
    ).not.toBeInTheDocument();
  });

  it("shows the limit notice at capacity", () => {
    const invoices = Array.from({ length: MAX_WATCHLIST_ITEMS }, (_, i) =>
      makeInvoice(`inv-${i}`, { invoiceNumber: `INV-${i}` })
    );
    setWatchlist(
      invoices,
      invoices.map((invoice) => invoice.id)
    );
    renderDrawer();

    expect(screen.getByTestId("watchlist-capacity")).toHaveTextContent(
      `${MAX_WATCHLIST_ITEMS} of ${MAX_WATCHLIST_ITEMS} watchlist slots used`
    );
    const notice = screen.getByTestId("watchlist-limit-notice");
    expect(notice).toHaveAttribute("role", "status");
    expect(within(notice).getByText("Watchlist limit reached")).toBeInTheDocument();
    expect(
      within(notice).getByText(
        `You can track up to ${MAX_WATCHLIST_ITEMS} invoices. Remove one to add another, or upgrade your plan for more watchlist capacity.`
      )
    ).toBeInTheDocument();
    expect(
      within(notice).getByText(
        "Upgrade your plan to unlock more watchlist slots and priority alerts."
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("watchlist-upgrade-hint")
    ).not.toBeInTheDocument();
  });

  it.each([
    {
      locale: "es" as const,
      title: "Lista de seguimiento",
      empty: "Marca una factura con estrella para seguirla aquí.",
      alertPreferences: "Preferencias de alertas",
      capacityPrefix: "0 de",
    },
    {
      locale: "ar" as const,
      title: "قائمة المراقبة",
      empty: "ميّز فاتورة بنجمة لتتبعها هنا.",
      alertPreferences: "تفضيلات التنبيهات",
      capacityPrefix: "تم استخدام 0",
    },
    {
      locale: "pt-BR" as const,
      title: "Lista de monitoramento",
      empty: "Favorite uma fatura para acompanhá-la aqui.",
      alertPreferences: "Preferências de alertas",
      capacityPrefix: "0 de",
    },
  ])(
    "renders translated copy for $locale",
    ({ locale, title, empty, alertPreferences, capacityPrefix }) => {
      setWatchlist(INVOICES, []);
      renderDrawer({ locale });

      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByText(title)).toBeInTheDocument();
      expect(within(dialog).getByText(empty)).toBeInTheDocument();
      expect(within(dialog).getByText(alertPreferences)).toBeInTheDocument();
      expect(
        within(dialog).getByTestId("watchlist-capacity").textContent
      ).toContain(capacityPrefix);
    }
  );

  it("translates watched row labels, controls and formatting in Spanish", () => {
    setWatchlist(INVOICES, ["inv-1"]);
    renderDrawer({ locale: "es" });

    expect(
      screen.getByRole("dialog", { name: "Lista de seguimiento de facturas" })
    ).toBeInTheDocument();
    expect(
      screen.getByText("$47,0K USDC recaudado · 12,50% APR")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Quitar estrella de INV-001" })
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Cerrar lista de seguimiento" })).toHaveLength(2);
  });
});
