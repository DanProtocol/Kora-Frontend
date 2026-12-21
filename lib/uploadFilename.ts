import { sanitizeInput } from "@/lib/security";

export const MAX_UPLOAD_FILENAME_LENGTH = 100;

/**
 * Normalize a client-supplied PDF filename before it is sent to VirusTotal and
 * stored as Pinata metadata (`POST /api/upload`): strip markup and control
 * characters (sanitizeInput), keep the last path segment only, cap the length
 * by code point (so Unicode is preserved) and force a single `.pdf` suffix.
 * Empty results fall back to `upload.pdf`.
 */
export function normalizeUploadFilename(raw: string | null | undefined): string {
  const lastSegment = sanitizeInput(raw).split(/[\\/]/).pop() ?? "";
  const stem = lastSegment.replace(/\.pdf$/i, "").replace(/^[.\s]+|[.\s]+$/g, "");
  const capped = Array.from(stem)
    .slice(0, MAX_UPLOAD_FILENAME_LENGTH - ".pdf".length)
    .join("")
    .trim();
  return `${capped || "upload"}.pdf`;
}
