import {
  CLOCK_CATEGORY_META,
  type ClockCategory,
  type ClockCount,
} from "../data/constants.js";
import { getWorldBooleanSetting, getWorldStringSetting } from "../logging/settings.js";
import { advanceClockValue, clampClockSegments } from "../logic/clocks.js";
import { resolveFolderSegments } from "../logic/folders.js";
import type { DisjunctusActor } from "./actor.js";
import { ensureAutoSortFolderForActor } from "./folders.js";

/**
 * Advance or rewind a world `clock` Actor by `delta` segments.
 *
 * @param clockActor - World Actor with `type === "clock"`.
 * @param delta - Segment delta (`+1`, `-1`, etc.).
 */
export async function advanceWorldClock(clockActor: Actor, delta: number): Promise<void> {
  if (clockActor.type !== "clock") return;

  const value = typeof clockActor.system.value === "number" ? clockActor.system.value : 0;
  const max = clampClockSegments(typeof clockActor.system.max === "number" ? clockActor.system.max : 4);
  const rawCount = typeof clockActor.system.count === "number" ? clockActor.system.count : 1;
  const count = ([1, 2, 3, 4].includes(rawCount) ? rawCount : 1) as ClockCount;

  const nextValue = advanceClockValue({ value, max, count }, delta);
  await clockActor.update({ "system.value": nextValue });
}

/**
 * Resolve and create the destination Folder ID for a Clock of `category` when
 * created directly from an owning Character/NPC sheet with `autoSortClocks` enabled.
 * Returns `null` for sidebar-created clocks or when auto-sorting is disabled.
 *
 * @param category - Clock category key.
 * @param ownerActor - Owning Actor (Character or NPC), or omitted for standalone sidebar clocks.
 * @returns Destination Folder ID, or `null` when unsorted/disabled.
 */
export async function resolveAutoClockFolder(
  category: ClockCategory,
  ownerActor?: Actor | null,
): Promise<string | null> {
  if (!ownerActor || ownerActor.system.autoSortClocks !== true) {
    return null;
  }

  const template = getWorldStringSetting("defaultClockFolder") || "@name/@clock.type";
  const meta = CLOCK_CATEGORY_META[category];
  const segments = resolveFolderSegments(template, {
    name: ownerActor.name ?? "",
    system: ownerActor.system ?? {},
    clock: { type: meta.folderType, subtype: meta.folderSubtype },
  });
  if (segments.length === 0) return null;

  return ensureAutoSortFolderForActor({
    ownerActor,
    segments,
    flags: { disjunctus: { tab: "clocks" } },
    kind: "clock",
    category,
  });
}

/**
 * Create a new `clock` Actor with a given `ClockCategory`, sorted into the
 * configured folder path when auto-sorting is enabled, and optionally link it
 * to `ownerActor` (Character or NPC).
 *
 * @param category - Clock type/category (`"supply"`, `"project"`, `"npc"`, etc.).
 * @param ownerActor - Optional owning Character or NPC Actor to link the clock onto.
 * @param name - Optional initial clock name (defaults cleanly by category).
 * @returns Created `clock` Actor, or `undefined` if restricted/cancelled.
 */
export async function createCategorizedClock(
  category: ClockCategory,
  ownerActor?: DisjunctusActor | null,
  name?: string,
): Promise<Actor | undefined> {
  if (game.user?.isGM !== true && getWorldBooleanSetting("restrictPlayerClocks")) {
    ui.notifications.warn("Only the GM can create new Clocks.");
    return undefined;
  }

  const folderId = await resolveAutoClockFolder(category, ownerActor);
  const defaultName =
    name?.trim() ||
    (category === "project"
      ? "New Project"
      : category === "supply"
        ? "New Supply"
        : category === "npc"
          ? `${ownerActor?.name ?? "NPC"} Clock`
          : category === "faction"
            ? `${ownerActor?.name ?? "Faction"} Clock`
            : "New Clock");

  const defaultMax = category === "project" ? 8 : 4;

  const inheritOwnership =
    (ownerActor?.type === "character" || ownerActor?.type === "crew") && ownerActor.ownership
      ? { ownership: { ...ownerActor.ownership } }
      : {};

  const created = await Actor.create({
    name: defaultName,
    type: "clock",
    ...(folderId ? { folder: folderId } : {}),
    ...inheritOwnership,
    system: {
      value: 0,
      max: defaultMax,
      count: 1,
      type: "clock",
      category,
      description: "",
    },
  });

  if (created && ownerActor) {
    await ownerActor.linkClock(created.uuid);
  }
  return created;
}
