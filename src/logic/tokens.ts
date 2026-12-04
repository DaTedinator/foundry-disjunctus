import {
  normalizeClockCategory,
  matchesActorRef,
  type ClockCategory,
  type ClockCount,
  type ClockType,
  type Standing,
} from "../data/constants.js";
import { clampClockSegments, clampClockValue, type ClockState } from "./clocks.js";

export * from "./status-cards.js";

/**
 * Canonical Foundry `CONST.TOKEN_DISPOSITIONS` numeric values.
 */
export const TOKEN_DISPOSITION_HOSTILE = -1 as const;
export const TOKEN_DISPOSITION_NEUTRAL = 0 as const;
export const TOKEN_DISPOSITION_FRIENDLY = 1 as const;

export type TokenDisposition =
  | typeof TOKEN_DISPOSITION_HOSTILE
  | typeof TOKEN_DISPOSITION_NEUTRAL
  | typeof TOKEN_DISPOSITION_FRIENDLY;

export const TOKEN_DISPLAY_NAME_NONE = 0 as const;
export const TOKEN_DISPLAY_NAME_OWNER_HOVER = 20 as const;
export const TOKEN_DISPLAY_NAME_ALWAYS = 50 as const;

/**
 * Hex colors matching `src/styles/tokens.css` `--dj-clock-*` category fills
 * for crisp PixiJS vector token rendering.
 */
export const CLOCK_TOKEN_COLORS: Record<ClockCategory, number> = {
  "mission-good": 0x0e869c,
  "mission-bad": 0xc9353a,
  "mission-other": 0xd4881e,
  faction: 0xb52b7d,
  project: 0x2166c4,
  supply: 0x687382,
  npc: 0x7b42cc,
  other: 0xf1f4f8,
} as const;

export const CLOCK_TOKEN_BG_COLOR = 0x222a35;
export const CLOCK_TOKEN_STROKE_COLOR = 0x5c6b80;
export const CLOCK_TOKEN_OUTLINE_COLOR = 0x151920;

export interface ClockTokenCircleGeometry {
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly max: number;
  readonly filled: number;
}

export interface ClockTokenSegmentRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly filled: boolean;
}

export type ClockTokenLayout =
  | {
      readonly kind: "clock";
      readonly fillColor: number;
      readonly circles: readonly ClockTokenCircleGeometry[];
    }
  | {
      readonly kind: "track";
      readonly fillColor: number;
      readonly rows: ReadonlyArray<readonly ClockTokenSegmentRect[]>;
    };

/**
 * Compute grid `{ width, height }` dimensions for a `clock` token based on its
 * `type` (`"clock" | "track"`) and sub-clock `count` (`1..4`).
 *
 * - 1 clock = 1×1, 2 clocks = 2×1, 3–4 clocks = 2×2.
 * - Tracks always take 2 grid units horizontally (`1–2` tracks = 2×1, `3–4` tracks = 2×2).
 *
 * @param type - Clock visual style (`"clock"` or `"track"`).
 * @param count - Grouped sub-clock count (`1..4`).
 * @returns Grid dimensions `{ width, height }`.
 */
export function computeClockTokenDimensions(
  type: ClockType,
  count: ClockCount,
): { readonly width: number; readonly height: number } {
  const n = Math.max(1, Math.min(4, Math.trunc(count))) as ClockCount;
  if (type === "track") {
    return n <= 2 ? { width: 2, height: 1 } : { width: 2, height: 2 };
  }
  if (n === 1) return { width: 1, height: 1 };
  if (n === 2) return { width: 2, height: 1 };
  return { width: 2, height: 2 };
}

/**
 * Compute flat `[x0, y0, x1, y1, ...]` polygon points for wedge `index` (`0..max-1`)
 * starting at 12 o'clock (`-Math.PI / 2`), suitable for PixiJS vector rendering.
 *
 * @param cx - Circle center X in pixels.
 * @param cy - Circle center Y in pixels.
 * @param radius - Circle radius in pixels.
 * @param index - Zero-based segment index.
 * @param max - Total segments in this clock (`>= 1`).
 * @param arcSteps - Arc tessellation steps per wedge (default `16`).
 * @returns Flat numeric polygon vertex array.
 */
export function buildWedgePolygonPoints(
  cx: number,
  cy: number,
  radius: number,
  index: number,
  max: number,
  arcSteps = 16,
): number[] {
  const safeMax = Math.max(1, Math.trunc(max));
  const steps = Math.max(4, Math.trunc(arcSteps));
  const startAngle = (index * 2 * Math.PI) / safeMax - Math.PI / 2;
  const endAngle = ((index + 1) * 2 * Math.PI) / safeMax - Math.PI / 2;
  const points: number[] = safeMax > 1 ? [cx, cy] : [];
  const totalSteps = safeMax === 1 ? Math.max(24, steps * 2) : steps;

  for (let i = 0; i <= totalSteps; i += 1) {
    const angle = startAngle + ((endAngle - startAngle) * i) / totalSteps;
    points.push(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle));
  }
  return points;
}

