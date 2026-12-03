/**
 * Pure text escaping and label formatting utilities shared across sheets,
 * dialogs, and chat card renderers.
 */

/**
 * Escape HTML special characters (`&`, `<`, `>`, `"`, `'`) in untrusted or
 * user-supplied strings before interpolating into HTML templates or chat cards.
 *
 * @param raw - Raw plain-text string.
 * @returns HTML-safe string.
 */
export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Capitalize the first character of a label string.
 *
 * @param raw - Raw label string.
 * @returns String with an uppercase leading character (or `""` if empty).
 */
export function capitalizeLabel(raw: string): string {
  return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : "";
}

/**
 * Determine whether stored rich-text HTML is effectively empty (whitespace,
 * empty paragraphs `<p></p>`, `<br>`, or `&nbsp;`), while preserving embedded media.
 *
 * @param html - Raw or enriched HTML string.
 * @returns `true` if no visible text or media elements are present.
 */
export function isRichTextEmpty(html: string | null | undefined): boolean {
  if (!html) return true;
  if (/<(img|hr|svg|iframe|video|audio)\b/i.test(html)) return false;
  const text = html
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/\u00a0/g, " ")
    .trim();
  return text.length === 0;
}

/**
 * Determine whether a Document's portrait/icon path is empty or points to one of
 * Foundry's built-in `icons/svg/` default placeholders (e.g. `mystery-man.svg` or `item-bag.svg`).
 *
 * @param img - Document `img` field value.
 * @returns `true` if no custom image has been assigned.
 */
export function isDefaultDocumentImage(img: string | null | undefined): boolean {
  const trimmed = typeof img === "string" ? img.trim() : "";
  return trimmed.length === 0 || trimmed.startsWith("icons/svg/");
}
