/**
 * Canonical constants, discriminated unions, and rule tables for the Star Wars
 * Blades in the Dark / Deep Cuts Foundry V14 system.
 */

export const SYSTEM_ID = "disjunctus" as const;

export type AttributeKey = "insight" | "prowess" | "resolve";

export type InsightActionKey = "doctor" | "investigate" | "network" | "repair" | "slice";
export type ProwessActionKey = "hunt" | "pilot" | "prowl" | "skirmish" | "wreck";
export type ResolveActionKey = "clash" | "conceal" | "persuade" | "provoke" | "rush";
export type ActionKey = InsightActionKey | ProwessActionKey | ResolveActionKey;

export const ATTRIBUTE_KEYS: readonly AttributeKey[] = ["insight", "prowess", "resolve"] as const;

export const ATTRIBUTE_ACTIONS: Record<AttributeKey, readonly ActionKey[]> = {
  insight: ["doctor", "investigate", "network", "repair", "slice"],
  prowess: ["hunt", "pilot", "prowl", "skirmish", "wreck"],
  resolve: ["clash", "conceal", "persuade", "provoke", "rush"],
} as const;

export type Alignment = "light" | "dark" | "gray";

/**
 * Tradition-specific replacement labels for Insight, Prowess, and Resolve
 * prior to being reclaimed through Breaking Temptation.
 */
export const TRADITION_ATTRIBUTES: Record<Alignment, Record<AttributeKey, string>> = {
  dark: {
    insight: "Fear",
    prowess: "Anger",
    resolve: "Suffering",
  },
  light: {
    insight: "Loss",
    prowess: "Memory",
    resolve: "Regret",
  },
  gray: {
    insight: "Confusion",
    prowess: "Desperation",
    resolve: "Hopelessness",
  },
} as const;

export type TenetStatus = "intact" | "reinterpreted" | "rejected" | "replaced";
export type AbilityType = "base" | "actualization" | "veteran" | "upgrade" | "unique";
export type ForceDiscipline = "alter" | "control" | "sense" | "other";

/**
 * Canonical category options for standard class abilities (`forcePower: false`).
 */
export const ABILITY_CATEGORIES: readonly string[] = [
  "General",
  "Combat",
  "Social",
  "Stealth",
  "Tech",
  "Heritage",
  "Lightsaber Form",
  "Martial Arts",
  "Squad",
] as const;

/**
 * Strip trailing `"Abilities"` (including the vault folder typo `"Abillities"`)
 * so legacy world items normalize cleanly to canonical short category labels.
 *
 * @param raw - Raw ability category string.
 * @returns Normalized category label.
 */
export function normalizeAbilityCategory(raw: string): string {
  return raw.trim().replace(/\s+abill?ities$/i, "").trim();
}

/**
 * Canonical category (discipline) options for Force powers (`forcePower: true`).
 */
export const FORCE_POWER_CATEGORIES: readonly string[] = [
  "Alter",
  "Control",
  "Sense",
  "Other",
] as const;
export type LoadType = "discreet" | "conspicuous";
export type ClockType = "clock" | "track";
export type ClockCount = 1 | 2 | 3 | 4;
export type Standing = -1 | 0 | 1;

export const MAX_CLOCK_SEGMENTS = 12;

export type ClockCategory =
  | "mission-good"
  | "mission-bad"
  | "mission-other"
  | "faction"
  | "project"
  | "supply"
  | "npc"
  | "other";

export const CLOCK_CATEGORIES: readonly ClockCategory[] = [
  "mission-good",
  "mission-bad",
  "mission-other",
  "faction",
  "project",
  "supply",
  "npc",
  "other",
] as const;

export interface ClockCategoryDescriptor {
  readonly key: ClockCategory;
  readonly label: string;
  readonly shortLabel: string;
  readonly folderType: string;
  readonly folderSubtype: string;
  readonly group?: "Mission";
}

/**
 * Canonical clock type metadata controlling sheet labels, CSS color classes,
 * and folder auto-sorting variables (`@clock.type` and `@clock.subtype`).
 */
