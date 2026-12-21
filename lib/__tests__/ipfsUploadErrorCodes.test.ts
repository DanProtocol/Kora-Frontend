import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { uploadInvoicePDF, UploadError, VirusScanRejectionError } from "../ipfs";

vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_IPFS_GATEWAY: "https://gateway.pinata.cloud/ipfs" } }));
vi.mock("@/lib/csrfClient", () => ({ getCsrfToken: async () => "csrf-test-token" }));

function stubXhr(status: number, body: unknown) {
  const xhr: any = {
    open: vi.fn(),
    setRequestHeader: vi.fn(),
    upload: { onprogress: null },
    status,
    statusText: "Err",
    responseText: JSON.stringify(body),
    send: vi.fn(function (this: any) {
      this.onload();
    }),
  };
  vi.stubGlobal("XMLHttpRequest", vi.fn(() => xhr));
  return xhr;
}

const file = new File(["%PDF-1.4"], "invoice.pdf", { type: "application/pdf" });

describe("uploadInvoicePDF error codes (#1328)", () => {
  beforeEach(() => vi.stubGlobal("fetch", vi.fn()));
  afterEach(() => vi.unstubAllGlobals());

  it("throws VirusScanRejectionError for code scan_failed", async () => {
    stubXhr(400, { error: "File rejected by security scan", code: "scan_failed", requestId: "r1" });
    await expect(uploadInvoicePDF(file, "GADDRESS")).rejects.toBeInstanceOf(VirusScanRejectionError);
  });

  it("exposes the server code and requestId on UploadError", async () => {
    stubXhr(429, { error: "Rate limit exceeded", code: "rate_limited", requestId: "req-42" });
    const err = await uploadInvoicePDF(file, "GADDRESS").catch((e) => e);
    expect(err).toBeInstanceOf(UploadError);
    expect(err.code).toBe("rate_limited");
    expect(err.requestId).toBe("req-42");
  });

  it("leaves code undefined when the server sent none", async () => {
    stubXhr(400, { error: "Bad" });
    const err = await uploadInvoicePDF(file, "GADDRESS").catch((e) => e);
    expect(err).toBeInstanceOf(UploadError);
    expect(err.code).toBeUndefined();
  });
});
