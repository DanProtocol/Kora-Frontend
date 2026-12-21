import { readFileSync } from "fs";
import path from "path";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PositionDetailDrawer } from "@/components/invoice/PositionDetailDrawer";
import { ActivePosition } from "@/components/invoice/PositionDetailDrawer.stories";
import messages from "@/messages/en.json";
import type { Invoice, InvoicePosition } from "@/types";

const position = ActivePosition.args!.position as InvoicePosition;
const invoice = ActivePosition.args!.invoice as Invoice;

type Props = Partial<React.ComponentProps<typeof PositionDetailDrawer>>;

function ui(props: Props = {}) {
  return (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <PositionDetailDrawer
        open
        onOpenChange={() => {}}
        position={position}
        invoice={invoice}
        {...props}
      />
    </NextIntlClientProvider>
  );
}

const report = () => document.querySelector<HTMLElement>("body > [data-print-standalone]");
const exportButton = () => screen.getByRole("button", { name: "Export as PDF" });

describe("PositionDetailDrawer export", () => {
  const print = vi.fn();
  const open = vi.fn();

  beforeEach(() => {
    print.mockReset();
    vi.stubGlobal("print", print);
    vi.stubGlobal("open", open);
    document.title = "Investor Dashboard";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("prints the same report fields through PrintLayout, without a popup", () => {
    let printed: { title: string; rows: string[][]; headings: string[]; styled: boolean } | null = null;
    print.mockImplementation(() => {
      const el = report()!;
      printed = {
        title: document.title,
        headings: within(el).getAllByRole("heading").map((h) => h.textContent ?? ""),
        rows: Array.from(el.querySelectorAll(".print-layout tr")).map((tr) =>
          Array.from(tr.children).map((cell) => cell.textContent ?? ""),
        ),
        styled: !!document.getElementById("kora-print-styles-v2"),
      };
    });
    render(ui());
    expect(report()).toBeNull();

    fireEvent.click(exportButton());

    expect(print).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    expect(printed).toEqual({
      title: "Position Details - INV-2024-001",
      headings: ["Position Details Report", "Invoice Information", "Position Details"],
      rows: [
        ["Field", "Value"],
        ["Invoice Number", "INV-2024-001"],
        ["Debtor", "Global Buyers Inc"],
        ["Invoice Amount", expect.stringContaining("50,000")],
        ["Field", "Value"],
        ["Invested Amount", expect.stringContaining("5,000")],
        ["Expected Return", expect.stringContaining("300")],
        ["ROI", "6.00%"],
        ["Status", "active"],
      ],
      styled: true,
    });
  });

  it("renders markup in an invoice number as text", () => {
    const payload = `</title><script>alert(1)</script><img src=x onerror="alert(2)">`;
    render(
      ui({ invoice: { ...invoice, metadata: { ...invoice.metadata, invoiceNumber: payload } } }),
    );
    fireEvent.click(exportButton());

    expect(within(report()!).getByText(payload)).toBeInTheDocument();
    expect(report()!.querySelector("script, img")).toBeNull();
  });

  it("removes the report and restores the title after printing, and can print again", () => {
    render(ui());
    for (const calls of [1, 2]) {
      fireEvent.click(exportButton());
      expect(print).toHaveBeenCalledTimes(calls);
      expect(report()).not.toBeNull();
      act(() => void window.dispatchEvent(new Event("afterprint")));
      expect(report()).toBeNull();
      expect(document.title).toBe("Investor Dashboard");
    }
  });

  it("prints once per click when the browser never fires afterprint", () => {
    render(ui());
    fireEvent.click(exportButton());
    fireEvent.click(exportButton());
    expect(print).toHaveBeenCalledTimes(2);
    expect(document.querySelectorAll("[data-print-standalone]")).toHaveLength(1);
  });

  it("drops the report when the drawer closes", () => {
    const { rerender } = render(ui());
    fireEvent.click(exportButton());
    rerender(ui({ open: false }));
    expect(report()).toBeNull();
    rerender(ui({ open: true }));
    expect(report()).toBeNull();
  });

  it("shows a toast and stays usable when printing is unavailable", () => {
    print.mockImplementation(() => {
      throw new Error("blocked");
    });
    render(ui());
    fireEvent.click(exportButton());

    expect(toast.error).toHaveBeenCalledWith(
      messages.investorDashboard.positionReport.printFailed,
    );
    expect(report()).toBeNull();
    expect(exportButton()).toBeEnabled();
  });

  it.each([
    ["invoice", { invoice: null }],
    ["position", { position: null }],
  ])("keeps the button disabled while the %s is missing", (_name, props) => {
    render(ui({ ...props, loading: true }));
    expect(exportButton()).toBeDisabled();
    fireEvent.click(exportButton());
    expect(print).not.toHaveBeenCalled();
  });

  it("no longer builds HTML by hand", () => {
    const source = readFileSync(
      path.resolve(__dirname, "../PositionDetailDrawer.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/document\.write|escapeHtml|window\.open/);
  });
});
