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
