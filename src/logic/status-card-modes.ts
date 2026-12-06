import { SYSTEM_ID } from "../data/constants.js";

const DISPLAY_NAME_NONE = 0;

/**
 * Legacy default Status Card grid ratio (`6×1`) preserved for backwards-compatible exports.
 */
export const STATUS_CARD_WIDTH = 6 as const;
export const STATUS_CARD_HEIGHT = 1 as const;

/**
 * Actor types that render a Tabletop Status Card display by default.
 */
export const STATUS_CARD_ACTOR_TYPES = ["character", "npc", "crew", "faction", "zone"] as const;
export type StatusCardActorType = (typeof STATUS_CARD_ACTOR_TYPES)[number];

/**
 * Display modes available on a Player Character token.
 */
export type CharacterCardMode = "full" | "compact" | "downtime" | "normal";

/**
 * Display modes available on a Faction token (`subfaction` requires a `parentUuid`).
 */
export type FactionCardMode = "default" | "subfaction" | "normal";

/**
 * Display modes available on NPC, Crew, and Zone tokens.
 */
export type StandardCardMode = "default" | "normal";

/**
 * Union of all Tabletop Status Card mode keys stored on `flags.disjunctus.cardMode`.
 */
export type TokenCardMode = CharacterCardMode | FactionCardMode | StandardCardMode;

/**
 * Clock label placement modes stored on `flags.disjunctus.clockDisplayMode`.
 * - `"under"`: Name rendered underneath the clock graphic within the token bounds (default).
 * - `"overlay"`: Name centered over the clock graphic inside a high-contrast dark pill.
 * - `"native"`: Standard Foundry nameplate below the token bounds.
 */
export type ClockDisplayMode = "under" | "overlay" | "native";

export interface TokenGridDimensions {
  readonly width: number;
  readonly height: number;
}

const CHARACTER_MODE_CYCLE: readonly CharacterCardMode[] = ["full", "compact", "downtime", "normal"];
const FACTION_SUB_MODE_CYCLE: readonly FactionCardMode[] = ["default", "subfaction", "normal"];
const STANDARD_MODE_CYCLE: readonly StandardCardMode[] = ["default", "normal"];
const CLOCK_MODE_CYCLE: readonly ClockDisplayMode[] = ["under", "overlay", "native"];

function getDisjunctusFlags(
  doc: { readonly flags?: Record<string, unknown> } | null | undefined,
): Record<string, unknown> | null {
  const sys = doc?.flags?.[SYSTEM_ID];
  return typeof sys === "object" && sys !== null ? (sys as Record<string, unknown>) : null;
}

/**
 * Determine whether `actorType` supports Tabletop Status Card rendering.
 *
 * @param actorType - Foundry Actor `type`.
 * @returns `true` for `character`, `npc`, `crew`, `faction`, and `zone`.
 */
export function supportsStatusCard(actorType: string): actorType is StatusCardActorType {
  return (STATUS_CARD_ACTOR_TYPES as readonly string[]).includes(actorType);
}

/**
 * Return the initial Status Card mode for a freshly placed token of `actorType`.
 *
 * @param actorType - Actor `type`.
 * @returns `"full"` for `character`, `"default"` for `npc`, `crew`, `faction`, and `zone`.
 */
export function getDefaultCardMode(actorType: string): TokenCardMode {
  return actorType === "character" ? "full" : "default";
}

/**
 * Return the grid `{ width, height }` dimensions for `(actorType, mode)`.
 *
 * @param actorType - Actor `type`.
 * @param mode - Active `TokenCardMode`.
 * @returns Grid dimensions `{ width, height }`.
 */
export function getStatusCardDimensions(actorType: string, mode: TokenCardMode): TokenGridDimensions {
  if (mode === "normal") return { width: 1, height: 1 };
  if (actorType === "character") {
    if (mode === "compact") return { width: 6, height: 1 };
    if (mode === "downtime") return { width: 5, height: 2 };
    return { width: 6, height: 2 };
  }
  if (actorType === "npc" || actorType === "zone") {
    return { width: 5, height: 1 };
  }
  return { width: 4, height: 1 };
}

/**
 * Resolve the effective `TokenCardMode` for a `TokenDocument` + Actor type,
 * gracefully mapping legacy `flags.disjunctus.statusCard` booleans and invalid
 * mode strings (e.g., `"subfaction"` when `hasParent` is false).
 *
 * @param tokenDoc - TokenDocument or flag carrier.
 * @param actorType - Linked Actor `type`.
 * @param hasParent - Whether a `faction` Actor currently has a non-empty `parentUuid`.
 * @returns Normalized `TokenCardMode`.
 */
