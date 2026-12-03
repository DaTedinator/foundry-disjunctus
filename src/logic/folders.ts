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

/**
 * Minimal folder descriptor required for recursive folder tree traversal.
 */
export interface FolderTreeNode {
  readonly id: string;
  readonly folder?: { readonly id: string } | null;
}

/**
 * Recursively collect `rootFolderId` and all descendant subfolder IDs in depth-first
 * parent-before-child order, guarded against cycles.
 *
 * @param rootFolderId - Starting Foundry Folder ID.
 * @param folders - All candidate Folder documents in the same collection.
 * @returns Ordered array of Folder IDs inside the subtree.
 */
export function collectFolderTreeIds(
  rootFolderId: string,
  folders: ReadonlyArray<FolderTreeNode>,
): string[] {
  const ordered: string[] = [];
  const visited = new Set<string>();

  const visit = (folderId: string): void => {
    if (!folderId || visited.has(folderId)) return;
    visited.add(folderId);
    ordered.push(folderId);
    for (const child of folders) {
      if (child.folder?.id === folderId) {
        visit(child.id);
      }
    }
  };

  visit(rootFolderId);
  return ordered;
}

/**
 * Collect all Documents belonging to `rootFolderId` or any of its descendant subfolders,
 * ordered by recursive folder tree traversal.
 *
 * @param rootFolderId - Dropped Foundry Folder ID.
 * @param folders - All candidate Folder documents in the same collection.
 * @param docs - Candidate Document records (`game.actors.contents` or `game.items.contents`).
 * @returns Array of Documents inside the folder subtree.
 */
export function collectDocumentsInFolderTree<T extends { readonly folder?: { readonly id: string } | null }>(
  rootFolderId: string,
  folders: ReadonlyArray<FolderTreeNode>,
  docs: ReadonlyArray<T>,
): T[] {
  const treeIds = collectFolderTreeIds(rootFolderId, folders);
  const out: T[] = [];
  for (const folderId of treeIds) {
    for (const doc of docs) {
      if (doc.folder?.id === folderId) {
        out.push(doc);
      }
    }
  }
  return out;
}
