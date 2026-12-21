/**
 * POST /api/upload normalizes the client filename before forwarding it to
 * Pinata (metadata name + multipart filename) and VirusTotal (#1329).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { CSRF_COOKIE, CSRF_HEADER } from "@/lib/csrf";

const WALLET = "GABC1234567890TESTADDRESS";

/**
 * Multipart PDF upload with the given client filename. jsdom's FormData/File
 * can't round-trip through undici's multipart parser, so the parsed form is
 * stubbed on the request.
 */
function pdfRequest(filename: string) {
  const csrf = crypto.randomUUID();
  const req = new NextRequest("http://localhost/api/upload", {
    method: "POST",
    headers: new Headers({
      "content-type": "multipart/form-data; boundary=x",
      cookie: `${CSRF_COOKIE}=${csrf}`,
      [CSRF_HEADER]: csrf,
      authorization: "Bearer mock_upload_token",
    }),
    body: "",
  });
  const bytes = Buffer.from("%PDF-1.4 test");
  const file = {
    name: filename,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
  const fields: Record<string, unknown> = { file, walletAddress: WALLET };
  Object.defineProperty(req, "formData", { value: async () => ({ get: (k: string) => fields[k] ?? null }) });
  return req;
}

let fetchMock: ReturnType<typeof vi.fn>;

function formSentTo(fragment: string): FormData {
  const call = fetchMock.mock.calls.find(([url]) => String(url).includes(fragment));
  return call![1].body as FormData;
}

async function forwardedNames(filename: string) {
  const { POST } = await import("../route");
  const res = await POST(pdfRequest(filename));
  expect(res.status).toBe(200);
  const form = formSentTo("pinFileToIPFS");
  return {
    metadataName: JSON.parse(String(form.get("pinataMetadata"))).name as string,
    fileName: (form.get("file") as File).name,
  };
}

describe("POST /api/upload filename normalization (#1329)", () => {
  beforeEach(() => {
    vi.resetModules();
    (global as any).__resetIpRateLimit?.();
    fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ IpfsHash: "QmCid" }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps an ordinary name unchanged", async () => {
    expect(await forwardedNames("invoice-2024.pdf")).toEqual({
      metadataName: "invoice-2024.pdf",
      fileName: "invoice-2024.pdf",
    });
  });

  it.each([
    ["../../etc/passwd", "passwd.pdf"],
    ["..\\..\\windows\\evil.pdf", "evil.pdf"],
    ["/abs/path/report.pdf", "report.pdf"],
    ["..", "upload.pdf"],
  ])("strips path segments from %j", async (input, expected) => {
    expect((await forwardedNames(input)).metadataName).toBe(expected);
  });

  it.each([
    ["inv\u0000oice.pdf", "invoice.pdf"],
    ["inv\noice\r\n.pdf", "invoice.pdf"],
    ["a\u0007b\u001bc.pdf", "abc.pdf"],
    ["<script>x</script>bill.pdf", "xbill.pdf"],
  ])("strips control characters and markup from %j", async (input, expected) => {
    expect((await forwardedNames(input)).metadataName).toBe(expected);
  });

  it.each([
    ["", "upload.pdf"],
    ["   ", "upload.pdf"],
    ["\u0000\n", "upload.pdf"],
    [".pdf", "upload.pdf"],
  ])("falls back to upload.pdf for %j", async (input, expected) => {
    expect((await forwardedNames(input)).metadataName).toBe(expected);
  });

  it.each([
    ["invoice", "invoice.pdf"],
    ["invoice.exe", "invoice.exe.pdf"],
    ["INVOICE.PDF", "INVOICE.pdf"],
  ])("forces a single .pdf suffix for %j", async (input, expected) => {
    expect((await forwardedNames(input)).metadataName).toBe(expected);
  });

  it("preserves Unicode names", async () => {
    expect((await forwardedNames("factura-ñandú-請求書-🧾.pdf")).metadataName).toBe("factura-ñandú-請求書-🧾.pdf");
  });

  it("truncates very long names instead of rejecting them", async () => {
    const { metadataName } = await forwardedNames(`${"é".repeat(500)}.pdf`);
    expect(Array.from(metadataName)).toHaveLength(100);
    expect(metadataName.endsWith(".pdf")).toBe(true);
  });

  it("sends the normalized name to VirusTotal", async () => {
    const orig = process.env.VIRUSTOTAL_API_KEY;
    process.env.VIRUSTOTAL_API_KEY = "vt-key";
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/files")) return new Response(JSON.stringify({ data: { id: "a1" } }), { status: 200 });
      if (url.includes("/analyses/"))
        return new Response(JSON.stringify({ data: { attributes: { status: "completed", stats: {} } } }), { status: 200 });
      return new Response(JSON.stringify({ IpfsHash: "QmCid" }), { status: 200 });
    });
    try {
      await forwardedNames("../x\nname.pdf");
      const vtFile = formSentTo("virustotal.com/api/v3/files").get("file") as File;
      expect(vtFile.name).toBe("xname.pdf");
    } finally {
      process.env.VIRUSTOTAL_API_KEY = orig;
    }
  });
});
