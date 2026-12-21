/**
 * Minimal HTML/markdown sanitiser for user-visible text fields such as
 * changelog entries. It strips all HTML tags and decodes common entities
 * so that neither injected markup nor scripts can reach the DOM.
 *
 * This is intentionally a whitelist-free, zero-dependency approach: we
 * treat changelog content as plain text only. If you need to render safe
 * rich-text in the future, replace this with a vetted library such as
 * `DOMPurify` and configure an explicit allowlist.
 */

/** HTML entities that are safe to decode for display. */
const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

/**
 * Strip all HTML / XML tags and decode a safe subset of HTML entities.
 * Returns plain text suitable for rendering in a React text node.
 */
export function stripHtml(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, "")
    .replace(/&[a-z#0-9]+;/gi, (entity) => ENTITIES[entity] ?? entity);
}

/**
 * Sanitise a changelog entry.
 *
 * - Removes all HTML tags (prevents XSS via injected `<script>` / event attrs).
 * - Strips common markdown link syntax `[text](url)` down to just `text`.
 * - Strips image syntax `![alt](url)`.
 * - Collapses consecutive whitespace to a single space.
 */
export function sanitizeChangelogEntry(raw: string): string {
  return stripHtml(raw)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1") // ![alt](url) → alt
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")  // [text](url) → text
    .replace(/\s+/g, " ")
    .trim();
}