export const CLOCK_CATEGORY_META: Record<ClockCategory, ClockCategoryDescriptor> = {
  "mission-good": {
    key: "mission-good",
    label: "Mission — Good",
    shortLabel: "Good",
    folderType: "Mission",
    folderSubtype: "Good",
    group: "Mission",
  },
  "mission-bad": {
    key: "mission-bad",
    label: "Mission — Bad",
    shortLabel: "Bad",
    folderType: "Mission",
    folderSubtype: "Bad",
    group: "Mission",
  },
  "mission-other": {
    key: "mission-other",
    label: "Mission — Other",
    shortLabel: "Other",
    folderType: "Mission",
    folderSubtype: "Other",
    group: "Mission",
  },
  faction: {
    key: "faction",
    label: "Faction",
    shortLabel: "Faction",
    folderType: "Faction",
    folderSubtype: "",
  },
  project: {
    key: "project",
    label: "Project",
    shortLabel: "Project",
    folderType: "Project",
    folderSubtype: "",
  },
  supply: {
    key: "supply",
    label: "Supply",
    shortLabel: "Supply",
    folderType: "Supply",
    folderSubtype: "",
  },
  npc: {
    key: "npc",
    label: "NPC",
    shortLabel: "NPC",
    folderType: "NPC",
    folderSubtype: "",
  },
  other: {
    key: "other",
    label: "Other",
    shortLabel: "Other",
    folderType: "Other",
    folderSubtype: "",
  },
} as const;

/**
 * Normalize an arbitrary clock category string into a valid `ClockCategory`.
 *
 * @param raw - Candidate category string.
 * @returns Validated `ClockCategory` (defaults to `"other"`).
 */
export function normalizeClockCategory(raw: unknown): ClockCategory {
  if (typeof raw === "string" && (CLOCK_CATEGORIES as readonly string[]).includes(raw)) {
    return raw as ClockCategory;
  }
  return "other";
}

export type FlashbackTierKey = "obvious" | "minor" | "standard" | "significant";

/**
 * Stress costs for Flashback tiers.
 */
export const FLASHBACK_TIERS: ReadonlyArray<{
  readonly key: FlashbackTierKey;
  readonly label: string;
  readonly stressCost: number;
}> = [
  { key: "obvious", label: "Obvious (0 Stress)", stressCost: 0 },
  { key: "minor", label: "Minor (1 Stress)", stressCost: 1 },
  { key: "standard", label: "Standard (2 Stress)", stressCost: 2 },
  { key: "significant", label: "Significant (3 Stress)", stressCost: 3 },
] as const;

export const DEFAULT_XP_PER_LEVEL = 16;

export const DEFAULT_XP_TRIGGERS: readonly string[] = [
  "You addressed a tough challenge with your playbook, actions, or heritage.",
  "You expressed your beliefs, drives, heritage, or background.",
  "You struggled with issues from your vice or traumas during the session.",
] as const;

export type Rarity = "universal" | "common" | "uncommon" | "rare" | "unusual" | "unique" | "special" | "mythic";

export const BASE_MAX_STRESS = 6;
export const ACTUALIZED_STRESS_BONUS = 3;
export const MAX_TRAUMA = 4;

export const STANDARD_TRAUMA_CONDITIONS: readonly string[] = [
  "Cold",
  "Haunted",
  "Obsessed",
  "Paranoid",
  "Reckless",
  "Soft",
  "Unstable",
  "Vicious",
] as const;

/**
 * Determine whether an Item unlocks Force Sensitivity on a Player Character
 * (any `heritage`, Force Power `ability`, or Force Skill `skill`).
 *
 * @param item - Candidate Item document or payload.
 * @returns `true` if possessing this item makes the character Force-Sensitive.
 */
export function isForceUnlockingItem(item: {
  type?: string;
  system?: Record<string, unknown>;
}): boolean {
  if (item.type === "heritage") return true;
  if (item.type === "ability" && item.system?.forcePower === true) return true;
  if (item.type === "skill" && item.system?.forceSkill === true) return true;
  return false;
}

/**
 * Determine whether a persisted document UUID string (`Actor.<id>`, `<compendium>.<id>`,
 * or synthetic token UUID `Scene.<sId>.Token.<tId>.Actor.<id>`) refers to the target Actor.
 *
 * @param candidateUuid - Stored reference string (e.g., `c.actorUuid`).
 * @param actor - Target Actor document with `uuid` and `id`.
 * @returns `true` if `candidateUuid` references `actor`.
 */
export function matchesActorRef(
  candidateUuid: unknown,
  actor: { readonly uuid: string; readonly id: string },
): boolean {
  if (typeof candidateUuid !== "string") return false;
  const trimmed = candidateUuid.trim();
  if (!trimmed) return false;
  if (trimmed === actor.uuid) return true;
  if (actor.id && (trimmed === `Actor.${actor.id}` || trimmed.endsWith(`.Actor.${actor.id}`))) {
    return true;
  }
  return false;
}