export function getTokenCardMode(
  tokenDoc: { readonly flags?: Record<string, unknown> } | null | undefined,
  actorType: string,
  hasParent = false,
): TokenCardMode {
  const sysFlags = getDisjunctusFlags(tokenDoc);
  const rawMode = sysFlags?.cardMode;

  if (actorType === "character") {
    if (
      rawMode === "full" ||
      rawMode === "compact" ||
      rawMode === "downtime" ||
      rawMode === "normal"
    ) {
      return rawMode;
    }
    return sysFlags?.statusCard === false ? "normal" : "full";
  }

  if (actorType === "faction") {
    if (rawMode === "subfaction") return hasParent ? "subfaction" : "default";
    if (rawMode === "default" || rawMode === "normal") return rawMode;
    return sysFlags?.statusCard === false ? "normal" : "default";
  }

  if (rawMode === "default" || rawMode === "normal") return rawMode;
  return sysFlags?.statusCard === false ? "normal" : "default";
}

/**
 * Compute the next `TokenCardMode` when clicking the Token HUD display mode cycle button.
 *
 * - PC: `full → compact → downtime → normal → full`
 * - Faction (with parent): `default → subfaction → normal → default`
 * - NPC / Crew / Zone / root Faction: `default → normal → default`
 *
 * @param actorType - Actor `type`.
 * @param currentMode - Current `TokenCardMode`.
 * @param hasParent - Whether a `faction` Actor has a parent faction.
 * @returns Next `TokenCardMode`.
 */
export function getNextTokenCardMode(
  actorType: string,
  currentMode: TokenCardMode,
  hasParent = false,
): TokenCardMode {
  const cycle: readonly TokenCardMode[] =
    actorType === "character"
      ? CHARACTER_MODE_CYCLE
      : actorType === "faction" && hasParent
        ? FACTION_SUB_MODE_CYCLE
        : STANDARD_MODE_CYCLE;

  const idx = cycle.indexOf(currentMode);
  if (idx < 0) return cycle[0]!;
  return cycle[(idx + 1) % cycle.length]!;
}

/**
 * Human-readable display label for a `TokenCardMode`.
 *
 * @param actorType - Actor `type`.
 * @param mode - Token display mode.
 * @returns Concise mode label for tooltips and HUD buttons.
 */
export function getTokenCardModeLabel(actorType: string, mode: TokenCardMode): string {
  if (mode === "normal") return "Normal Token";
  if (actorType === "character") {
    if (mode === "compact") return "Compact (6×1)";
    if (mode === "downtime") return "Downtime (5×2)";
    return "Full (6×2)";
  }
  if (actorType === "faction" && mode === "subfaction") return "Subfaction (4×1)";
  const dims = getStatusCardDimensions(actorType, mode);
  return `Status Card (${dims.width}×${dims.height})`;
}

/**
 * Determine whether a `TokenDocument` is currently rendering a Tabletop Status Card overlay.
 *
 * @param tokenDoc - Foundry TokenDocument (or flag-bearing mock).
 * @returns `true` if `cardMode` is a non-`"normal"` mode or legacy `statusCard === true`.
 */
export function isTokenStatusCard(
  tokenDoc: { readonly flags?: Record<string, unknown> } | null | undefined,
): boolean {
  const sysFlags = getDisjunctusFlags(tokenDoc);
  if (!sysFlags) return false;
  if (typeof sysFlags.cardMode === "string") {
    return sysFlags.cardMode !== "normal";
  }
  return sysFlags.statusCard === true;
}

/**
 * Compute initial Status Card fields for newly created Actors (`prototypeToken.*`) or
 * newly dropped canvas Tokens when neither `flags.disjunctus.cardMode` nor `statusCard` is set.
 *
 * @param actorType - Actor `type`.
 * @param existingFlags - Existing `prototypeToken.flags` or `token.flags` object.
 * @param isPrototype - `true` to prefix keys with `prototypeToken.`.
 * @returns Patch record to merge on creation, or `null` when no default override applies.
 */
