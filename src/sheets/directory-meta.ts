import {
  FACTION_CATEGORY_LABELS,
  SHIP_UPGRADE_TYPE_LABELS,
  ZONE_UPGRADE_TYPE_LABELS,
} from "../data/constants.js";
import {
  getAbilitySystem,
  getCrewSystem,
  getFactionSystem,
  getGearSystem,
  getNpcSystem,
  getSkillSystem,
  getUpgradeSystem,
  getZoneSystem,
} from "../types/system.js";

/**
 * Isolated helper for subtle, right-aligned metadata displayed in sidebar
 * directory tabs. Return `""` (or remove the call in `tabbed-directory.ts`)
 * to disable without affecting tab structure.
 *
 * @param doc - World Actor or Item document.
 * @returns Subtle metadata string, or `""` if none.
 */
export function getDirectoryEntryMeta(doc: Actor | Item): string {
  if ("items" in doc) {
    if (doc.type === "character") {
      const cls = doc.items.contents.find((i) => i.type === "class")?.name;
      const her = doc.items.contents.find((i) => i.type === "heritage")?.name;
      return [cls, her].filter(Boolean).join(" / ");
    }
    if (doc.type === "npc") {
      return getNpcSystem(doc).slug;
    }
    if (doc.type === "zone") {
      const zSys = getZoneSystem(doc);
      return zSys.location.trim() || zSys.slug.trim();
    }
    if (doc.type === "faction") {
      const fSys = getFactionSystem(doc);
      return `Tier ${fSys.tier} · ${FACTION_CATEGORY_LABELS[fSys.category]}`;
    }
    if (doc.type === "crew") {
      const cSys = getCrewSystem(doc);
      return cSys.shipName.trim() || `Tier ${cSys.tier}`;
    }
    return "";
  }

  if (doc.type === "ability") {
    return getAbilitySystem(doc).rarity;
  }

  if (doc.type === "skill") {
    return getSkillSystem(doc).rarity;
  }

  if (doc.type === "upgrade") {
    const upSys = getUpgradeSystem(doc);
    if (upSys.scope === "zone") {
      const label =
        ZONE_UPGRADE_TYPE_LABELS[upSys.upgradeType as keyof typeof ZONE_UPGRADE_TYPE_LABELS] ??
        "General";
      return `Zone · ${label}`;
    }
    const label =
      SHIP_UPGRADE_TYPE_LABELS[upSys.upgradeType as keyof typeof SHIP_UPGRADE_TYPE_LABELS] ??
      "Upgrade";
    return label;
  }

  if (doc.type === "gear") {
    const gSys = getGearSystem(doc);
    const load = typeof doc.system.load === "number" ? gSys.load : 1;
    return gSys.rarity ? `Load ${load} · ${gSys.rarity}` : `Load ${load}`;
  }

  return "";
}

const DIRECTORY_TOP_LEVEL_KEYS = ["name", "img", "folder", "type"] as const;
const ACTOR_DIRECTORY_SYSTEM_KEYS = ["slug", "location", "tier", "category", "shipName", "isTutor"] as const;
const ITEM_DIRECTORY_SYSTEM_KEYS = [
  "rarity",
  "load",
  "unlocked",
  "scope",
  "upgradeType",
  "forcePower",
  "crewAbility",
  "forceSkill",
  "itemTags",
] as const;

function hasAnyChangedKey(
  changed: Record<string, unknown>,
  sys: Record<string, unknown> | null,
  keys: readonly string[],
): boolean {
  for (const key of keys) {
    if (key in changed) return true;
    if (`system.${key}` in changed) return true;
    if (sys && key in sys) return true;
  }
  return false;
}

/**
 * Determine whether an `updateActor` or `updateItem` delta affects any sidebar
 * directory entry text, subtab filter, or right-aligned metadata — avoiding costly
 * full directory re-renders on sheet-internal edits (Stress, Harm, Heat, Notes, etc.).
 *
 * @param doc - Updated Actor or Item document.
 * @param changed - Foundry diff payload supplied to `updateActor` / `updateItem`.
 * @returns `true` if custom sidebar directories need to re-render.
 */
export function shouldRefreshDirectoriesOnUpdate(doc: Actor | Item, changed: unknown): boolean {
  if (typeof changed !== "object" || changed === null) return false;
  const c = changed as Record<string, unknown>;
  const sys =
    typeof c.system === "object" && c.system !== null
      ? (c.system as Record<string, unknown>)
      : null;

  if ("items" in doc) {
    if (doc.type === "clock") return false;
    for (const key of DIRECTORY_TOP_LEVEL_KEYS) {
      if (key in c) return true;
    }
    return hasAnyChangedKey(c, sys, ACTOR_DIRECTORY_SYSTEM_KEYS);
  }

  if (doc.parent) {
    return (doc.type === "class" || doc.type === "heritage") && "name" in c;
  }

  for (const key of DIRECTORY_TOP_LEVEL_KEYS) {
    if (key in c) return true;
  }
  return hasAnyChangedKey(c, sys, ITEM_DIRECTORY_SYSTEM_KEYS);
}
