import { openGenerateNpcDialog } from "../documents/npc-generator.js";
import { ClocksSidebarTab } from "./clocks-tab.js";
import { createNativeDirectoryTab, type SubtabDefinition } from "./tabbed-directory.js";

function hasTag(doc: Actor | Item, tag: string): boolean {
  const itemTags = Array.isArray(doc.system.itemTags) ? doc.system.itemTags : [];
  return itemTags.some((t) => typeof t === "string" && t.trim().toLowerCase() === tag);
}

/**
 * Subtab definitions for the **Factions** sidebar tab (`Crews` before `Factions`).
 */
export const FACTIONS_SUBTABS: readonly SubtabDefinition[] = [
  { key: "crews", label: "Crews", allowedTypes: ["crew"], matches: (doc) => doc.type === "crew" },
  { key: "factions", label: "Factions", allowedTypes: ["faction"], matches: (doc) => doc.type === "faction" },
];

/**
 * Subtab definitions for the **Gear** sidebar tab.
 */
export const GEAR_SUBTABS: readonly SubtabDefinition[] = [
  { key: "weapons", label: "Weapons", matches: (doc) => hasTag(doc, "weapon") },
  { key: "armor", label: "Armor", matches: (doc) => hasTag(doc, "armor") },
  { key: "tools", label: "Tools", matches: (doc) => hasTag(doc, "tool") },
  {
    key: "other",
    label: "Other",
    matches: (doc) => !hasTag(doc, "weapon") && !hasTag(doc, "armor") && !hasTag(doc, "tool"),
  },
  { key: "special", label: "Special", matches: (doc) => doc.system.rarity === "special" },
  { key: "all", label: "All", icon: "fa-solid fa-infinity", matches: () => true },
];

/**
 * Allowed document creation types per sidebar tab.
 */
export const TAB_ALLOWED_TYPES: Record<string, readonly string[]> = {
  people: ["character", "npc"],
  factions: ["faction", "crew"],
  zones: ["zone"],
  playbooks: ["class", "ability", "skill"],
  theForce: ["heritage", "ability", "skill"],
  upgrades: ["upgrade"],
  gear: ["gear"],
  clocks: ["clock"],
  actors: ["character", "npc", "faction", "crew", "zone"],
};

const PeopleTab = createNativeDirectoryTab({
  tabName: "people",
  documentType: "Actor",
  allowedCreateTypes: TAB_ALLOWED_TYPES.people ?? [],
  baseFilter: (doc) => doc.type === "character" || doc.type === "npc",
  getSubtabs: () => [
    //{ key: "all", label: "All", allowedTypes: ["character", "npc"], matches: () => true },
    { key: "pcs", label: "PCs", allowedTypes: ["character"], matches: (doc) => doc.type === "character" },
    { key: "npcs", label: "NPCs", allowedTypes: ["npc"], matches: (doc) => doc.type === "npc" },
  ],
  headerActions: [
    {
      id: "generate-npc",
      label: "Generate NPC",
      icon: "fa-solid fa-wand-magic-sparkles",
      tooltip: "Generate Star Wars NPC & Portrait Prompt (GM)",
      cssClass: "disjunctus-generate-npc-btn",
      gmOnly: true,
      onClick: () => openGenerateNpcDialog({ defaultIsContact: false }),
    },
  ],
});

const FactionsTab = createNativeDirectoryTab({
  tabName: "factions",
  documentType: "Actor",
  allowedCreateTypes: TAB_ALLOWED_TYPES.factions ?? [],
  baseFilter: (doc) => doc.type === "faction" || doc.type === "crew",
  getSubtabs: () => [...FACTIONS_SUBTABS],
});

const ZonesTab = createNativeDirectoryTab({
  tabName: "zones",
  documentType: "Actor",
  allowedCreateTypes: TAB_ALLOWED_TYPES.zones ?? [],
  baseFilter: (doc) => doc.type === "zone",
  getSubtabs: () => [],
});

