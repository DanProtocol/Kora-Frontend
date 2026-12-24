/**
 * PrintLayout / PrintButton — Issue #1403.
 *
 * Covers header/footer rendering, print stylesheet lifecycle, page-break and
 * print-only visibility rules, long-table header preservation, the print
 * button trigger and a snapshot of the printable markup.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

import { PrintButton, PrintLayout } from "../print-layout";

const STYLE_ID = "kora-print-styles-v2";

function printCss(): string {
  return document.getElementById(STYLE_ID)?.textContent ?? "";
}

describe("PrintLayout", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 24, 12, 0, 0));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe("stylesheet lifecycle", () => {
    it("injects the print stylesheet once and removes it on unmount", () => {
      const { unmount } = render(<PrintLayout>Content</PrintLayout>);

      expect(document.querySelectorAll(`#${STYLE_ID}`)).toHaveLength(1);
      expect(printCss()).toContain("@media print");

      unmount();

      expect(document.getElementById(STYLE_ID)).toBeNull();
    });

    it("keeps the stylesheet until the last layout unmounts", () => {
      const first = render(<PrintLayout>First</PrintLayout>);
      const second = render(<PrintLayout>Second</PrintLayout>);

      expect(document.querySelectorAll(`#${STYLE_ID}`)).toHaveLength(1);

      first.unmount();
      expect(document.getElementById(STYLE_ID)).not.toBeNull();

      second.unmount();
      expect(document.getElementById(STYLE_ID)).toBeNull();
    });

    it("removes the legacy v1 stylesheet when mounted", () => {
      const legacy = document.createElement("style");
      legacy.id = "kora-print-styles";
      legacy.textContent = "@media print { body { color: red; } }";
      document.head.appendChild(legacy);

      render(<PrintLayout>Content</PrintLayout>);

      expect(document.getElementById("kora-print-styles")).toBeNull();
      expect(document.getElementById(STYLE_ID)).not.toBeNull();
    });
  });

  describe("print CSS rules", () => {
    it("defines print-only visibility and redaction rules", () => {
      render(<PrintLayout>Content</PrintLayout>);
      const css = printCss();

      expect(css).toMatch(
        /button:not\(\[data-print="show"\]\)\s*\{\s*display:\s*none !important;/
      );
      expect(css).toMatch(
        /\[data-print-redact\]\s*\{\s*display:\s*none !important;\s*\}/
      );
      expect(css).toMatch(
        /\[data-print-only\]\s*\{\s*display:\s*block !important;\s*\}/
      );
      expect(css).toMatch(
        /body:has\(> \[data-print-standalone\]\) > \*:not\(\[data-print-standalone\]\)\s*\{\s*display:\s*none !important;/
      );
      expect(css).toMatch(
        /\[data-print-standalone\]\s*\{\s*display:\s*block !important;\s*\}/
      );
      expect(css).toMatch(
        /\.print-header\s*\{\s*display:\s*block !important;/
      );
      expect(css).toMatch(
        /\.print-footer\s*\{\s*display:\s*block !important;/
      );
    });

    it("defines page-break helper classes", () => {
      render(<PrintLayout>Content</PrintLayout>);
      const css = printCss();

      expect(css).toMatch(
        /\.page-break-before\s*\{\s*break-before:\s*page;\s*page-break-before:\s*always;\s*\}/
      );
      expect(css).toMatch(
        /\.page-break-after\s*\{\s*break-after:\s*page;\s*page-break-after:\s*always;\s*\}/
      );
      expect(css).toMatch(
        /\.break-inside-avoid\s*\{\s*break-inside:\s*avoid;\s*page-break-inside:\s*avoid;\s*\}/
      );
    });

    it("allows long tables to span pages while repeating header and footer groups", () => {
      render(<PrintLayout>Content</PrintLayout>);
      const css = printCss();

      expect(css).toMatch(
        /table\s*\{\s*width:\s*100% !important;\s*border-collapse:\s*collapse !important;\s*\}/
      );
      expect(css).not.toMatch(/table\s*\{[^}]*break-inside:\s*avoid/);
      expect(css).toMatch(
        /thead\s*\{\s*display:\s*table-header-group;\s*\}/
      );
      expect(css).toMatch(
        /tfoot\s*\{\s*display:\s*table-footer-group;\s*\}/
      );
      expect(css).toMatch(
        /table tr\s*\{\s*break-inside:\s*avoid;\s*page-break-inside:\s*avoid;\s*\}/
      );
    });
  });

  describe("header, footer and content", () => {
    it("renders an empty layout with no header or footer by default", () => {
      const { container } = render(<PrintLayout>{null}</PrintLayout>);

      const layout = container.querySelector(".print-layout");
      expect(layout).toBeInTheDocument();
      expect(layout).toBeEmptyDOMElement();
      expect(document.querySelector(".print-header")).toBeNull();
      expect(document.querySelector(".print-footer")).toBeNull();
    });

    it("renders the title, subtitle and generated date in the print header", () => {
      render(
        <PrintLayout title="Invoice INV-001" subtitle="Acme Corp">
          <p>Body</p>
        </PrintLayout>
      );

      const header = document.querySelector(".print-header");
      expect(header).toHaveClass("hidden", "print:block");
      const heading = screen.getByRole("heading", { level: 1, name: "Invoice INV-001" });
      expect(heading).toHaveClass("print-amount");
      expect(within(header as HTMLElement).getByText("Acme Corp")).toBeInTheDocument();
      expect(
        within(header as HTMLElement).getByText(
          "Kora Protocol · Generated: December 24, 2026"
        )
      ).toBeInTheDocument();
    });

    it("renders the header when only a subtitle is provided", () => {
      render(
        <PrintLayout subtitle="Portfolio report">
          <p>Body</p>
        </PrintLayout>
      );

      expect(document.querySelector(".print-header")).not.toBeNull();
      expect(screen.queryByRole("heading")).not.toBeInTheDocument();
      expect(screen.getByText("Portfolio report")).toBeInTheDocument();
    });

    it("renders an optional footer and omits it when not provided", () => {
      const { rerender } = render(
        <PrintLayout footer={<span>Confidential — Kora Protocol</span>}>
          <p>Body</p>
        </PrintLayout>
      );

      const footer = document.querySelector(".print-footer");
      expect(footer).toHaveClass("hidden", "print:block");
      expect(footer).toHaveTextContent("Confidential — Kora Protocol");

      rerender(<PrintLayout>Body</PrintLayout>);
      expect(document.querySelector(".print-footer")).toBeNull();
    });

    it("merges custom class names with the print-layout class", () => {
      const { container } = render(
        <PrintLayout className="max-w-3xl">Body</PrintLayout>
      );

      expect(container.querySelector(".print-layout")).toHaveClass("max-w-3xl");
    });

    it("preserves page-break and print-only visibility hooks in content", () => {
      render(
        <PrintLayout>
          <section data-testid="report">
            <div className="page-break-before" data-print-hide>
              Screen chrome
            </div>
            <div className="page-break-after">Next section</div>
            <div className="break-inside-avoid">Keep together</div>
            <p data-print-redact>123 Market Street</p>
            <p data-print-only>Address hidden</p>
            <div className="print:hidden">Screen only</div>
          </section>
        </PrintLayout>
      );

      const report = screen.getByTestId("report");
      expect(report.querySelector(".page-break-before")).toHaveAttribute(
        "data-print-hide"
      );
      expect(report.querySelector(".page-break-after")).toBeInTheDocument();
      expect(report.querySelector(".break-inside-avoid")).toBeInTheDocument();
      expect(report.querySelector("[data-print-redact]")).toHaveTextContent(
        "123 Market Street"
      );
      expect(report.querySelector("[data-print-only]")).toHaveTextContent(
        "Address hidden"
      );
      expect(report.querySelector(".print\\:hidden")).toHaveTextContent(
        "Screen only"
      );
    });

    it("keeps table headers and footers for long tables", () => {
      const rows = Array.from({ length: 40 }, (_, index) => (
        <tr key={index}>
          <td>INV-{String(index + 1).padStart(3, "0")}</td>
          <td>{index + 1}</td>
        </tr>
      ));

      render(
        <PrintLayout title="Ledger">
          <table>
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>{rows}</tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td>40</td>
              </tr>
            </tfoot>
          </table>
        </PrintLayout>
      );

      const table = screen.getByRole("table");
      expect(within(table).getAllByRole("row")).toHaveLength(42);
      expect(table.querySelector("thead")).toHaveTextContent("Invoice");
      expect(table.querySelector("tfoot")).toHaveTextContent("Total");
    });
  });

  it("matches the printable markup snapshot", () => {
    const { container } = render(
      <PrintLayout
        title="Invoice INV-001"
        subtitle="Acme Corp"
        footer={<span>Kora Protocol</span>}
        className="max-w-3xl"
      >
        <section>
          <h2>Summary</h2>
          <table>
            <thead>
              <tr>
                <th>Field</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Amount</td>
                <td>47,000 USDC</td>
              </tr>
            </tbody>
          </table>
          <div className="page-break-before" />
          <p data-print-redact>123 Market Street</p>
          <p data-print-only>Address hidden</p>
        </section>
      </PrintLayout>
    );

    expect(container.innerHTML).toMatchInlineSnapshot(`"<div class="print-layout max-w-3xl"><div class="print-header hidden print:block mb-6 border-b border-gray-200 pb-4"><h1 class="text-xl font-bold text-gray-900 print-amount">Invoice INV-001</h1><p class="mt-1 text-sm text-gray-500">Acme Corp</p><p class="mt-1 text-xs text-gray-400">Kora Protocol · Generated: December 24, 2026</p></div><section><h2>Summary</h2><table><thead><tr><th>Field</th><th>Value</th></tr></thead><tbody><tr><td>Amount</td><td>47,000 USDC</td></tr></tbody></table><div class="page-break-before"></div><p data-print-redact="true">123 Market Street</p><p data-print-only="true">Address hidden</p></section><div class="print-footer hidden print:block mt-6 border-t border-gray-200 pt-4 text-xs text-gray-500"><span>Kora Protocol</span></div></div>"`);
  });
});

describe("PrintButton", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("triggers window.print and is hidden in print output", () => {
    const print = vi.fn();
    vi.stubGlobal("print", print);

    render(<PrintButton />);
    const button = screen.getByRole("button", { name: "Print" });

    expect(button).toHaveAttribute("type", "button");
    expect(button).toHaveAttribute("data-print", "hidden");
    expect(button).toHaveClass("print:hidden");

    fireEvent.click(button);
    expect(print).toHaveBeenCalledTimes(1);
  });

  it("runs onBeforePrint before window.print and supports a custom label", () => {
    const order: string[] = [];
    const print = vi.fn(() => order.push("print"));
    const onBeforePrint = vi.fn(() => order.push("before"));
    vi.stubGlobal("print", print);

    render(
      <PrintButton
        label="Print / Save PDF"
        onBeforePrint={onBeforePrint}
        className="custom-class"
        data-testid="print-button"
      />
    );
    const button = screen.getByTestId("print-button");

    expect(button).toHaveAttribute("aria-label", "Print / Save PDF");
    expect(button).toHaveTextContent("Print / Save PDF");
    expect(button).toHaveClass("custom-class");

    fireEvent.click(button);

    expect(onBeforePrint).toHaveBeenCalledTimes(1);
    expect(print).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["before", "print"]);
  });
});
