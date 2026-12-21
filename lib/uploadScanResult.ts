/**
 * Client-side helpers for /api/upload error responses.
 *
 * The route returns `{ error, code, requestId }` on failure, where `code` is a
 * stable `UploadErrorCode` and `error` is a generic message. Upstream detail
 * (VirusTotal stats, Pinata errors) is only logged server-side, so clients
 * must branch on `code`, never on the message text.
 */

/**
 * Stable error codes returned by /api/upload (app/api/upload/route.ts). Responses carry only the code, a
 * generic message and the requestId; upstream detail (Pinata/VirusTotal bodies,
 * token-validation reasons, scan stats) is logged with the requestId instead.
 */
export type UploadErrorCode =
  | "csrf_failed"
  | "unauthorized"
  | "rate_limited"
  | "not_configured"
  | "invalid_request"
  | "file_too_large"
  | "invalid_file"
  | "scan_failed"
  | "upstream_error"
  | "unsupported_media_type"
  | "server_error";

export interface UploadRejection {
  rejected: boolean;
  reason: string;
  stats?: Record<string, number>;
}

export interface UploadErrorBody {
  error?: string;
  code?: string;
  requestId?: string;
}

const SCAN_REJECTED_REASON = "This file failed our security scan and cannot be uploaded.";

/**
 * Detects a VirusTotal scan rejection from an upload API error body.
 */
export function parseUploadRejection(body: UploadErrorBody | null | undefined): UploadRejection {
  if (body?.code !== "scan_failed") {
    return { rejected: false, reason: "" };
  }
  return { rejected: true, reason: SCAN_REJECTED_REASON };
}

/**
 * Maps upload error codes to existing i18n keys under the `createInvoice`
 * namespace (`createInvoice.upload.errors.*` in messages/*.json). Codes without a dedicated message return undefined and
 * callers fall back to their generic upload-failure copy.
 */
const UPLOAD_ERROR_MESSAGE_KEYS: Partial<Record<UploadErrorCode, string>> = {
  file_too_large: "upload.errors.tooLarge",
  invalid_file: "upload.errors.invalidMagicBytes",
  scan_failed: "upload.errors.virusScanRejected",
};

export function getUploadErrorMessageKey(code: string | undefined): string | undefined {
  if (!code) return undefined;
  return UPLOAD_ERROR_MESSAGE_KEYS[code as UploadErrorCode];
}