export function getDefaultStatusCardCreatePatch(
  actorType: string,
  existingFlags?: Record<string, unknown>,
  isPrototype = false,
): Record<string, unknown> | null {
  if (!supportsStatusCard(actorType)) return null;
  const sysFlags = getDisjunctusFlags(existingFlags ? { flags: existingFlags } : null);
  if (
    sysFlags &&
    (typeof sysFlags.cardMode === "string" || typeof sysFlags.statusCard === "boolean")
  ) {
    return null;
  }

  const defaultMode = getDefaultCardMode(actorType);
  const dims = getStatusCardDimensions(actorType, defaultMode);
  const prefix = isPrototype ? "prototypeToken." : "";
  return {
    [`${prefix}flags.${SYSTEM_ID}.statusCard`]: true,
    [`${prefix}flags.${SYSTEM_ID}.cardMode`]: defaultMode,
    [`${prefix}width`]: dims.width,
    [`${prefix}height`]: dims.height,
    [`${prefix}displayName`]: DISPLAY_NAME_NONE,
  };
}

/**
 * Read a Clock token's `clockDisplayMode` (`"under" | "overlay" | "native"`),
 * defaulting to `"under"`.
 *
 * @param tokenDoc - Clock TokenDocument or flag carrier.
 * @returns Normalized `ClockDisplayMode`.
 */
export function getTokenClockDisplayMode(
  tokenDoc: { readonly flags?: Record<string, unknown> } | null | undefined,
): ClockDisplayMode {
  const raw = getDisjunctusFlags(tokenDoc)?.clockDisplayMode;
  if (raw === "under" || raw === "overlay" || raw === "native") return raw;
  return "under";
}

/**
 * Return the next Clock label display mode in `under → overlay → native → under`.
 *
 * @param current - Current `ClockDisplayMode`.
 * @returns Next `ClockDisplayMode`.
 */
export function getNextClockDisplayMode(current: ClockDisplayMode): ClockDisplayMode {
  const idx = CLOCK_MODE_CYCLE.indexOf(current);
  return CLOCK_MODE_CYCLE[(idx + 1) % CLOCK_MODE_CYCLE.length]!;
}

/**
 * Human-readable label for a `ClockDisplayMode`.
 *
 * @param mode - Clock display mode.
 * @returns Concise label for HUD tooltips.
 */
export function getClockDisplayModeLabel(mode: ClockDisplayMode): string {
  switch (mode) {
    case "under":
      return "Name Inside (Under)";
    case "overlay":
      return "Name Overlay (Pill)";
    case "native":
      return "Name Below (Foundry)";
  }
}

/**
 * Read the Character Actor's persisted `flags.disjunctus.selectedTutorUuid`.
 *
 * @param actor - Character Actor or flag carrier.
 * @returns Trimmed Tutor Actor UUID string, or `""` for "No tutor".
 */
export function getActorSelectedTutorUuid(
  actor: { readonly flags?: Record<string, unknown> } | null | undefined,
): string {
  const raw = getDisjunctusFlags(actor)?.selectedTutorUuid;
  return typeof raw === "string" ? raw.trim() : "";
}

/**
 * Cycle to the next available Tutor option (wrapping cleanly through `"No tutor"` = `""`).
 *
 * @param currentUuid - Currently selected Tutor UUID (or `""`).
 * @param availableTutors - Ordered list of usable Tutors.
 * @returns Next Tutor UUID (or `""` when wrapping back to Solo / none).
 */
export function getNextCycledTutorUuid(
  currentUuid: string,
  availableTutors: ReadonlyArray<{ readonly uuid: string }>,
): string {
  if (availableTutors.length === 0) return "";
  const trimmed = currentUuid.trim();
  if (!trimmed) return availableTutors[0]!.uuid;
  const idx = availableTutors.findIndex((t) => t.uuid === trimmed);
  if (idx < 0 || idx === availableTutors.length - 1) return "";
  return availableTutors[idx + 1]!.uuid;
}

/**
 * Format an integer tier (`0..10`) as an uppercase Roman numeral (`0` stays `"0"`).
 *
 * @param value - Integer tier value.
 * @returns Roman numeral string (`"0"`, `"I"`, `"II"`, `"III"`, `"IV"`, `"V"`, ...).
 */
export function toRomanNumeral(value: number): string {
  const n = Math.trunc(value);
  if (!Number.isFinite(n) || n <= 0) return "0";
  const table: ReadonlyArray<readonly [number, string]> = [
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"],
  ];
  let rem = n;
  let out = "";
  for (const [num, sym] of table) {
    while (rem >= num) {
      out += sym;
      rem -= num;
    }
  }
  return out;
}