/**
 * Compute normalized vector geometry (`circles` or `track` segment rectangles) to render a
 * `clock` Actor directly on the Foundry canvas inside `[0..widthPx] × [0..heightPx]`.
 *
 * @param widthPx - Token width in canvas pixels.
 * @param heightPx - Token height in canvas pixels.
 * @param state - Clock state (`value`, `max`, `count`, `type`, `category`).
 * @returns Pure geometry descriptor for PixiJS drawing.
 */
export function computeClockTokenLayout(
  widthPx: number,
  heightPx: number,
  state: ClockState,
): ClockTokenLayout {
  const w = Math.max(1, widthPx);
  const h = Math.max(1, heightPx);
  const category = normalizeClockCategory(state.category ?? "other");
  const fillColor = CLOCK_TOKEN_COLORS[category];
  const maxPerClock = clampClockSegments(state.max);
  const count = Math.max(1, Math.min(4, Math.trunc(state.count))) as ClockCount;
  let remaining = clampClockValue(state.value, maxPerClock, count);

  const filledCounts: number[] = [];
  for (let c = 0; c < count; c += 1) {
    const filled = Math.min(maxPerClock, remaining);
    remaining -= filled;
    filledCounts.push(filled);
  }

  if (state.type === "track") {
    const padX = w * 0.07;
    const padY = h * 0.14;
    const rowGap = count > 1 ? Math.min(8, h * 0.06) : 0;
    const colGap = maxPerClock > 1 ? Math.min(5, w * 0.025) : 0;
    const innerW = Math.max(8, w - padX * 2);
    const innerH = Math.max(8, h - padY * 2);
    const rawRowH = (innerH - rowGap * (count - 1)) / count;
    const rowH = Math.min(rawRowH, count <= 2 ? h * 0.44 : h * 0.24);
    const totalTrackH = rowH * count + rowGap * (count - 1);
    const startY = (h - totalTrackH) / 2;
    const segW = Math.max(2, (innerW - colGap * (maxPerClock - 1)) / maxPerClock);

    const rows: ClockTokenSegmentRect[][] = filledCounts.map((filled, rIdx) => {
      const y = startY + rIdx * (rowH + rowGap);
      return Array.from({ length: maxPerClock }, (_, sIdx) => ({
        x: padX + sIdx * (segW + colGap),
        y,
        width: segW,
        height: rowH,
        filled: sIdx < filled,
      }));
    });
    return { kind: "track", fillColor, rows };
  }

  const centers: Array<readonly [number, number]> =
    count === 1
      ? [[0.5, 0.5]]
      : count === 2
        ? [
            [0.27, 0.5],
            [0.73, 0.5],
          ]
        : count === 3
          ? [
              [0.27, 0.27],
              [0.73, 0.27],
              [0.5, 0.73],
            ]
          : [
              [0.27, 0.27],
              [0.73, 0.27],
              [0.27, 0.73],
              [0.73, 0.73],
            ];

  const radius =
    count === 1
      ? Math.min(w, h) * 0.42
      : count === 2
        ? Math.min(w * 0.22, h * 0.42)
        : Math.min(w, h) * 0.195;

  const circles: ClockTokenCircleGeometry[] = centers.map(([nx, ny], idx) => ({
    cx: w * nx,
    cy: h * ny,
    radius,
    max: maxPerClock,
    filled: filledCounts[idx] ?? 0,
  }));

  return { kind: "clock", fillColor, circles };
}

/**
 * Determine Foundry token disposition (`1` Friendly, `-1` Hostile, `0` Neutral)
 * for a Clock based on its category:
 * - Good Mission, Project, and Supply → Friendly (`1`)
 * - Bad Mission → Hostile (`-1`)
 * - All others → Neutral (`0`)
 *
 * @param category - Raw or canonical Clock category.
 * @returns Token disposition constant (`-1 | 0 | 1`).
 */
export function computeClockTokenDisposition(category: unknown): TokenDisposition {
  const normalized = normalizeClockCategory(category);
  if (normalized === "mission-good" || normalized === "project" || normalized === "supply") {
    return TOKEN_DISPOSITION_FRIENDLY;
  }
  if (normalized === "mission-bad") {
    return TOKEN_DISPOSITION_HOSTILE;
  }
  return TOKEN_DISPOSITION_NEUTRAL;
}

export interface TokenDispositionContactLink {
  readonly actorUuid: string;
  readonly standing: Standing;
}

export interface TokenDispositionRelation {
  readonly actorUuid: string;
  readonly status: number;
}