const PlaybooksTab = createNativeDirectoryTab({
  tabName: "playbooks",
  documentType: "Item",
  allowedCreateTypes: TAB_ALLOWED_TYPES.playbooks ?? [],
  baseFilter: (doc) =>
    doc.type === "class" ||
    (doc.type === "ability" && doc.system.forcePower !== true) ||
    (doc.type === "skill" && doc.system.forceSkill !== true),
  getSubtabs: () => [
    { key: "classes", label: "Classes", allowedTypes: ["class"], matches: (doc) => doc.type === "class" },
    {
      key: "abilities",
      label: "Abilities",
      allowedTypes: ["ability"],
      matches: (doc) =>
        doc.type === "ability" && doc.system.forcePower !== true && doc.system.crewAbility !== true,
    },
    {
      key: "crewAbilities",
      label: "Crew Abilities",
      allowedTypes: ["ability"],
      matches: (doc) => doc.type === "ability" && doc.system.crewAbility === true,
    },
    {
      key: "skills",
      label: "Skills",
      allowedTypes: ["skill"],
      matches: (doc) => doc.type === "skill" && doc.system.forceSkill !== true,
    },
  ],
});

const TheForceTab = createNativeDirectoryTab({
  tabName: "theForce",
  documentType: "Item",
  allowedCreateTypes: TAB_ALLOWED_TYPES.theForce ?? [],
  baseFilter: (doc) =>
    doc.type === "heritage" ||
    (doc.type === "ability" && doc.system.forcePower === true && doc.system.crewAbility !== true) ||
    (doc.type === "skill" && doc.system.forceSkill === true),
  getSubtabs: () => [
    { key: "heritages", label: "Heritages", allowedTypes: ["heritage"], matches: (doc) => doc.type === "heritage" },
    {
      key: "forcePowers",
      label: "Force Powers",
      allowedTypes: ["ability"],
      matches: (doc) =>
        doc.type === "ability" && doc.system.forcePower === true && doc.system.crewAbility !== true,
    },
    {
      key: "minorPowers",
      label: "Force Skills",
      allowedTypes: ["skill"],
      matches: (doc) => doc.type === "skill" && doc.system.forceSkill === true,
    },
  ],
});

const UpgradesTab = createNativeDirectoryTab({
  tabName: "upgrades",
  documentType: "Item",
  allowedCreateTypes: TAB_ALLOWED_TYPES.upgrades ?? [],
  baseFilter: (doc) => doc.type === "upgrade",
  getSubtabs: () => [
    {
      key: "ship",
      label: "Ship",
      allowedTypes: ["upgrade"],
      matches: (doc) => doc.system.scope !== "zone",
    },
    {
      key: "zone",
      label: "Zone",
      allowedTypes: ["upgrade"],
      matches: (doc) => doc.system.scope === "zone",
    },
  ],
});

const GearTab = createNativeDirectoryTab({
  tabName: "gear",
  documentType: "Item",
  allowedCreateTypes: TAB_ALLOWED_TYPES.gear ?? [],
  baseFilter: (doc) => doc.type === "gear",
  getSubtabs: () => [...GEAR_SUBTABS],
});

/**
 * Custom Disjunctus sidebar tab registrations for `CONFIG.ui` and `Sidebar.TABS`.
 */
export const DISJUNCTUS_SIDEBAR_TABS: ReadonlyArray<{
  readonly key: string;
  readonly uiClass: unknown;
  readonly tooltip: string;
  readonly icon: string;
}> = [
  { key: "people", uiClass: PeopleTab, tooltip: "People", icon: "fa-solid fa-users" },
  { key: "factions", uiClass: FactionsTab, tooltip: "Factions", icon: "fa-solid fa-flag" },
  { key: "zones", uiClass: ZonesTab, tooltip: "Zones", icon: "fa-solid fa-globe" },
  { key: "playbooks", uiClass: PlaybooksTab, tooltip: "Playbooks", icon: "fa-solid fa-book-open" },
  { key: "theForce", uiClass: TheForceTab, tooltip: "The Force", icon: "fa-solid fa-jedi" },
  { key: "upgrades", uiClass: UpgradesTab, tooltip: "Upgrades", icon: "fa-solid fa-screwdriver-wrench" },
  { key: "gear", uiClass: GearTab, tooltip: "Gear", icon: "fa-solid fa-suitcase" },
  { key: "clocks", uiClass: ClocksSidebarTab, tooltip: "Clocks", icon: "fa-solid fa-clock" },
];

/**
 * Explicit display order for Foundry sidebar tabs; any extra/module tabs not listed
 * here are preserved at the bottom before Foundry's Collapse/Expand toggle.
 */
export const SIDEBAR_TAB_ORDER: readonly string[] = [
  "chat",
  "scenes",
  "people",
  "factions",
  "zones",
  "clocks",
  "playbooks",
  "gear",
  "theForce",
  "upgrades",
  "journal",
  "tables",
  "macros",
  "compendium",
  "settings",
] as const;
