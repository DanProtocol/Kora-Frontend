/**
 * PDF Magic-Byte Validation
 *
 * Validates that a file's first five bytes match the "%PDF-" magic header (0x25, 0x50, 0x44, 0x46, 0x2D).
 * Uses `file.slice(0, 5)` to avoid reading large files into memory.
 *
 * Validation is progress-aware and cancellable: callers can pass an
 * `AbortSignal` and an `onProgress(percent)` callback so upload UIs can show a
 * progress bar and abort a slow read.
 */

export const PDF_MAGIC_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]); // "%PDF-"
export const PDF_MAGIC_STRING = "%PDF-";

export class InvalidPdfError extends Error {
  constructor(message = "Invalid PDF file: Missing %PDF- header") {
    super(message);
    this.name = "InvalidPdfError";
  }
}

/**
 * Machine-readable reason codes for file-input validation failures.
 * Consumers map these to localized messages via the i18n system.
 */
export type PdfValidationErrorCode = "empty" | "invalidType" | "invalidHeader";

export class PdfValidationError extends Error {
  readonly code: PdfValidationErrorCode;

  constructor(code: PdfValidationErrorCode, message?: string) {
    super(message ?? code);
    this.name = "PdfValidationError";
    this.code = code;
  }
}

/** Thrown when validation is cancelled through an AbortSignal. */
export class PdfValidationAbortedError extends Error {
  constructor(message = "PDF validation was cancelled") {
    super(message);
    this.name = "PdfValidationAbortedError";
  }
}

export interface PdfValidationOptions {
  /** Abort signal that cancels an in-flight validation read. */
  signal?: AbortSignal;
  /** Receives coarse progress updates from 0 to 100. */
  onProgress?: (percent: number) => void;
}

function reportProgress(options: PdfValidationOptions, percent: number): void {
  try {
    options.onProgress?.(percent);
  } catch {
    // Progress observers must never break validation.
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new PdfValidationAbortedError();
  }
}

/**
 * Race a promise against an abort signal. When aborted, rejects immediately
 * with PdfValidationAbortedError and cleans up the listener; the underlying
 * read (if any) is ignored when it settles later.
 */
function withAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new PdfValidationAbortedError());

  return new Promise<T>((resolve, reject) => {
    let settled = false;

    const cleanup = () => signal.removeEventListener("abort", onAbort);

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new PdfValidationAbortedError());
    };

    signal.addEventListener("abort", onAbort, { once: true });

    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      }
    );
  });
}

/**
 * Checks whether the given file starts with the %PDF- magic header.
 * Uses file.slice(0, 5) to stream only the first 5 bytes.
 * Returns true if valid, false otherwise (e.g. empty file, renamed binary, wrong header).
 *
 * When `options.signal` is aborted (before or during the read), rejects with
 * `PdfValidationAbortedError`. `options.onProgress` receives 0, 25, 75 and 100.
 */
export async function isValidPdfMagicBytes(
  file: File | Blob,
  options: PdfValidationOptions = {}
): Promise<boolean> {
  const { signal } = options;

  throwIfAborted(signal);
  reportProgress(options, 0);

  if (!file || typeof file.slice !== "function") {
    reportProgress(options, 100);
    return false;
  }

  if (file.size < 5) {
    reportProgress(options, 100);
    return false;
  }

  try {
    const slice = file.slice(0, 5);
    reportProgress(options, 25);

    const arrayBuffer = await withAbort(slice.arrayBuffer(), signal);
    throwIfAborted(signal);
    reportProgress(options, 75);

    const bytes = new Uint8Array(arrayBuffer);

    if (bytes.length < 5) {
      reportProgress(options, 100);
      return false;
    }

    for (let i = 0; i < 5; i++) {
      if (bytes[i] !== PDF_MAGIC_BYTES[i]) {
        reportProgress(options, 100);
        return false;
      }
    }

    reportProgress(options, 100);
    return true;
  } catch (error) {
    if (error instanceof PdfValidationAbortedError) {
      throw error;
    }
    if (signal?.aborted) {
      throw new PdfValidationAbortedError();
    }
    reportProgress(options, 100);
    return false;
  }
}

/**
 * Asserts that the given file starts with %PDF- magic bytes.
 * Throws InvalidPdfError if the header is invalid, empty, or unreadable.
 * Propagates `PdfValidationAbortedError` when cancelled via `options.signal`.
 */
export async function assertPdfMagicBytes(
  file: File | Blob,
  options: PdfValidationOptions = {}
): Promise<void> {
  const isValid = await isValidPdfMagicBytes(file, options);
  if (!isValid) {
    throw new InvalidPdfError("Selected file is not a valid PDF document (missing %PDF- header)");
  }
}

/**
 * Validates an invoice attachment file and returns a machine-readable error code
 * (or null when valid). Distinguishes empty files, wrong MIME/extension, and
 * files that fail the %PDF- magic-byte check so the UI can show a clear,
 * localized message for each case.
 */
export async function validateInvoiceAttachment(
  file: File | Blob | null | undefined,
  options: PdfValidationOptions = {}
): Promise<PdfValidationErrorCode | null> {
  const { signal } = options;

  throwIfAborted(signal);
  reportProgress(options, 0);

  if (!file || file.size === 0) {
    reportProgress(options, 100);
    return "empty";
  }

  const name = typeof (file as File).name === "string" ? (file as File).name : "";
  const type = typeof file.type === "string" ? file.type : "";
  const hasPdfExtension = /\.pdf$/i.test(name);
  const hasPdfMime = type === "application/pdf";

  if (!hasPdfExtension && !hasPdfMime) {
    reportProgress(options, 100);
    return "invalidType";
  }

  reportProgress(options, 25);

  const validHeader = await isValidPdfMagicBytes(file, {
    signal,
    onProgress: (percent) => reportProgress(options, 25 + Math.round(percent * 0.75)),
  });
  if (!validHeader) {
    reportProgress(options, 100);
    return "invalidHeader";
  }

  reportProgress(options, 100);
  return null;
}

/**
 * Asserts that an invoice attachment is a valid, non-empty PDF.
 * Throws PdfValidationError with a specific code for empty, wrong-type,
 * or invalid-header files. Propagates `PdfValidationAbortedError` when
 * cancelled via `options.signal`.
 */
export async function assertValidInvoiceAttachment(
  file: File | Blob | null | undefined,
  options: PdfValidationOptions = {}
): Promise<void> {
  const code = await validateInvoiceAttachment(file, options);
  if (code) {
    throw new PdfValidationError(code);
  }
}
