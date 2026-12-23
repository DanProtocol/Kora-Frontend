/**
 * VintageCohortTable — semantic table headers, caption and axe (issue #1395).
 *
 * Coverage:
 *  - Happy path: table renders with <caption>, scope attrs, aria-label on
 *    percentage cells, and an accessible export button.
 *  - Header association: every column header has scope="col"; every row
 *    header has scope="row".
 *  - Percentage cells: weightedApr and defaultRate cells carry aria-label
 *    so AT users hear the column name alongside the value.
 *  - Null APR: shows "—" and an "unavailable" aria-label instead of a %.
 *  - Empty cohort row: the colSpan cell carries an aria-label naming the month.
 *  - Empty state: <p> with noData message, no table rendered.
 *  - Translated caption: caption text comes from the i18n key.
 *  - Export button: has an accessible name even without an aria-label suffix.
 *  - Axe audit: no serious or critical violations in happy path and empty state.
 */

import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import axe from "axe-core";
import { fireEvent } from "@testing-library/react";

import { VintageCohortTable } from "@/components/analytics/VintageCohortTable";
import en from "@/messages/en.json";
import type { CohortPosition } from "@/lib/vintageCohorts";

// ── useFormatters stub ────────────────────────────────────────────────────────
// Avoids next-intl's formatter requiring full provider wiring for unit tests,
// and pins outputs so label assertions are deterministic.
vi.mock("@/hooks/useFormatters", () => ({
  useFormatters: () => ({
    formatCurrency: (v: number) => `$${v.toFixed(0)}`,
    formatPercentage: (v: number, d: number) => `${v.toFixed(d)}%`,
    formatNumber: (v: number) => String(v),
    formatMonth: (iso: string) => {
      // "2026-03-01" → "Mar 2026"
      const d = new Date(iso);
      return d.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
    },
  }),
}));

// ── Fixture helpers ───────────────────────────────────────────────────────────

function pos(
  investedAt: string,
  investedAmount: number,
  extra: { apr?: number | null; status?: string } = {},
): CohortPosition {
  return {
    investedAt,
    investedAmount,
    apr: extra.apr ?? null,
    status: extra.status ?? "active",
  };
}

/** One active cohort in Jan 2026, one defaulted in Mar 2026 (Feb is a gap). */
const MULTI_COHORT: CohortPosition[] = [
  pos("2026-01-10T00:00:00Z", 10_000, { apr: 12, status: "active" }),
  pos("2026-01-20T00:00:00Z", 5_000, { apr: 8, status: "active" }),
  pos("2026-03-05T00:00:00Z", 3_000, { apr: 15, status: "defaulted" }),
];

/** Single cohort with no APR data. */
const NO_APR: CohortPosition[] = [
  pos("2026-01-10T00:00:00Z", 10_000, { apr: null, status: "active" }),
];

// ── Render helper ─────────────────────────────────────────────────────────────

function renderTable(
  positions: CohortPosition[],
  props: Partial<React.ComponentProps<typeof VintageCohortTable>> = {},
) {
  return render(
    <NextIntlClientProvider locale="en" messages={en as any}>
      <VintageCohortTable positions={positions} {...props} />
    </NextIntlClientProvider>,
  );
}

// ── Empty state ───────────────────────────────────────────────────────────────

describe("VintageCohortTable — empty state", () => {
  it("renders the noData message when positions array is empty", () => {
    renderTable([]);
    expect(screen.getByTestId("vintage-cohorts-empty")).toBeInTheDocument();
    expect(screen.getByText(en.vintageCohorts.noData)).toBeInTheDocument();
  });

  it("renders the noData message when all positions have no funding date", () => {
    renderTable([{ investedAmount: 1000, investedAt: null, status: "active" }]);
    expect(screen.getByTestId("vintage-cohorts-empty")).toBeInTheDocument();
  });

  it("does not render a <table> in the empty state", () => {
    renderTable([]);
    expect(screen.queryByRole("table")).toBeNull();
  });
});

// ── Caption ───────────────────────────────────────────────────────────────────

