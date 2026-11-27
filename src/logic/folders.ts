/**
 * Optional clock category template context used by `@clock.type` and `@clock.subtype`.
 */
export interface FolderTemplateClockContext {
  readonly type: string;
  readonly subtype?: string;
}

/**
 * Data context supported by `resolveFolderSegments`.
 */
export interface FolderTemplateContext {
  readonly name: string;
  readonly system: Record<string, unknown>;
  readonly clock?: FolderTemplateClockContext;
}

/**
 * Resolve Foundry `@`-prefixed data-path variables (e.g., `@name`, `@system.alias`,
 * `@clock.type`, `@clock.subtype`) inside a `/`-separated folder path template,
 * and split into clean folder segments.
 *
 * @param template - Folder path template (e.g., `"@name/@clock.type"` or `"PCs/@system.alias/Clocks"`).
 * @param dataContext - Actor-like object containing `name`, `system`, and optional `clock`.
 * @returns Array of non-empty folder segment names (at most 3 levels deep).
 */
export function resolveFolderSegments(
  template: string,
  dataContext: FolderTemplateContext,
): string[] {
  const replaced = template.replace(/@([a-zA-Z0-9_.]+)/g, (_match, path: string) => {
    if (path === "name") return dataContext.name;
    const val = foundry.utils.getProperty(dataContext, path);
    if (typeof val === "string" || typeof val === "number") {
      return String(val);
    }
    return "";
  });

  return replaced
    .split("/")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .slice(0, 3);
}