export interface TokenDispositionActorSnapshot {
  readonly id: string;
  readonly uuid: string;
  readonly type: string;
  readonly clockCategory?: unknown;
  readonly factionUuid?: string;
  readonly contacts?: readonly TokenDispositionContactLink[];
  readonly relations?: readonly TokenDispositionRelation[];
  readonly npcs?: ReadonlyArray<{ readonly actorUuid: string }>;
}

export interface TokenDispositionWorldSnapshot {
  readonly characters: readonly TokenDispositionActorSnapshot[];
  readonly crews: readonly TokenDispositionActorSnapshot[];
  readonly factions: readonly TokenDispositionActorSnapshot[];
}

function resolveFactionDisposition(
  faction: TokenDispositionActorSnapshot,
  crews: readonly TokenDispositionActorSnapshot[],
): TokenDisposition {
  let hasFriendly = false;
  let hasHostile = false;

  for (const crew of crews) {
    for (const rel of crew.relations ?? []) {
      if (!matchesActorRef(rel.actorUuid, faction)) continue;
      if (rel.status >= 3) hasFriendly = true;
      else if (rel.status <= -3) hasHostile = true;
    }
    for (const rel of faction.relations ?? []) {
      if (!matchesActorRef(rel.actorUuid, crew)) continue;
      if (rel.status >= 3) hasFriendly = true;
      else if (rel.status <= -3) hasHostile = true;
    }
  }

  if (hasFriendly && !hasHostile) return TOKEN_DISPOSITION_FRIENDLY;
  if (hasHostile && !hasFriendly) return TOKEN_DISPOSITION_HOSTILE;
  return TOKEN_DISPOSITION_NEUTRAL;
}

/**
 * Automatically compute the canonical Foundry token disposition (`1` Friendly, `0` Neutral,
 * `-1` Hostile) for any Disjunctus Actor:
 * - `character` → Friendly (`1`).
 * - `clock` → by category (`mission-good` / `project` / `supply` → Friendly, `mission-bad` → Hostile, else Neutral).
 * - `faction` → `+3` Crew status → Friendly, `-3` Crew status → Hostile, else Neutral.
 * - `npc` → direct PC contact standing (`+1` → Friendly, `-1` → Hostile; conflicting signals → Neutral);
 *   if no non-zero PC standing exists, inherits disposition from any Faction the NPC belongs to
 *   (via `npc.factionUuid` or `faction.npcs`).
 * - `crew` / `zone` / other → Neutral (`0`).
 *
 * @param actor - Target Actor snapshot.
 * @param world - Snapshot of world Characters, Crews, and Factions.
 * @returns Computed Foundry token disposition (`-1 | 0 | 1`).
 */
export function computeActorTokenDisposition(
  actor: TokenDispositionActorSnapshot,
  world: TokenDispositionWorldSnapshot,
): TokenDisposition {
  if (actor.type === "character") {
    return TOKEN_DISPOSITION_FRIENDLY;
  }
  if (actor.type === "clock") {
    return computeClockTokenDisposition(actor.clockCategory);
  }
  if (actor.type === "faction") {
    return resolveFactionDisposition(actor, world.crews);
  }
  if (actor.type === "npc") {
    let hasDirectPositive = false;
    let hasDirectNegative = false;
    for (const pc of world.characters) {
      for (const contact of pc.contacts ?? []) {
        if (!matchesActorRef(contact.actorUuid, actor)) continue;
        if (contact.standing > 0) hasDirectPositive = true;
        else if (contact.standing < 0) hasDirectNegative = true;
      }
    }
    if (hasDirectPositive || hasDirectNegative) {
      if (hasDirectPositive && !hasDirectNegative) return TOKEN_DISPOSITION_FRIENDLY;
      if (hasDirectNegative && !hasDirectPositive) return TOKEN_DISPOSITION_HOSTILE;
      return TOKEN_DISPOSITION_NEUTRAL;
    }

    let hasFactionFriendly = false;
    let hasFactionHostile = false;
    for (const faction of world.factions) {
      const matchesDirectField = Boolean(
        actor.factionUuid && matchesActorRef(actor.factionUuid, faction),
      );
      const listedOnFaction = (faction.npcs ?? []).some((n) => matchesActorRef(n.actorUuid, actor));
      if (!matchesDirectField && !listedOnFaction) continue;
      const disp = resolveFactionDisposition(faction, world.crews);
      if (disp === TOKEN_DISPOSITION_FRIENDLY) hasFactionFriendly = true;
      else if (disp === TOKEN_DISPOSITION_HOSTILE) hasFactionHostile = true;
    }
    if (hasFactionFriendly && !hasFactionHostile) return TOKEN_DISPOSITION_FRIENDLY;
    if (hasFactionHostile && !hasFactionFriendly) return TOKEN_DISPOSITION_HOSTILE;
    return TOKEN_DISPOSITION_NEUTRAL;
  }
  return TOKEN_DISPOSITION_NEUTRAL;
}