export const FACTION_CATEGORIES = ["inquisitors", "isb", "criminal", "other"] as const;
export type FactionCategory = (typeof FACTION_CATEGORIES)[number];

/**
 * Display labels for Faction directory/sheet categories.
 */
export const FACTION_CATEGORY_LABELS: Record<FactionCategory, string> = {
  inquisitors: "Inquisitors",
  isb: "ISB",
  criminal: "Criminal",
  other: "Other",
} as const;

/**
 * Normalize an arbitrary Faction category string into a valid `FactionCategory`.
 *
 * @param raw - Candidate category string.
 * @returns Validated `FactionCategory` (defaults to `"other"`).
 */
export function normalizeFactionCategory(raw: unknown): FactionCategory {
  if (typeof raw === "string") {
    const lower = raw.trim().toLowerCase();
    if ((FACTION_CATEGORIES as readonly string[]).includes(lower)) {
      return lower as FactionCategory;
    }
  }
  return "other";
}

export const UPGRADE_SCOPES = ["ship", "zone"] as const;
export type UpgradeScope = (typeof UPGRADE_SCOPES)[number];

/**
 * Display labels for unified Upgrade scopes (`ship` or `zone`).
 */
export const UPGRADE_SCOPE_LABELS: Record<UpgradeScope, string> = {
  ship: "Ship Upgrade",
  zone: "Zone Upgrade",
} as const;

export const SHIP_UPGRADE_TYPES = ["upgrade", "system", "weapon", "room"] as const;
export type ShipUpgradeType = (typeof SHIP_UPGRADE_TYPES)[number];

/**
 * Display labels for Ship Upgrade subtypes.
 */
export const SHIP_UPGRADE_TYPE_LABELS: Record<ShipUpgradeType, string> = {
  upgrade: "Upgrade",
  system: "System",
  weapon: "Weapon",
  room: "Room",
} as const;

export const ZONE_UPGRADE_TYPES = ["base", "vehicle", "general"] as const;
export type ZoneUpgradeType = (typeof ZONE_UPGRADE_TYPES)[number];

/**
 * Display labels for Zone Upgrade subtypes.
 */
export const ZONE_UPGRADE_TYPE_LABELS: Record<ZoneUpgradeType, string> = {
  base: "Base",
  vehicle: "Vehicle",
  general: "General",
} as const;

export const ALL_UPGRADE_TYPES = [...SHIP_UPGRADE_TYPES, ...ZONE_UPGRADE_TYPES] as const;
export type UpgradeType = ShipUpgradeType | ZoneUpgradeType;

/**
 * Normalize an Upgrade subtype cleanly against its parent `scope` (`"ship"` or `"zone"`),
 * falling back to `"upgrade"` for ships and `"general"` for zones.
 *
 * @param scope - Upgrade scope (`"ship"` or `"zone"`).
 * @param raw - Candidate subtype string.
 * @returns Validated `UpgradeType` belonging to `scope`.
 */
export function normalizeUpgradeTypeForScope(scope: UpgradeScope, raw: unknown): UpgradeType {
  const cleaned = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (scope === "zone") {
    return (ZONE_UPGRADE_TYPES as readonly string[]).includes(cleaned)
      ? (cleaned as ZoneUpgradeType)
      : "general";
  }
  return (SHIP_UPGRADE_TYPES as readonly string[]).includes(cleaned)
    ? (cleaned as ShipUpgradeType)
    : "upgrade";
}

export const ZONE_MAX_HEAT = 8;
export const ZONE_MAX_REP = 6;

export const CREW_MAX_INFAMY = 4;
export const CREW_MIN_INFAMY_MOD = -4;
export const CREW_MAX_INFAMY_MOD = 4;

export const CREW_MAX_COIN = 4;
export const CREW_MAX_CRED = 4;
export const DEFAULT_CREW_XP_PER_LEVEL = 16;

/**
 * Default session XP triggers for Crew advancement.
 */
export const DEFAULT_CREW_XP_TRIGGERS: readonly string[] = [
  "Execute a successful mission.",
  "Contend with challenges above your current station.",
  "Bolster your crew's reputation or develop a new one.",
  "Express the goals, drives, inner conflict or nature of the crew.",
] as const;
