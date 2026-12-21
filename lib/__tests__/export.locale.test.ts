/**
 * Locale-aware CSV export — Issue #1179.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  buildSmeInvoiceCsvRows,
  buildCsv,
  csvDelimiterForLocale,
  exportCsv,
  exportInvoiceCalendarIcs,
  formatCsvDate,
  formatCsvNumber,
} from "@/lib/export";
import type { Invoice } from "@/types/invoice";

describe("csvDelimiterForLocale", () => {
  it("uses ',' for dot-decimal locales and ';' for comma-decimal locales", () => {
    expect(csvDelimiterForLocale("en")).toBe(",");
    expect(csvDelimiterForLocale("es")).toBe(";");
    expect(csvDelimiterForLocale("pt-BR")).toBe(";");
  });

  it("falls back to ',' when the locale is missing or invalid", () => {
    expect(csvDelimiterForLocale(undefined)).toBe(",");
    expect(csvDelimiterForLocale("not a locale!!")).toBe(",");
  });
});

describe("formatCsvNumber", () => {
  it("formats with the locale decimal separator and no grouping", () => {
    expect(formatCsvNumber("1234.5", "en")).toBe("1234.5");
    expect(formatCsvNumber("1234.5", "pt-BR")).toBe("1234,5");
    expect(formatCsvNumber(0.0000001, "es")).toBe("0,0000001");
  });

  it("passes malformed and empty values through instead of producing NaN", () => {
    expect(formatCsvNumber("abc", "en")).toBe("abc");
    expect(formatCsvNumber(undefined, "en")).toBe("");
    expect(formatCsvNumber("", "en")).toBe("");
  });
});

describe("formatCsvDate", () => {
  it("returns a non-empty localized string for a valid date", () => {
    const value = formatCsvDate("2026-11-24T10:00:00Z", "pt-BR");
    expect(value).toContain("2026");
    expect(value).toMatch(/24\/11\/2026/);
  });

  it("returns '' for invalid dates", () => {
    expect(formatCsvDate("not-a-date", "en")).toBe("");
  });
});

describe("buildCsv", () => {
  it("uses the locale delimiter and localized header labels", () => {
    const csv = buildCsv([{ amount: "1234,5", asset: "USDC" }], ["amount", "asset"], {
      locale: "es",
      headerLabels: { amount: "Importe", asset: "Activo" },
    });
    expect(csv).toBe("Importe;Activo\n1234,5;USDC");
  });

  it("quotes cells containing the delimiter, quotes, or newlines", () => {
    const csv = buildCsv([{ d: 'a;b "c"\nd' }], ["d"], { delimiter: ";" });
    expect(csv).toBe('d\n"a;b ""c""\nd"');
  });

  it.each(["=1+1", "+SUM(1,2)", "-CMD|/C calc", "@SUM(A1:A2)", "\t=1+1", "\r=1+1"])(
    "neutralizes formula-leading cell %j",
    (value) => {
      expect(buildCsv([{ value }], ["value"])).toContain(`'${value}`);
    }
  );

  it("neutralizes formula-leading headers and keeps numeric values parseable", () => {
    expect(buildCsv([{ amount: -12.5 }], ["=amount"])).toBe("'=amount\n-12.5");
    expect(
      buildCsv([{ amount: formatCsvNumber(-12.5, "pt-BR") }], ["amount"], {
        locale: "pt-BR",
      })
    ).toBe("amount\n-12,5");
  });

  it("returns '' for empty data without headers", () => {
    expect(buildCsv([], undefined)).toBe("");
  });
});

describe("buildSmeInvoiceCsvRows", () => {
  const invoice = (
    debtorPrivacy: Invoice["debtorPrivacy"],
    debtorName = "Secret Debtor Ltd"
  ): Invoice => ({
    id: "invoice-1",
    tokenId: "1",
    contractAddress: "contract",
    ipfsCid: "cid",
    metadata: {
      invoiceNumber: "INV-1",
      issuerName: "Issuer",
      issuerAddress: "Address",
      debtorName,
      debtorAddress: "Private Road",
      amount: 1250,
      currency: "USDC",
      issueDate: "2026-01-01",
      dueDate: "2026-02-01",
      description: "Invoice",
      jurisdiction: "KE",
      category: "technology",
      documentHash: "hash",
      documentUrl: "url",
    },
    terms: {
      discountRate: 0.05,
      apr: 12,
      financingAmount: 1000,
      minInvestment: 10,
      maxInvestment: 1000,
      tenor: 30,
      repaymentDate: "2026-02-01",
    },
    funding: {
      totalRaised: 0,
      targetAmount: 1000,
      fundingProgress: 0,
      investorCount: 0,
      remainingCapacity: 1000,
    },
    riskTier: "A",
    riskScore: 20,
    debtorPrivacy,
    status: "listed",
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
    ownerAddress: "owner",
  });

  it("masks anonymized debtors while retaining the display name for partial privacy", () => {
    const rows = buildSmeInvoiceCsvRows([
      invoice("anonymized"),
      invoice("partial", 'Secret, "Debtor" Ltd'),
    ]);
    expect(rows[0].debtorName).toBe("Technology Company (Kenya)");
    expect(rows[0].debtorName).not.toContain("Secret Debtor Ltd");
    expect(rows[1].debtorName).toBe('Secret, "Debtor" Ltd');
    expect(buildCsv([rows[1]], ["debtorName"])).toBe('debtorName\n"Secret, ""Debtor"" Ltd"');
  });
});

describe("exportCsv", () => {
  afterEach(() => vi.restoreAllMocks());

  it("does not create a download for empty data", () => {
    const createObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    exportCsv([], "empty");
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("prefixes a UTF-8 BOM when a locale is given", async () => {
    let blob: Blob | undefined;
    Object.assign(URL, {
      createObjectURL: vi.fn((b: Blob) => {
        blob = b;
        return "blob:x";
      }),
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    exportCsv([{ a: "ç" }], "file", ["a"], { locale: "pt-BR" });
    // jsdom's Blob has no arrayBuffer(); FileReader is supported.
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(blob!);
    });
    const bytes = new Uint8Array(buffer);
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
  });
});

describe("exportInvoiceCalendarIcs", () => {
  it("does not include debtor identity in the generated calendar description", async () => {
    let blob: Blob | undefined;
    Object.assign(URL, {
      createObjectURL: vi.fn((value: Blob) => {
        blob = value;
        return "blob:calendar";
      }),
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    exportInvoiceCalendarIcs({
      id: "invoice-1",
      metadata: {
        invoiceNumber: "INV-1",
        debtorName: "Secret Debtor Ltd",
        amount: 1250,
        currency: "USDC",
      },
      terms: { repaymentDate: "2026-02-01T00:00:00Z", apr: 12 },
    });

    const text = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob!);
    });
    expect(text).toContain("DESCRIPTION:Repayment due for invoice INV-1.");
    expect(text).not.toContain("Secret Debtor Ltd");
  });
});
