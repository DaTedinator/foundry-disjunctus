import {
  FACTION_CATEGORY_LABELS,
  SHIP_UPGRADE_TYPE_LABELS,
  normalizeFactionCategory,
  type ShipUpgradeType,
} from "../data/constants.js";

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
      return typeof doc.system.slug === "string" ? doc.system.slug : "";
    }
    if (doc.type === "zone") {
      const location = typeof doc.system.location === "string" ? doc.system.location.trim() : "";
      const slug = typeof doc.system.slug === "string" ? doc.system.slug.trim() : "";
      return location || slug;
    }
    if (doc.type === "faction") {
      const tier = typeof doc.system.tier === "number" ? doc.system.tier : 1;
      const cat = FACTION_CATEGORY_LABELS[normalizeFactionCategory(doc.system.category)];
      return `Tier ${tier} · ${cat}`;
    }
    if (doc.type === "crew") {
      const shipName = typeof doc.system.shipName === "string" ? doc.system.shipName.trim() : "";
      const tier = typeof doc.system.tier === "number" ? doc.system.tier : 0;
      return shipName || `Tier ${tier}`;
    }
    return "";
  }

  if (doc.type === "ability" || doc.type === "skill") {
    return typeof doc.system.rarity === "string" ? doc.system.rarity : "";
  }

  if (doc.type === "upgrade") {
    const boxes = typeof doc.system.boxes === "number" ? doc.system.boxes : 1;
    const boxText = boxes === 1 ? "1 box" : `${boxes} boxes`;
    if (doc.system.scope === "zone") {
      return `Zone · ${boxText}`;
    }
    const rawType = typeof doc.system.upgradeType === "string" ? doc.system.upgradeType : "upgrade";
    const typeLabel = SHIP_UPGRADE_TYPE_LABELS[rawType as ShipUpgradeType] ?? "Upgrade";
    return `${typeLabel} · ${boxText}`;
  }

  if (doc.type === "gear") {
    const load = typeof doc.system.load === "number" ? doc.system.load : 1;
    const rarity = typeof doc.system.rarity === "string" ? doc.system.rarity : "";
    return rarity ? `Load ${load} · ${rarity}` : `Load ${load}`;
  }

  return "";
}
