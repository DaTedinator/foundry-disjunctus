import {
  SYSTEM_ID,
  normalizeClockCategory,
  matchesActorRef,
  type ClockCategory,
  type ClockCount,
  type ClockType,
  type Standing,
} from "../data/constants.js";
import { clampClockSegments, clampClockValue, type ClockState } from "./clocks.js";
import { isDefaultDocumentImage } from "./text.js";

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
 * Default grid size (`3×1`) when a Character token is switched into Tabletop Status Card mode.
 */
export const STATUS_CARD_WIDTH = 3 as const;
export const STATUS_CARD_HEIGHT = 1 as const;

/**
 * Display font family matching `--dj-font-display` in `src/styles/tokens.css`.
 */
export const STATUS_CARD_DISPLAY_FONT = '"Bruno Ace SC", "Bruno Ace", "Signika", sans-serif' as const;

/**
 * Holo-blue-on-dark palette tailored for the transparent holo-glass tabletop
 * (`#def4f8` / `#a8d8e6` cyan-blue text matching the tabletop Characters display, paired
 * with `.theme-dark` sheet pip accents from `src/styles/tokens.css`).
 */
export const STATUS_CARD_THEME = {
  bg: 0x1d222a,
  surface: 0x252b35,
  surfaceAlt: 0x2e3644,
  barBg: 0x151920,
  barText: 0xdef4f8,
  text: 0xdef4f8,
  textMuted: 0xa8d8e6,
  border: 0x5c6b80,
  accent: 0xe09f3e,
  stress: 0xe04f54,
  harmL3: 0xff7c80,
  force: 0xa56ef0,
} as const;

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

export interface StatusCardHarmCounts {
  readonly l1: number;
  readonly l2: number;
  readonly l3: number;
  readonly l4: number;
}

export interface StatusCardData {
  readonly name: string;
  readonly portraitSrc: string | null;
  readonly stressValue: number;
  readonly stressMax: number;
  readonly tempted: boolean;
  readonly actualized: boolean;
  readonly traumaCount: number;
  readonly traumaMax: number;
  readonly harmCounts: StatusCardHarmCounts;
}

export interface StatusCardRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface StatusCardBoxRect extends StatusCardRect {
  readonly filled: boolean;
}

