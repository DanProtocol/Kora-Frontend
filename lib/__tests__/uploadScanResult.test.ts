import { describe, it, expect } from "vitest";
import { getUploadErrorMessageKey, parseUploadRejection } from "@/lib/uploadScanResult";
import en from "@/messages/en.json";

describe("parseUploadRejection (#1328)", () => {
  it("detects a scan rejection by code", () => {
    const rejection = parseUploadRejection({ error: "File rejected by security scan", code: "scan_failed" });
    expect(rejection.rejected).toBe(true);
    expect(rejection.reason).toMatch(/security scan/i);
    expect(rejection.stats).toBeUndefined();
  });

  it("ignores the legacy message-text format without a code", () => {
    expect(parseUploadRejection({ error: 'Virus scan failed: {"malicious":2}' }).rejected).toBe(false);
  });

  it.each([undefined, null, {}, { code: "upstream_error" }, { code: "rate_limited", error: "x" }])(
    "is not a rejection for %j",
    (body) => {
      expect(parseUploadRejection(body as never)).toEqual({ rejected: false, reason: "" });
    }
  );
});

describe("getUploadErrorMessageKey (#1328)", () => {
  it("maps codes to existing createInvoice i18n keys", () => {
    const errors = (en as any).createInvoice.upload.errors;
    for (const code of ["file_too_large", "invalid_file", "scan_failed"]) {
      const key = getUploadErrorMessageKey(code);
      expect(key).toMatch(/^upload\.errors\./);
      expect(errors[key!.split(".").pop()!]).toBeTruthy();
    }
  });

  it("returns undefined for codes without a dedicated message", () => {
    expect(getUploadErrorMessageKey("upstream_error")).toBeUndefined();
    expect(getUploadErrorMessageKey("nope")).toBeUndefined();
    expect(getUploadErrorMessageKey(undefined)).toBeUndefined();
  });
});
