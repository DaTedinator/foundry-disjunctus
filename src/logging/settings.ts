import { DEFAULT_XP_PER_LEVEL, SYSTEM_ID } from "../data/constants.js";
import { syncFontsFromSettings } from "../documents/fonts.js";
import { normalizePendingEvents, type PendingEvent } from "../logic/events.js";
import { DEFAULT_FONT_SELECTION, getFontSettingChoices } from "../logic/fonts.js";

/**
 * Categories of character sheet edits that can be individually toggled
 * in Foundry's System Settings for the chat change log.
 */
export type LogCategory =
  | "stress"
  | "trauma"
  | "harm"
  | "armor"
  | "edge"
  | "pips"
  | "gear"
  | "tenets"
  | "clocks"
  | "contacts"
  | "coinStash"
  | "downtime"
  | "xp"
  | "crew"
  | "crewFactionStatus";

const LOG_SETTING_META: ReadonlyArray<{ readonly key: LogCategory; readonly label: string; readonly defaultVal: boolean }> = [
  { key: "stress", label: "Log Stress & Temptation Changes", defaultVal: true },
  { key: "trauma", label: "Log Trauma Changes", defaultVal: true },
  { key: "harm", label: "Log Harm Changes", defaultVal: true },
  { key: "armor", label: "Log Armor Changes", defaultVal: true },
  { key: "edge", label: "Log Edge Changes", defaultVal: true },
  { key: "pips", label: "Log Action & Attribute Pip Changes", defaultVal: true },
  { key: "gear", label: "Log Gear & Load Changes", defaultVal: true },
  { key: "tenets", label: "Log Heritage Tenet Changes", defaultVal: true },
  { key: "clocks", label: "Log Linked Clock Changes", defaultVal: true },
  { key: "contacts", label: "Log Contact & Standing Changes", defaultVal: true },
  { key: "coinStash", label: "Log Coin & Stash Changes", defaultVal: true },
  { key: "downtime", label: "Log Downtime Actions & Flashbacks", defaultVal: true },
  { key: "xp", label: "Log XP Triggers, Invokes & Leveling", defaultVal: true },
  { key: "crew", label: "Log Crew & Zone Changes", defaultVal: true },
  { key: "crewFactionStatus", label: "Log Crew–Faction Status Changes", defaultVal: true },
];

/**
 * Register all Disjunctus world settings, ordered cleanly by section for
 * Foundry's System Settings dialog (Folders & Permissions, Progression, Chat Change Log).
 */
