import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import AnalyticsCharts from "../AnalyticsCharts";

const TRANSLATIONS: Record<string, string> = {
  "charts.titles.portfolio": "Portfolio Value",
  "charts.titles.yield": "Cumulative Yield",
  "charts.titles.risk": "Risk Allocation",
  "charts.titles.monthly": "Monthly Returns",
  "charts.titles.allocation": "Allocation",
  "charts.titles.benchmark": "Benchmark",
  "charts.series.value": "Value",
  "charts.series.yield": "Yield",
  "charts.series.allocation": "Allocation",
  "charts.series.return": "Return",
  "charts.series.portfolio": "Portfolio",
  "charts.loading": "Loading chart…",
  "charts.exporting": "Exporting…",
  "charts.empty.portfolio": "No portfolio data",
  "charts.empty.yield": "No yield data",
  "charts.empty.risk": "No risk data",
  "charts.empty.monthly": "No monthly data",
  "charts.empty.benchmark": "No benchmark data",
  "a11y.exportChartGroup": "Export {chart}",
  "a11y.exportChartCsv": "Export {chart} as CSV",
  "a11y.exportChartPng": "Export {chart} as PNG",
  "chartA11y.segment": "{name}: {value}",
};

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) => {
    const template = TRANSLATIONS[key] ?? key;
    if (!values) return template;
    return template.replace(/\{(\w+)\}/g, (_m, name: string) =>
      name in values ? String(values[name]) : `{${name}}`
    );
  },
}));

vi.mock("next/dynamic", () => ({
  default: () =>
    function MockChartPrimitives({ kind }: { kind: string }) {
      return <div data-testid={`chart-primitive-${kind}`} />;
    },
}));

vi.mock("framer-motion", () => ({
  motion: {
    div: ({ children, ...rest }: React.HTMLAttributes<HTMLDivElement>) => (
      <div {...rest}>{children}</div>
    ),
  },
  useReducedMotion: () => true,
}));

vi.mock("@/hooks/useFormatters", () => ({
  useFormatters: () => ({
    formatCurrency: (v: number) => `$${v}`,
    formatPercentage: (v: number) => `${v}%`,
    formatMonth: (v: string) => v,
  }),
}));

const BASE_PROPS = {
  portfolio: [
    { month: "Jan", value: 10000 },
    { month: "Feb", value: 12000 },
  ],
  yieldData: [{ month: "Jan", yield: 150 }],
  risk: [{ name: "A", value: 100, color: "#22c55e" }],
  monthly: [{ month: "Jan", return: 1.5 }],
};

describe("AnalyticsCharts export actions (#1193)", () => {
  it("hides export buttons when no export handlers are passed", () => {
    render(<AnalyticsCharts {...BASE_PROPS} />);
    expect(screen.queryByTestId("analytics-chart-export-csv-portfolio")).not.toBeInTheDocument();
    expect(screen.queryByTestId("analytics-chart-export-png-portfolio")).not.toBeInTheDocument();
  });

  it("renders CSV and PNG buttons, attaches capture ids, and calls handlers on click", async () => {
    const onExportCsv = vi.fn();
    const onExportPng = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <AnalyticsCharts
        {...BASE_PROPS}
        onExportCsv={onExportCsv}
        onExportPng={onExportPng}
      />
    );

    expect(container.querySelector("#analytics-chart-portfolio")).toBeInTheDocument();
    expect(container.querySelector("#analytics-chart-yield")).toBeInTheDocument();
    expect(container.querySelector("#analytics-chart-risk")).toBeInTheDocument();
    expect(container.querySelector("#analytics-chart-monthly")).toBeInTheDocument();

    await userEvent.click(screen.getByTestId("analytics-chart-export-csv-portfolio"));
    expect(onExportCsv).toHaveBeenCalledWith("portfolio");

    await userEvent.click(screen.getByTestId("analytics-chart-export-png-risk"));
    expect(onExportPng).toHaveBeenCalledWith("risk");
  });

  it("disables export buttons when loading or when chart series is empty", () => {
    const { rerender } = render(
      <AnalyticsCharts
        {...BASE_PROPS}
        isLoading
        onExportCsv={vi.fn()}
        onExportPng={vi.fn()}
      />
    );
    expect(screen.getByTestId("analytics-chart-export-csv-portfolio")).toBeDisabled();
    expect(screen.getByTestId("analytics-chart-export-png-portfolio")).toBeDisabled();

    rerender(
      <AnalyticsCharts
        portfolio={[]}
        yieldData={[]}
        risk={[]}
        monthly={[]}
        onExportCsv={vi.fn()}
        onExportPng={vi.fn()}
      />
    );
    expect(screen.getByTestId("analytics-chart-export-csv-yield")).toBeDisabled();
    expect(screen.getByTestId("analytics-chart-export-png-yield")).toBeDisabled();
  });

  it("shows exporting state with aria-busy while PNG export is pending and recovers on rejection", async () => {
    let rejectExport: ((reason?: unknown) => void) | undefined;
    const onExportPng = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectExport = reject;
        })
    );

    render(<AnalyticsCharts {...BASE_PROPS} onExportPng={onExportPng} />);
    const pngBtn = screen.getByTestId("analytics-chart-export-png-portfolio");

    await userEvent.click(pngBtn);
    await waitFor(() => {
      expect(pngBtn).toBeDisabled();
      expect(pngBtn).toHaveAttribute("aria-busy", "true");
      expect(pngBtn).toHaveTextContent("Exporting…");
    });

    rejectExport?.(new Error("canvas failed"));

    await waitFor(() => {
      expect(pngBtn).not.toBeDisabled();
      expect(pngBtn).not.toHaveAttribute("aria-busy");
      expect(pngBtn).toHaveTextContent("PNG");
    });
  });
});
