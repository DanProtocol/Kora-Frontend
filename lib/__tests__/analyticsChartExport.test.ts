/**
 * Per-chart analytics PNG/CSV export helpers — Issue #1196.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANALYTICS_CHART_COLUMNS,
  analyticsChartExportFilename,
  getAnalyticsChartCsvRows,
  getAnalyticsChartElementId,
  type AnalyticsChartExportData,
} from "@/lib/analyticsChartExport";
import { exportChartPng } from "@/lib/export";

const html2canvasMock = vi.hoisted(() => vi.fn());
vi.mock("html2canvas", () => ({ default: html2canvasMock }));

const sampleData: AnalyticsChartExportData = {
  portfolio: [
    { month: "2026-01", value: 100 },
    { month: "2026-02", value: 150 },
  ],
  yieldData: [{ month: "2026-01", yield: 4.2 }],
  risk: [
    { name: "AAA", value: 60, color: "#22c55e" },
    { name: "BB", value: 40, color: "#f59e0b" },
  ],
  monthly: [{ month: "2026-01", return: 1.5 }],
};

describe("analytics chart export helpers", () => {
  it("maps each chart series onto its CSV columns", () => {
    expect(ANALYTICS_CHART_COLUMNS.portfolio).toEqual(["month", "value"]);
    expect(ANALYTICS_CHART_COLUMNS.yield).toEqual(["month", "yield"]);
    expect(ANALYTICS_CHART_COLUMNS.risk).toEqual(["riskTier", "allocation"]);
    expect(ANALYTICS_CHART_COLUMNS.monthly).toEqual(["month", "return"]);

    expect(getAnalyticsChartCsvRows("portfolio", sampleData)).toEqual([
      { month: "2026-01", value: 100 },
      { month: "2026-02", value: 150 },
    ]);
    expect(getAnalyticsChartCsvRows("yield", sampleData)).toEqual([
      { month: "2026-01", yield: 4.2 },
    ]);
    expect(getAnalyticsChartCsvRows("risk", sampleData)).toEqual([
      { riskTier: "AAA", allocation: 60 },
      { riskTier: "BB", allocation: 40 },
    ]);
    expect(getAnalyticsChartCsvRows("monthly", sampleData)).toEqual([
      { month: "2026-01", return: 1.5 },
    ]);
  });

  it("builds stable DOM ids and dated filenames", () => {
    expect(getAnalyticsChartElementId("portfolio")).toBe("analytics-chart-portfolio");
    expect(getAnalyticsChartElementId("yield")).toBe("analytics-chart-yield");
    expect(getAnalyticsChartElementId("risk")).toBe("analytics-chart-risk");
    expect(getAnalyticsChartElementId("monthly")).toBe("analytics-chart-monthly");

    const now = new Date("2026-12-17T08:30:00Z");
    expect(analyticsChartExportFilename("portfolio", "csv", now)).toBe(
      "kora-analytics-portfolio-2026-12-17.csv"
    );
    expect(analyticsChartExportFilename("monthly", "png", now)).toBe(
      "kora-analytics-monthly-2026-12-17.png"
    );
  });
});

describe("exportChartPng", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    html2canvasMock.mockReset();
    document.body.innerHTML = "";
  });

  it("returns false without throwing when the chart element is missing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(exportChartPng("missing-chart", "chart.png")).resolves.toBe(false);
    expect(warn).toHaveBeenCalled();
    expect(html2canvasMock).not.toHaveBeenCalled();
  });

  it("downloads the captured canvas as a PNG", async () => {
    const element = document.createElement("div");
    element.id = "analytics-chart-portfolio";
    document.body.appendChild(element);

    html2canvasMock.mockResolvedValue({
      toDataURL: () => "data:image/png;base64,AAAA",
    });
    let downloadedName = "";
    let downloadedHref = "";
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        downloadedName = this.download;
        downloadedHref = this.href;
      });

    await expect(
      exportChartPng("analytics-chart-portfolio", "kora-analytics-portfolio-2026-12-17")
    ).resolves.toBe(true);
    expect(html2canvasMock).toHaveBeenCalledWith(element, expect.objectContaining({ scale: 2 }));
    expect(click).toHaveBeenCalledTimes(1);
    expect(downloadedName).toBe("kora-analytics-portfolio-2026-12-17.png");
    expect(downloadedHref).toBe("data:image/png;base64,AAAA");
    expect(document.querySelector("a")).toBeNull();
  });

  it("returns false when capture fails", async () => {
    const element = document.createElement("div");
    element.id = "analytics-chart-risk";
    document.body.appendChild(element);
    html2canvasMock.mockRejectedValue(new Error("capture failed"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(exportChartPng("analytics-chart-risk", "chart.png")).resolves.toBe(false);
  });
});