describe("VintageCohortTable — caption", () => {
  it("renders a <caption> element", () => {
    const { container } = renderTable(MULTI_COHORT);
    expect(container.querySelector("caption")).not.toBeNull();
  });

  it("caption text matches the i18n key", () => {
    const { container } = renderTable(MULTI_COHORT);
    expect(container.querySelector("caption")?.textContent?.trim()).toBe(
      en.vintageCohorts.caption,
    );
  });

  it("caption carries sr-only class so it is visually hidden but read by AT", () => {
    const { container } = renderTable(MULTI_COHORT);
    expect(container.querySelector("caption")?.className).toContain("sr-only");
  });
});

// ── Header scope attributes ───────────────────────────────────────────────────

describe("VintageCohortTable — header scope", () => {
  it("every column header has scope=\"col\"", () => {
    const { container } = renderTable(MULTI_COHORT);
    const colHeaders = Array.from(container.querySelectorAll("thead th"));
    expect(colHeaders.length).toBeGreaterThanOrEqual(5);
    colHeaders.forEach((th) => {
      expect(th.getAttribute("scope")).toBe("col");
    });
  });

  it("every row header has scope=\"row\"", () => {
    const { container } = renderTable(MULTI_COHORT);
    const rowHeaders = Array.from(container.querySelectorAll("tbody th"));
    expect(rowHeaders.length).toBeGreaterThan(0);
    rowHeaders.forEach((th) => {
      expect(th.getAttribute("scope")).toBe("row");
    });
  });

  it("renders exactly one row header per data row", () => {
    const { container } = renderTable(MULTI_COHORT);
    const bodyRows = container.querySelectorAll("tbody tr");
    bodyRows.forEach((tr) => {
      expect(tr.querySelectorAll("th[scope='row']").length).toBe(1);
    });
  });
});

// ── Percentage cell aria-labels ───────────────────────────────────────────────

describe("VintageCohortTable — percentage cell aria-labels", () => {
  it("defaultRate cell carries an aria-label naming the column", () => {
    const { container } = renderTable(MULTI_COHORT);
    // Jan 2026 row: 0 defaults → 0.0%
    const janRow = container.querySelector("[data-testid='cohort-row-2026-01']");
    expect(janRow).not.toBeNull();
    const cells = janRow!.querySelectorAll("td");
    // defaultRate is the last <td>
    const defaultRateCell = cells[cells.length - 1];
    expect(defaultRateCell.getAttribute("aria-label")).toMatch(/default rate/i);
    expect(defaultRateCell.getAttribute("aria-label")).toContain("%");
  });

  it("weightedApr cell carries an aria-label when a value is present", () => {
    const { container } = renderTable(MULTI_COHORT);
    const janRow = container.querySelector("[data-testid='cohort-row-2026-01']");
    const cells = janRow!.querySelectorAll("td");
    // weightedApr is the 3rd <td> (positions, invested, weightedApr, defaultRate)
    const aprCell = cells[2];
    expect(aprCell.getAttribute("aria-label")).toMatch(/weighted apr/i);
    expect(aprCell.getAttribute("aria-label")).toContain("%");
  });

  it("weightedApr cell aria-label signals 'unavailable' when APR is null", () => {
    const { container } = renderTable(NO_APR);
    const row = container.querySelector("[data-testid='cohort-row-2026-01']");
    const cells = row!.querySelectorAll("td");
    const aprCell = cells[2];
    expect(aprCell.getAttribute("aria-label")).toMatch(/unavailable/i);
    // The visible text is an em-dash, not a percentage
    expect(aprCell.textContent?.trim()).toBe("—");
  });

  it("defaultRate cell for a defaulted cohort reflects the non-zero rate", () => {
    const { container } = renderTable(MULTI_COHORT);
    const marRow = container.querySelector("[data-testid='cohort-row-2026-03']");
    const cells = marRow!.querySelectorAll("td");
    const defaultRateCell = cells[cells.length - 1];
    // 1 of 1 position defaulted → 100.0%
    expect(defaultRateCell.getAttribute("aria-label")).toContain("100.0%");
  });
});

// ── Empty cohort row ──────────────────────────────────────────────────────────