export function registerSystemSettings(): void {
  // 1. Folders & Permissions
  game.settings.register(SYSTEM_ID, "defaultClockFolder", {
    name: "Default Auto-Sorted Clock Folder",
    hint: "Folder path used when automatic clock sorting is enabled (supports @name, @system.alias, @clock.type, @clock.subtype).",
    scope: "world",
    config: true,
    type: String,
    default: "@name/@clock.type",
  });

  game.settings.register(SYSTEM_ID, "defaultContactFolder", {
    name: "Default Auto-Sorted Contact Folder",
    hint: "Folder path used when automatic contact sorting is enabled (supports @name, @system.alias).",
    scope: "world",
    config: true,
    type: String,
    default: "@name Contacts",
  });

  game.settings.register(SYSTEM_ID, "restrictPlayerClocks", {
    name: "Restrict Player Clock Creation",
    hint: "If enabled, only the GM can create new Clocks from the Clocks tab or Character sheets.",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
  });

  game.settings.register(SYSTEM_ID, "restrictPlayerContacts", {
    name: "Restrict Player Contact Creation",
    hint: "If enabled, only the GM can create new NPC Contacts from Character sheets.",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
  });

  game.settings.register(SYSTEM_ID, "disableTokenAnimationsAndRuler", {
    name: "Disable Token Animations & Drag Rulers",
    hint: "Snaps tokens immediately on drag/move without sliding animations or distance tracker overlays.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });

  // 2. Progression
  game.settings.register(SYSTEM_ID, "xpPerLevel", {
    name: "XP Required Per Level",
    hint: "Amount of XP spent when Training a new level (default 16).",
    scope: "world",
    config: true,
    type: Number,
    default: DEFAULT_XP_PER_LEVEL,
  });

  // 2b. Typography (World Display, HUD Label, & Body Fonts)
  game.settings.register(SYSTEM_ID, "fontTitle", {
    name: "Title / Display Font",
    hint: "Font used for character names, tabletop status card titles, and major sheet headers. Run game.disjunctus.openFontPicker() for a live previewer.",
    scope: "world",
    config: true,
    type: String,
    choices: getFontSettingChoices("title"),
    default: DEFAULT_FONT_SELECTION.title,
    onChange: () => {
      void syncFontsFromSettings();
    },
  });

  game.settings.register(SYSTEM_ID, "fontLabel", {
    name: "HUD Label & Tag Font",
    hint: "Font used for tactical tags, counters, STRESS/HARM/TIER labels, and mono badges.",
    scope: "world",
    config: true,
    type: String,
    choices: getFontSettingChoices("label"),
    default: DEFAULT_FONT_SELECTION.label,
    onChange: () => {
      void syncFontsFromSettings();
    },
  });

  game.settings.register(SYSTEM_ID, "fontBody", {
    name: "Body & Subtitle Font",
    hint: "Font used for subtitles, species/slug metadata, descriptions, and sheet body text.",
    scope: "world",
    config: true,
    type: String,
    choices: getFontSettingChoices("body"),
    default: DEFAULT_FONT_SELECTION.body,
    onChange: () => {
      void syncFontsFromSettings();
    },
  });

  // 3. Chat Change Log
  for (const item of LOG_SETTING_META) {
    game.settings.register(SYSTEM_ID, `log.${item.key}`, {
      name: item.label,
      scope: "world",
      config: true,
      type: Boolean,
      default: item.defaultVal,
    });
  }

  // 4. Hidden System State (GM Event Inbox & Migrations)
  game.settings.register(SYSTEM_ID, "gmPendingEvents", {
    name: "GM Pending Events",
    scope: "world",
    config: false,
    type: Array,
    default: [],
  });

  game.settings.register(SYSTEM_ID, "migrationVersion", {
    name: "System Migration Version",
    scope: "world",
    config: false,
    type: Number,
    default: 0,
  });
}

/**
 * Check whether a given change-log category is enabled in world settings.
 *
 * @param category - Change-log category key.
 * @returns `true` if logging is enabled for this category.
 */
export function isLogCategoryEnabled(category: LogCategory): boolean {
  try {
    return game.settings.get(SYSTEM_ID, `log.${category}`) === true;
  } catch {
    return true;
  }
}

/**
 * Read a world boolean setting safely.
 *
 * @param key - Setting key under `disjunctus`.
 * @returns Boolean setting value (`false` if unset).
 */
export function getWorldBooleanSetting(key: string): boolean {
  try {
    return game.settings.get(SYSTEM_ID, key) === true;
  } catch {
    return false;
  }
}

/**
 * Read a world string setting safely.
 *
 * @param key - Setting key under `disjunctus`.
 * @returns Trimmed string setting value.
 */
export function getWorldStringSetting(key: string): string {
  try {
    const val = game.settings.get(SYSTEM_ID, key);
    return typeof val === "string" ? val.trim() : "";
  } catch {
    return "";
  }
}

/**
 * Read a world numeric setting safely.
 *
 * @param key - Setting key under `disjunctus`.
 * @param fallback - Value returned when unset or non-numeric.
 * @returns Finite numeric setting value.
 */
export function getWorldNumberSetting(key: string, fallback: number): number {
  try {
    const val = game.settings.get(SYSTEM_ID, key);
    return typeof val === "number" && Number.isFinite(val) && val > 0 ? val : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Read the GM's hidden pending events inbox stored in the `gmPendingEvents` world setting.
 *
 * @returns Normalized list of pending GM events.
 */
export function getGmPendingEvents(): PendingEvent[] {
  try {
    return normalizePendingEvents(game.settings.get(SYSTEM_ID, "gmPendingEvents"));
  } catch {
    return [];
  }
}

/**
 * Persist the GM's pending events inbox into the `gmPendingEvents` world setting.
 *
 * @param events - Updated pending events array.
 */
export async function setGmPendingEvents(events: readonly PendingEvent[]): Promise<void> {
  await game.settings.set(SYSTEM_ID, "gmPendingEvents", normalizePendingEvents(events));
}
