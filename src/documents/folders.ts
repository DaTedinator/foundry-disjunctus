/**
 * Ensure a nested Foundry Folder path exists, creating any missing folders
 * along `segments` and optionally stamping `flags` on newly created folders.
 *
 * @param segments - Ordered folder names from root to leaf.
 * @param type - Foundry folder document type (`"Actor"` or `"Item"`).
 * @param flags - Optional `flags` object to set on newly created folders.
 * @returns Leaf `Folder.id`, or `null` if `segments` is empty or creation fails.
 */
export async function ensureFolderPath(
  segments: readonly string[],
  type: "Actor" | "Item",
  flags?: Record<string, unknown>,
): Promise<string | null> {
  if (segments.length === 0) return null;

  let parentId: string | null = null;
  for (const raw of segments) {
    const name = raw.trim();
    if (!name) continue;

    const existing = game.folders.find(
      (f) => f.type === type && f.name === name && (f.folder?.id ?? null) === parentId,
    );
    if (existing) {
      parentId = existing.id;
    } else {
      const created = await Folder.create({
        name,
        type,
        ...(parentId ? { folder: parentId } : {}),
        ...(flags ? { flags } : {}),
      });
      if (!created) return parentId;
      parentId = created.id;
    }
  }

  return parentId;
}
