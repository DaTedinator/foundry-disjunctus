import { SYSTEM_ID, type ClockCategory } from "../data/constants.js";
import { getWorldStringSetting } from "../logging/settings.js";
import { resolveFolderSegments } from "../logic/folders.js";

export const ENSURE_AUTO_SORT_FOLDER_QUERY = `${SYSTEM_ID}.ensureAutoSortFolder` as const;

/**
 * Walk `segments` in `game.folders` without creating any folders.
 *
 * @param segments - Ordered folder names from root to leaf.
 * @param type - Foundry folder document type (`"Actor"` or `"Item"`).
 * @returns Leaf `Folder.id` when every segment exists, or `null` if any segment is missing.
 */
export function findExistingFolderPath(
  segments: readonly string[],
  type: "Actor" | "Item",
): string | null {
  if (segments.length === 0) return null;

  let parentId: string | null = null;
  for (const raw of segments) {
    const name = raw.trim();
    if (!name) continue;

    const existing = game.folders.find(
      (f) => f.type === type && f.name === name && (f.folder?.id ?? null) === parentId,
    );
    if (!existing) return null;
    parentId = existing.id;
  }

  return parentId;
}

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

/**
 * Resolve or create an Actor auto-sort folder path for `ownerActor`, executing directly
 * for GMs or reusing an existing path / delegating folder creation via GM query for Players.
 *
 * @param params - Owner Actor, resolved folder segments, folder flags, and auto-sort kind.
 * @returns Leaf `Folder.id`, or `null` when unsorted, empty, or GM is offline.
 */
export async function ensureAutoSortFolderForActor(params: {
  readonly ownerActor: Actor;
  readonly segments: readonly string[];
  readonly flags: Record<string, unknown>;
  readonly kind: "clock" | "contact";
  readonly category?: ClockCategory;
}): Promise<string | null> {
  if (params.segments.length === 0) return null;

  if (game.user?.isGM === true) {
    return ensureFolderPath(params.segments, "Actor", params.flags);
  }

  const existingId = findExistingFolderPath(params.segments, "Actor");
  if (existingId) return existingId;

  const canQuery = game.user?.hasPermission ? game.user.hasPermission("QUERY_USER") : true;
  const activeGm = game.users?.activeGM;
  if (!canQuery || !activeGm?.query) {
    ui.notifications.warn("An active GM must be logged in to create auto-sort folders; creating unsorted.");
    return null;
  }

  try {
    const res = await activeGm.query(ENSURE_AUTO_SORT_FOLDER_QUERY, {
      ownerUuid: params.ownerActor.uuid,
      kind: params.kind,
      ...(params.category ? { category: params.category } : {}),
    });
    return typeof res === "string" && res.trim() ? res.trim() : null;
  } catch (err) {
    console.warn("Disjunctus | Auto-sort folder GM query failed:", err);
    ui.notifications.warn("An active GM must be logged in to create auto-sort folders; creating unsorted.");
    return null;
  }
}

/**
 * Resolve and create the destination Folder ID for a Contact created from `ownerActor`
 * when `autoSortContacts` is enabled, delegating folder creation via GM query for non-GMs.
 *
 * @param ownerActor - Owning Character Actor creating a linked Contact.
 * @returns Destination Folder ID, or `null` when unsorted/disabled.
 */
export async function resolveAutoContactFolder(ownerActor?: Actor | null): Promise<string | null> {
  if (!ownerActor || ownerActor.type !== "character" || ownerActor.system.autoSortContacts !== true) {
    return null;
  }
  const template = getWorldStringSetting("defaultContactFolder") || "@name Contacts";
  const segments = resolveFolderSegments(template, ownerActor);
  return ensureAutoSortFolderForActor({
    ownerActor,
    segments,
    flags: { disjunctus: { tab: "people", subtab: "npcs" } },
    kind: "contact",
  });
}
