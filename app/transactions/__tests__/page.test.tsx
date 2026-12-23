import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { TxRecord } from "@/store/transactionStore";

const transactions: TxRecord[] = Array.from({ length: 40 }, (_, i) => ({
  hash: `hash-${i + 1}`,
  type: "fund",
  status: "confirmed",
  timestamp: "2024-01-01T00:00:00.000Z",
  amount: i + 1,
  currency: "USDC",
  invoiceNumber: `INV-${(i % 4) + 1}`,
  description: `tx ${i + 1}`,
}));

const removeTransaction = vi.fn();
const clearHistory = vi.fn();
const exportCsvMock = vi.fn();

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, vars?: Record<string, unknown>) => {
    if (vars?.count !== undefined) return `${key}:${vars.count}`;
    if (vars?.total !== undefined) return `${key}:${vars.total}`;
    return key;
  },
}));

vi.mock("framer-motion", () => ({
  motion: {
    div: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  },
}));

vi.mock("@tanstack/react-virtual", () => ({
  useWindowVirtualizer: ({ count }: { count: number }) => {
    const visible = Math.min(count, 6);
    return {
      getTotalSize: () => count * 90,
      getVirtualItems: () =>
        Array.from({ length: visible }, (_, index) => ({ index, start: index * 90 })),
      measure: vi.fn(),
      measureElement: vi.fn(),
      scrollToOffset: vi.fn(),
    };
  },
}));

vi.mock("@/hooks/useWallet", () => ({
  useWallet: () => ({ isConnected: true }),
}));

vi.mock("@/hooks/useFormatters", () => ({
  useFormatters: () => ({
    formatDate: (v: string) => v,
    formatCurrency: (v: number) => String(v),
    formatNumber: (v: number) => String(v),
  }),
}));

vi.mock("@/store", () => ({
  useUIStore: () => ({ setWalletModalOpen: vi.fn() }),
  useTransactionStore: () => ({ transactions, removeTransaction, clearHistory }),
}));

vi.mock("@/lib/utils", () => ({
  cn: (...args: any[]) => args.filter(Boolean).join(" "),
  exportCsv: (...args: any[]) => exportCsvMock(...args),
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));
vi.mock("@/components/ui/input", () => ({
  Input: (props: any) => <input {...props} />,
}));
vi.mock("@/components/ui/badge", () => ({
  Badge: ({ children }: any) => <span>{children}</span>,
}));
vi.mock("@/components/ui/card", () => ({
  Card: ({ children }: any) => <div>{children}</div>,
  CardContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardHeader: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardTitle: ({ children, ...props }: any) => <div {...props}>{children}</div>,
}));
vi.mock("@/components/ui/stat-card", () => ({
  StatCard: ({ label, value }: any) => <div>{label}{value}</div>,
}));
vi.mock("@/components/layout/Container", () => ({
  Container: ({ children, ...props }: any) => <div {...props}>{children}</div>,
}));
vi.mock("lucide-react", () => {
  const Icon = (props: any) => <svg {...props} />;
  return {
    History: Icon, Download: Icon, Trash2: Icon, ExternalLink: Icon, CheckCircle2: Icon,
    XCircle: Icon, Search: Icon, X: Icon, ArrowUpRight: Icon, Coins: Icon, FileText: Icon,
    RefreshCw: Icon, Gift: Icon, ChevronDown: Icon, ChevronRight: Icon,
  };
});
vi.mock("@/components/ui/stellar-tx-link", () => ({
  StellarTxLink: ({ hash }: { hash: string }) => <span>{hash}</span>,
}));

vi.mock("@/lib/security", () => ({
  safeStellarTxUrl: (hash: string) => `https://example.com/${hash}`,
}));

vi.mock("@/components/ui/EmptyState", () => ({
  default: ({ title }: { title: string }) => <div>{title}</div>,
}));

vi.mock("@/components/ui/error-boundary", () => ({
  ErrorBoundary: ({ children }: any) => <>{children}</>,
}));

import TransactionHistoryPage from "../page";

describe("TransactionHistoryPage virtualization (#1370)", () => {
  beforeEach(() => {
    exportCsvMock.mockClear();
  });

  it("mounts only visible virtual rows", () => {
    render(<TransactionHistoryPage />);

    // 40 txs across 4 groups => 44 flat items total, but virtualizer renders only 6.
    const rows = screen.getAllByText(/hash-\d+/);
    expect(rows.length).toBeLessThan(10);
    expect(screen.getByText("INV-1")).toBeInTheDocument();
  });

  it("exports the full filtered list, not just visible rows", () => {
    render(<TransactionHistoryPage />);

    fireEvent.click(screen.getByRole("button", { name: "exportCsv" }));

    expect(exportCsvMock).toHaveBeenCalledTimes(1);
    const exported = exportCsvMock.mock.calls[0][0];
    expect(exported).toHaveLength(40);
  });
});
