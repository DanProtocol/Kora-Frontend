import { describe, it, expect, vi } from "vitest";
import {
  isValidPdfMagicBytes,
  assertPdfMagicBytes,
  validateInvoiceAttachment,
  assertValidInvoiceAttachment,
  PdfValidationAbortedError,
  PdfValidationError,
  InvalidPdfError,
} from "@/lib/pdfValidation";

function pdfFile(name = "invoice.pdf"): File {
  return new File(["%PDF-1.4 sample content"], name, { type: "application/pdf" });
}

function neverResolvingFile(): Blob {
  return {
    size: 16,
    type: "application/pdf",
    slice: () => ({
      arrayBuffer: () => new Promise<ArrayBuffer>(() => {}),
    }),
  } as unknown as Blob;
}

describe("pdfValidation progress and cancellation (Issue #1203)", () => {
  it("reports progress from 0 to 100 for a valid PDF", async () => {
    const onProgress = vi.fn();

    await expect(isValidPdfMagicBytes(pdfFile(), { onProgress })).resolves.toBe(true);

    expect(onProgress.mock.calls.map(([percent]) => percent)).toEqual([0, 25, 75, 100]);
  });

  it("reports final progress for invalid headers and short files", async () => {
    const invalidProgress: number[] = [];
    const invalid = new File(["not a pdf"], "bad.pdf", { type: "application/pdf" });
    await expect(
      isValidPdfMagicBytes(invalid, { onProgress: (p) => invalidProgress.push(p) })
    ).resolves.toBe(false);
    expect(invalidProgress[0]).toBe(0);
    expect(invalidProgress.at(-1)).toBe(100);

    const shortProgress: number[] = [];
    const short = new File(["%PDF"], "short.pdf", { type: "application/pdf" });
    await expect(
      isValidPdfMagicBytes(short, { onProgress: (p) => shortProgress.push(p) })
    ).resolves.toBe(false);
    expect(shortProgress).toEqual([0, 100]);
  });

  it("is unaffected by a throwing progress callback", async () => {
    await expect(
      isValidPdfMagicBytes(pdfFile(), {
        onProgress: () => {
          throw new Error("observer failed");
        },
      })
    ).resolves.toBe(true);
  });

  it("rejects immediately with PdfValidationAbortedError when already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const onProgress = vi.fn();

    await expect(
      isValidPdfMagicBytes(pdfFile(), { signal: controller.signal, onProgress })
    ).rejects.toBeInstanceOf(PdfValidationAbortedError);
    expect(onProgress).not.toHaveBeenCalled();
  });

  it("aborts an in-flight read and rejects with PdfValidationAbortedError", async () => {
    const controller = new AbortController();
    const promise = isValidPdfMagicBytes(neverResolvingFile(), {
      signal: controller.signal,
      onProgress: () => {},
    });

    controller.abort();

    await expect(promise).rejects.toBeInstanceOf(PdfValidationAbortedError);
  });

  it("supports aborting through assertPdfMagicBytes", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      assertPdfMagicBytes(pdfFile(), { signal: controller.signal })
    ).rejects.toBeInstanceOf(PdfValidationAbortedError);
  });

  it("assertPdfMagicBytes still throws InvalidPdfError for bad headers", async () => {
    const bad = new File(["nope"], "bad.pdf", { type: "application/pdf" });
    await expect(assertPdfMagicBytes(bad)).rejects.toBeInstanceOf(InvalidPdfError);
  });

  describe("validateInvoiceAttachment", () => {
    it("returns null and reports monotonic progress for a valid PDF", async () => {
      const progress: number[] = [];
      const code = await validateInvoiceAttachment(pdfFile(), {
        onProgress: (p) => progress.push(p),
      });

      expect(code).toBeNull();
      expect(progress[0]).toBe(0);
      expect(progress.at(-1)).toBe(100);
      expect(progress).toEqual([...progress].sort((a, b) => a - b));
    });

    it("distinguishes empty, invalid type and invalid header", async () => {
      await expect(
        validateInvoiceAttachment(new File([], "empty.pdf", { type: "application/pdf" }))
      ).resolves.toBe("empty");
      await expect(validateInvoiceAttachment(null)).resolves.toBe("empty");
      await expect(
        validateInvoiceAttachment(
          new File(["hello"], "notes.txt", { type: "text/plain" })
        )
      ).resolves.toBe("invalidType");
      await expect(
        validateInvoiceAttachment(
          new File(["not a pdf"], "fake.pdf", { type: "application/pdf" })
        )
      ).resolves.toBe("invalidHeader");
    });

    it("honours abort before and during validation", async () => {
      const before = new AbortController();
      before.abort();
      await expect(
        validateInvoiceAttachment(pdfFile(), { signal: before.signal })
      ).rejects.toBeInstanceOf(PdfValidationAbortedError);

      const during = new AbortController();
      const promise = validateInvoiceAttachment(neverResolvingFile(), {
        signal: during.signal,
      });
      during.abort();
      await expect(promise).rejects.toBeInstanceOf(PdfValidationAbortedError);
    });

    it("assertValidInvoiceAttachment throws coded PdfValidationError", async () => {
      await expect(
        assertValidInvoiceAttachment(
          new File(["hello"], "notes.txt", { type: "text/plain" })
        )
      ).rejects.toMatchObject({ name: "PdfValidationError", code: "invalidType" });

      const abort = new AbortController();
      abort.abort();
      await expect(
        assertValidInvoiceAttachment(pdfFile(), { signal: abort.signal })
      ).rejects.toBeInstanceOf(PdfValidationAbortedError);

      await expect(assertValidInvoiceAttachment(pdfFile())).resolves.toBeUndefined();
    });
  });
});