export interface StatusCardTallyStroke {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export interface StatusCardHarmGroupLayout {
  readonly level: 1 | 2 | 3 | 4;
  readonly label: string;
  readonly labelColor: number;
  readonly tallyColor: number;
  readonly labelX: number;
  readonly labelY: number;
  readonly tallies: readonly StatusCardTallyStroke[];
}

export interface StatusCardPipRowLayout {
  readonly labelX: number;
  readonly labelY: number;
  readonly labelFontSize: number;
  readonly filledColor: number;
  readonly filledBorderColor: number;
  readonly unfilledFillColor: number;
  readonly unfilledBorderColor: number;
  readonly unfilledGlow: boolean;
  readonly pipRadius: number;
  readonly pipBorderWidth: number;
  readonly counterText: string;
  readonly counterX: number;
  readonly counterY: number;
  readonly boxes: readonly StatusCardBoxRect[];
}

export interface StatusCardLayout {
  readonly nameX: number;
  readonly nameY: number;
  readonly nameFontSize: number;
  readonly nameMaxWidth: number;
  readonly portraitRect: {
    readonly x: number;
    readonly y: number;
    readonly size: number;
    readonly radius: number;
  } | null;
  readonly stressRow: StatusCardPipRowLayout;
  readonly traumaRow: StatusCardPipRowLayout;
  readonly harmRow: {
    readonly labelX: number;
    readonly labelY: number;
    readonly labelFontSize: number;
    readonly isEmpty: boolean;
    readonly emptyX: number;
    readonly emptyY: number;
    readonly groups: readonly StatusCardHarmGroupLayout[];
  };
}

function isUsablePortraitImage(src: string | null | undefined): src is string {
  if (typeof src !== "string") return false;
  const trimmed = src.trim();
  if (!trimmed || isDefaultDocumentImage(trimmed)) return false;
  return !/\.svg(\?.*)?$/i.test(trimmed);
}

/**
 * Resolve a custom raster portrait path for a PC Status Card token, returning `null`
 * whenever both `tokenSrc` and `actorImg` are empty, default `icons/svg/*`, or `.svg` icons.
 *
 * @param tokenSrc - Canvas token texture source path.
 * @param actorImg - Base Character Actor portrait path.
 * @returns Usable non-SVG image path, or `null` to omit portrait display.
 */
export function resolveStatusCardPortraitSrc(
  tokenSrc: string | null | undefined,
  actorImg: string | null | undefined,
): string | null {
  if (isUsablePortraitImage(tokenSrc)) return tokenSrc.trim();
  if (isUsablePortraitImage(actorImg)) return actorImg.trim();
  return null;
}

/**
 * Determine whether a `TokenDocument` has Tabletop Status Card mode enabled.
 *
 * @param tokenDoc - Foundry TokenDocument (or flag-bearing mock).
 * @returns `true` if `flags.disjunctus.statusCard === true`.
 */
export function isTokenStatusCard(
  tokenDoc: { readonly flags?: Record<string, unknown> } | null | undefined,
): boolean {
  const sysFlags = tokenDoc?.flags?.[SYSTEM_ID];
  if (typeof sysFlags !== "object" || sysFlags === null) return false;
  return (sysFlags as { statusCard?: unknown }).statusCard === true;
}

/**
 * Extract pure `StatusCardData` from a `character` Actor snapshot and optional token texture path.
 * Counts only non-toughed-out active Harm entries by level (`1..4`).
 *
 * @param actor - Character actor name/image/system snapshot.
 * @param tokenTextureSrc - Token's `texture.src` path (checked before falling back to `actor.img`).
 * @returns Normalized `StatusCardData` ready for `computeStatusCardLayout`.
 */
export function buildStatusCardSnapshot(
  actor: {
    readonly name?: string;
    readonly img?: string;
    readonly system?: {
      readonly stress?: { readonly value?: number; readonly max?: number };
      readonly tempted?: boolean;
      readonly actualized?: boolean;
      readonly trauma?: { readonly conditions?: readonly string[]; readonly max?: number };
      readonly harm?: {
        readonly entries?: ReadonlyArray<{ readonly level?: number; readonly toughedOut?: boolean }>;
      };
    };
  },
  tokenTextureSrc?: string | null,
): StatusCardData {
  const sys = actor.system ?? {};
  const stressMax = Math.max(1, Math.trunc(Number(sys.stress?.max ?? 6) || 6));
  const stressValue = Math.max(0, Math.min(stressMax, Math.trunc(Number(sys.stress?.value ?? 0) || 0)));
  const traumaMax = Math.max(1, Math.trunc(Number(sys.trauma?.max ?? 4) || 4));
  const traumaCount = Array.isArray(sys.trauma?.conditions) ? sys.trauma.conditions.length : 0;

  let l1 = 0;
  let l2 = 0;
  let l3 = 0;
  let l4 = 0;
  for (const entry of sys.harm?.entries ?? []) {
    if (entry.toughedOut === true) continue;
    const lvl = Math.trunc(Number(entry.level ?? 0));
    if (lvl === 1) l1 += 1;
    else if (lvl === 2) l2 += 1;
    else if (lvl === 3) l3 += 1;
    else if (lvl >= 4) l4 += 1;
  }

  return {
    name: (actor.name ?? "Character").trim() || "Character",
    portraitSrc: resolveStatusCardPortraitSrc(tokenTextureSrc, actor.img),
    stressValue,
    stressMax,
    tempted: sys.tempted === true,
    actualized: sys.actualized === true,
    traumaCount,
    traumaMax,
    harmCounts: { l1, l2, l3, l4 },
  };
}

function buildTallyStrokes(
  count: number,
  startX: number,
  topY: number,
  strokeH: number,
  stepX: number,
): { readonly strokes: StatusCardTallyStroke[]; readonly nextX: number } {
  const strokes: StatusCardTallyStroke[] = [];
  let cursorX = startX;
  const clamped = Math.max(0, Math.min(10, Math.trunc(count)));
  for (let i = 0; i < clamped; i += 1) {
    if ((i + 1) % 5 === 0 && i >= 4) {
      // Diagonal tally strike across the preceding 4 vertical marks
      const groupStartX = cursorX - stepX * 4;
      strokes.push({
        x1: groupStartX - stepX * 0.25,
        y1: topY + strokeH * 0.88,
        x2: cursorX - stepX * 0.65,
        y2: topY + strokeH * 0.12,
      });
      cursorX += stepX * 0.6;
    } else {
      strokes.push({
        x1: cursorX,
        y1: topY + strokeH * 0.08,
        x2: cursorX,
        y2: topY + strokeH * 0.92,
      });
      cursorX += stepX;
    }
  }
  return { strokes, nextX: cursorX };
}

/**
 * Compute proportional transparent-background vector geometry for rendering a PC Status Card
 * inside `[0..widthPx] × [0..heightPx]`.
 *
 * Portrait spans the bulk of the left side (or is omitted automatically for SVG/default images,
 * expanding the name and tracks across the full token width), name spans the top band,
 * Stress & Trauma use sheet-accurate tall rounded pips (with Temptation shown solely via pip
 * coloring), and Harm tallies render red `L#` severity labels.
 *
 * @param widthPx - Token width in canvas pixels.
 * @param heightPx - Token height in canvas pixels.
 * @param data - Pure PC status snapshot.
 * @returns Precomputed layout geometry and styling coordinates.
 */
export function computeStatusCardLayout(
  widthPx: number,
  heightPx: number,
  data: StatusCardData,
): StatusCardLayout {
  const w = Math.max(60, widthPx);
  const h = Math.max(40, heightPx);
  const pad = Math.max(2, h * 0.03);

  let portraitRect: StatusCardLayout["portraitRect"] = null;
  let rightX = pad;
  if (data.portraitSrc !== null) {
    const portraitSize = Math.max(20, Math.min(h - pad * 2, w * 0.34));
    portraitRect = {
      x: pad,
      y: (h - portraitSize) / 2,
      size: portraitSize,
      radius: Math.max(2, Math.round(portraitSize * 0.06)),
    };
    rightX = portraitRect.x + portraitSize + Math.max(6, w * 0.025);
  }
  const rightW = Math.max(40, w - pad - rightX);

  const topH = Math.max(16, (h - pad * 2) * 0.34);
  const nameFontSize = Math.max(11, Math.round(topH * 0.72));
  const nameX = rightX;
  const nameY = pad + topH / 2;
  const nameMaxWidth = rightW;

  const bodyGap = Math.max(2, h * 0.02);
  const bodyY = pad + topH + bodyGap;
  const bodyH = Math.max(24, h - pad - bodyY);
  const rowH = bodyH / 3;

  const labelFontSize = Math.max(7, Math.round(rowH * 0.45));
  const labelColW = Math.max(30, labelFontSize * 5.0);
  const counterColW = Math.max(18, labelFontSize * 2.7);
  const boxesStartX = rightX + labelColW;
  const boxesAvailW = Math.max(20, rightW - labelColW - counterColW);
  const counterX = rightX + rightW;

  const buildPipRow = (
    filledCount: number,
    totalCount: number,
    rowIndex: number,
    colors: {
      readonly filledColor: number;
      readonly filledBorderColor: number;
      readonly unfilledFillColor: number;
      readonly unfilledBorderColor: number;
      readonly unfilledGlow: boolean;
    },
    counterText: string,
  ): StatusCardPipRowLayout => {
    const rowY = bodyY + rowIndex * rowH;
    const rowCenterY = rowY + rowH / 2;
    const boxCount = Math.max(1, totalCount);
    const pipH = Math.max(8, rowH * 0.78);
    // Match the 22×38 tall vertical pip proportions from `src/styles/character.css`
    const idealPipW = pipH * (22 / 38);
    const gap = Math.max(2, Math.min(4, boxesAvailW * 0.022));
    const pipW = Math.max(4, Math.min(idealPipW, (boxesAvailW - gap * (boxCount - 1)) / boxCount));
    const pipRadius = Math.max(1.5, Math.min(3, pipW * 0.25));
    const pipBorderWidth = Math.max(1.25, Math.min(2, pipH * 0.11));
    const pipY = rowCenterY - pipH / 2;
    const boxes: StatusCardBoxRect[] = Array.from({ length: boxCount }, (_, i) => ({
      x: boxesStartX + i * (pipW + gap),
      y: pipY,
      width: pipW,
      height: pipH,
      filled: i < filledCount,
    }));
    return {
      labelX: rightX,
      labelY: rowCenterY,
      labelFontSize,
      filledColor: colors.filledColor,
      filledBorderColor: colors.filledBorderColor,
      unfilledFillColor: colors.unfilledFillColor,
      unfilledBorderColor: colors.unfilledBorderColor,
      unfilledGlow: colors.unfilledGlow,
      pipRadius,
      pipBorderWidth,
      counterText,
      counterX,
      counterY: rowCenterY,
      boxes,
    };
  };

  const stressRow = buildPipRow(
    data.stressValue,
    data.stressMax,
    0,
    data.tempted
      ? {
          filledColor: STATUS_CARD_THEME.force,
          filledBorderColor: STATUS_CARD_THEME.force,
          unfilledFillColor: STATUS_CARD_THEME.bg,
          unfilledBorderColor: STATUS_CARD_THEME.stress,
          unfilledGlow: true,
        }
      : {
          filledColor: STATUS_CARD_THEME.stress,
          filledBorderColor: STATUS_CARD_THEME.stress,
          unfilledFillColor: STATUS_CARD_THEME.bg,
          unfilledBorderColor: STATUS_CARD_THEME.stress,
          unfilledGlow: false,
        },
    `${data.stressValue}/${data.stressMax}`,
  );

  const traumaTotal = Math.max(data.traumaMax, data.traumaCount);
  const traumaRow = buildPipRow(
    data.traumaCount,
    traumaTotal,
    1,
    {
      filledColor: STATUS_CARD_THEME.stress,
      filledBorderColor: STATUS_CARD_THEME.stress,
      unfilledFillColor: STATUS_CARD_THEME.bg,
      unfilledBorderColor: STATUS_CARD_THEME.stress,
      unfilledGlow: false,
    },
    `${data.traumaCount}/${traumaTotal}`,
  );

  const harmRowY = bodyY + 2 * rowH;
  const harmCenterY = harmRowY + rowH / 2;
  const tallyH = Math.max(6, rowH * 0.58);
  const tallyTopY = harmCenterY - tallyH / 2;
  const stepX = Math.max(3, tallyH * 0.34);

  const harmLevels: ReadonlyArray<{
    readonly level: 1 | 2 | 3 | 4;
    readonly count: number;
    readonly tallyColor: number;
  }> = [
    { level: 4, count: data.harmCounts.l4, tallyColor: STATUS_CARD_THEME.harmL3 },
    { level: 3, count: data.harmCounts.l3, tallyColor: STATUS_CARD_THEME.harmL3 },
    { level: 2, count: data.harmCounts.l2, tallyColor: STATUS_CARD_THEME.accent },
    { level: 1, count: data.harmCounts.l1, tallyColor: STATUS_CARD_THEME.textMuted },
  ];

  const groups: StatusCardHarmGroupLayout[] = [];
  let cursorX = boxesStartX;
  for (const item of harmLevels) {
    if (item.count <= 0) continue;
    const label = `L${item.level}`;
    const labelX = cursorX;
    cursorX += labelFontSize * 1.9;
    const { strokes, nextX } = buildTallyStrokes(item.count, cursorX, tallyTopY, tallyH, stepX);
    groups.push({
      level: item.level,
      label,
      labelColor: STATUS_CARD_THEME.stress,
      tallyColor: item.tallyColor,
      labelX,
      labelY: harmCenterY,
      tallies: strokes,
    });
    cursorX = nextX + Math.max(5, labelFontSize * 0.7);
  }

  return {
    nameX,
    nameY,
    nameFontSize,
    nameMaxWidth,
    portraitRect,
    stressRow,
    traumaRow,
    harmRow: {
      labelX: rightX,
      labelY: harmCenterY,
      labelFontSize,
      isEmpty: groups.length === 0,
      emptyX: boxesStartX,
      emptyY: harmCenterY,
      groups,
    },
  };
}