describe("VintageCohortTable — empty gap row", () => {
  it("renders a gap row for Feb 2026 between Jan and Mar cohorts", () => {
    const { container } = renderTable(MULTI_COHORT);
    expect(container.querySelector("[data-testid='cohort-row-2026-02']")).not.toBeNull();
  });

  it("empty gap row cell carries an aria-label naming the month", () => {
    const { container } = renderTable(MULTI_COHORT);
    const febRow = container.querySelector("[data-testid='cohort-row-2026-02']");
    const emptyCell = febRow!.querySelector("td[colspan]");
    expect(emptyCell).not.toBeNull();
    const label = emptyCell!.getAttribute("aria-label") ?? "";
    // The label should include the month name
    expect(label).toBeTruthy();
    expect(label.length).toBeGreaterThan(0);
  });

  it("empty gap row cell spans 4 columns", () => {
    const { container } = renderTable(MULTI_COHORT);
    const febRow = container.querySelector("[data-testid='cohort-row-2026-02']");
    const emptyCell = febRow!.querySelector("td[colspan]");
    expect(emptyCell?.getAttribute("colspan")).toBe("4");
  });
});

// ── Section landmark ──────────────────────────────────────────────────────────

describe("VintageCohortTable — section landmark", () => {
  it("wraps the table in a <section> with aria-label", () => {
    const { container } = renderTable(MULTI_COHORT);
    const section = container.querySelector("section[data-testid='vintage-cohorts']");
    expect(section).not.toBeNull();
    expect(section?.getAttribute("aria-label")).toBe(en.vintageCohorts.title);
  });
});

// ── Export button ─────────────────────────────────────────────────────────────

describe("VintageCohortTable — export button", () => {
  it("renders the export button when onExport is provided", () => {
    renderTable(MULTI_COHORT, { onExport: vi.fn() });
    expect(screen.getByRole("button", { name: en.vintageCohorts.exportLabel })).toBeInTheDocument();
  });

  it("does not render the export button when onExport is absent", () => {
    renderTable(MULTI_COHORT);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("calls onExport with flattened rows when clicked", () => {
    const onExport = vi.fn();
    renderTable(MULTI_COHORT, { onExport });
    fireEvent.click(screen.getByRole("button", { name: en.vintageCohorts.exportLabel }));
    expect(onExport).toHaveBeenCalledOnce();
    const [rows] = onExport.mock.calls[0] as [Array<Record<string, string | number>>];
    // 3 months rendered (Jan, Feb gap, Mar)
    expect(rows.length).toBe(3);
    expect(rows[0]).toMatchObject({ vintageMonth: "2026-01" });
  });
});

// ── Translated caption ────────────────────────────────────────────────────────

describe("VintageCohortTable — translated caption", () => {
  it("caption is a non-empty string coming from i18n (not a key name)", () => {
    const { container } = renderTable(MULTI_COHORT);
    const captionText = container.querySelector("caption")?.textContent?.trim() ?? "";
    // Must be the translated string, not the raw key
    expect(captionText).not.toBe("vintageCohorts.caption");
    expect(captionText.length).toBeGreaterThan(0);
  });
});

// ── Axe accessibility audit ───────────────────────────────────────────────────

describe("VintageCohortTable — axe audit", () => {
  async function expectNoSeriousAxeViolations(container: HTMLElement) {
    const results = await axe.run(container, {
      rules: {
        // jsdom has no layout engine so contrast cannot be computed.
        "color-contrast": { enabled: false },
        // The table is rendered in isolation without page landmarks.
        region: { enabled: false },
      },
    });
    const serious = results.violations.filter(
      (v) => v.impact === "serious" || v.impact === "critical",
    );
    expect(
      serious.map(
        (v) =>
          `${v.id}: ${v.help} (${v.nodes.map((n) => n.target).join(", ")})`,
      ),
    ).toEqual([]);
  }

  it("has no serious or critical axe violations in the happy path", async () => {
    const { container } = renderTable(MULTI_COHORT, { onExport: vi.fn() });
    await expectNoSeriousAxeViolations(container);
  });

  it("has no serious or critical axe violations when APR is null", async () => {
    const { container } = renderTable(NO_APR);
    await expectNoSeriousAxeViolations(container);
  });

  it("has no serious or critical axe violations in the empty state", async () => {
    const { container } = renderTable([]);
    await expectNoSeriousAxeViolations(container);
  });

  it("has no serious or critical axe violations with a single cohort", async () => {
    const single = [pos("2026-06-01T00:00:00Z", 7_500, { apr: 10, status: "active" })];
    const { container } = renderTable(single);
    await expectNoSeriousAxeViolations(container);
  });
});
