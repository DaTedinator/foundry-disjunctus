import {
  FACTION_CATEGORY_LABELS,
  SYSTEM_ID,
  ZONE_MAX_HEAT,
  ZONE_MAX_REP,
  matchesActorRef,
  normalizeFactionCategory,
  type Standing,
} from "../data/constants.js";
import { DEFAULT_FONT_SELECTION, buildFontStack } from "./fonts.js";
import { isDefaultDocumentImage } from "./text.js";

const DISPLAY_NAME_NONE = 0;

/**
 * Default grid size (`6×1`) when a token is in Tabletop Status Card mode.
 */
export const STATUS_CARD_WIDTH = 6 as const;
export const STATUS_CARD_HEIGHT = 1 as const;

/**
 * Actor types that render a `6:1` Tabletop Status Card display by default.
 */
export const STATUS_CARD_ACTOR_TYPES = ["character", "npc", "faction", "zone"] as const;
export type StatusCardActorType = (typeof STATUS_CARD_ACTOR_TYPES)[number];

/**
 * Default display font family stack matching `--dj-font-display` in `src/styles/tokens.css`.
 */
export const STATUS_CARD_DISPLAY_FONT = buildFontStack(DEFAULT_FONT_SELECTION.title, "title");

/**
 * Holo-blue-on-dark palette tailored for the transparent holo-glass tabletop
 * (`#def4f8` / `#a8d8e6` cyan-blue text matching the tabletop Characters display, paired
 * with `.theme-dark` sheet pip & semantic accents from `src/styles/tokens.css`).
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
  good: 0x2ec497,
} as const;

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
  readonly boxes: readonly StatusCardBoxRect[];
}

export interface StatusCardPortraitRect {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly radius: number;
}

export interface StatusCardLayout {
  readonly nameX: number;
  readonly nameY: number;
  readonly nameFontSize: number;
  readonly nameMaxWidth: number;
  readonly portraitRect: StatusCardPortraitRect | null;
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

export interface StatusCardTriangleIndicator {
  readonly points: readonly number[];
  readonly color: number;
}

export interface StatusCardTextSlot {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly fontSize: number;
  readonly maxWidth: number;
  readonly color: number;
  readonly align: "left" | "right";
  readonly bold?: boolean;
  readonly role?: "label" | "body";
}

export interface StatusCardWorldSnapshot {
  readonly characters: ReadonlyArray<{
    readonly id: string;
    readonly uuid: string;
    readonly contacts?: ReadonlyArray<{ readonly actorUuid: string; readonly standing: Standing }>;
  }>;
  readonly crews: ReadonlyArray<{
    readonly id: string;
    readonly uuid: string;
    readonly contacts?: ReadonlyArray<{ readonly actorUuid: string; readonly standing: Standing }>;
    readonly relations?: ReadonlyArray<{ readonly actorUuid: string; readonly status: number }>;
  }>;
  readonly factions: ReadonlyArray<{
    readonly id: string;
    readonly uuid: string;
    readonly name?: string;
  }>;
}

export interface NpcStatusCardData {
  readonly name: string;
  readonly portraitSrc: string | null;
  readonly standing: Standing;
  readonly factionName: string;
  readonly factionRole: string;
  readonly species: string;
  readonly slug: string;
  readonly isCohort: boolean;
  readonly cohortHarm: number;
  readonly cohortArmor: boolean;
}

export interface NpcStatusCardLayout {
  readonly portraitRect: StatusCardPortraitRect | null;
  readonly standingTriangle: StatusCardTriangleIndicator | null;
  readonly nameX: number;
  readonly nameY: number;
  readonly nameFontSize: number;
  readonly nameMaxWidth: number;
  readonly topRightText: StatusCardTextSlot | null;
  readonly subtitleText: StatusCardTextSlot | null;
  readonly cohortHarmRow: StatusCardPipRowLayout | null;
  readonly cohortArmorRow: StatusCardPipRowLayout | null;
}

export interface FactionStatusCardData {
  readonly name: string;
  readonly portraitSrc: string | null;
  readonly tier: number;
  readonly categoryLabel: string;
  readonly parentName: string;
  readonly slug: string;
  readonly crewStatus: number | null;
}

export interface FactionStatusCardLayout {
  readonly portraitRect: StatusCardPortraitRect | null;
  readonly nameX: number;
  readonly nameY: number;
  readonly nameFontSize: number;
  readonly nameMaxWidth: number;
  readonly tierText: StatusCardTextSlot;
  readonly statusText: StatusCardTextSlot | null;
  readonly subtitleText: StatusCardTextSlot | null;
}

export interface ZoneStatusCardData {
  readonly name: string;
  readonly portraitSrc: string | null;
  readonly location: string;
  readonly slug: string;
  readonly heat: number;
  readonly heatMax: number;
  readonly known: boolean;
  readonly rep: number;
  readonly repMax: number;
}

export interface ZoneStatusCardLayout {
  readonly portraitRect: StatusCardPortraitRect | null;
  readonly nameX: number;
  readonly nameY: number;
  readonly nameFontSize: number;
  readonly nameMaxWidth: number;
  readonly knownText: StatusCardTextSlot | null;
  readonly metaText: StatusCardTextSlot | null;
  readonly heatRow: StatusCardPipRowLayout;
  readonly repRow: StatusCardPipRowLayout;
}

function isUsablePortraitImage(src: string | null | undefined): src is string {
  if (typeof src !== "string") return false;
  const trimmed = src.trim();
  if (!trimmed || isDefaultDocumentImage(trimmed)) return false;
  return !/\.svg(\?.*)?$/i.test(trimmed);
}

/**
 * Determine whether `actorType` uses a `6:1` Tabletop Status Card by default.
 *
 * @param actorType - Foundry Actor `type`.
 * @returns `true` for `character`, `npc`, `faction`, and `zone`.
 */
export function supportsStatusCard(actorType: string): actorType is StatusCardActorType {
  return (STATUS_CARD_ACTOR_TYPES as readonly string[]).includes(actorType);
}

/**
 * Resolve a custom raster portrait path for a Tabletop Status Card token, returning `null`
 * whenever both `tokenSrc` and `actorImg` are empty, default `icons/svg/*`, or `.svg` icons.
 *
 * @param tokenSrc - Canvas token texture source path.
 * @param actorImg - Base Actor portrait path.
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
 * Compute initial Status Card fields for newly created Actors (`prototypeToken.*`) or
 * newly dropped canvas Tokens when `flags.disjunctus.statusCard` has not yet been set.
 *
 * Respects existing explicit `statusCard: true` (preserving custom dimensions) and
 * `statusCard: false` (preserving standard `1×1` mode).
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
  const sysFlags = existingFlags?.[SYSTEM_ID];
  if (typeof sysFlags === "object" && sysFlags !== null && "statusCard" in sysFlags) {
    const existing = (sysFlags as { statusCard?: unknown }).statusCard;
    if (typeof existing === "boolean") return null;
  }

  const prefix = isPrototype ? "prototypeToken." : "";
  return {
    [`${prefix}flags.${SYSTEM_ID}.statusCard`]: true,
    [`${prefix}width`]: STATUS_CARD_WIDTH,
    [`${prefix}height`]: STATUS_CARD_HEIGHT,
    [`${prefix}displayName`]: DISPLAY_NAME_NONE,
  };
}

interface CardFrame {
  readonly w: number;
  readonly h: number;
  readonly pad: number;
  readonly innerH: number;
  readonly portraitRect: StatusCardPortraitRect | null;
  readonly rightX: number;
  readonly rightW: number;
  readonly topH: number;
  readonly bottomY: number;
  readonly bottomH: number;
  readonly topCenterY: number;
  readonly bottomCenterY: number;
  readonly nameFontSize: number;
  readonly labelFontSize: number;
}

function computeCardFrame(widthPx: number, heightPx: number, portraitSrc: string | null): CardFrame {
  const w = Math.max(60, widthPx);
  const h = Math.max(24, heightPx);
  const pad = Math.max(2, h * 0.04);
  const innerH = Math.max(18, h - pad * 2);

  let portraitRect: StatusCardPortraitRect | null = null;
  let rightX = pad;
  if (portraitSrc !== null) {
    const portraitSize = Math.max(16, Math.min(innerH, w * 0.22));
    portraitRect = {
      x: pad,
      y: (h - portraitSize) / 2,
      size: portraitSize,
      radius: Math.max(2, Math.round(portraitSize * 0.06)),
    };
    rightX = portraitRect.x + portraitSize + Math.max(6, h * 0.14);
  }
  const rightW = Math.max(40, w - pad - rightX);

  const topH = innerH * 0.46;
  const rowGap = Math.max(2, innerH * 0.06);
  const bottomY = pad + topH + rowGap;
  const bottomH = Math.max(12, h - pad - bottomY);
  const topCenterY = pad + topH / 2;
  const bottomCenterY = bottomY + bottomH / 2;

  return {
    w,
    h,
    pad,
    innerH,
    portraitRect,
    rightX,
    rightW,
    topH,
    bottomY,
    bottomH,
    topCenterY,
    bottomCenterY,
    nameFontSize: Math.max(11, Math.round(topH * 0.82)),
    labelFontSize: Math.max(8, Math.round(bottomH * 0.5)),
  };
}

interface PipRowColors {
  readonly filledColor: number;
  readonly filledBorderColor: number;
  readonly unfilledFillColor: number;
  readonly unfilledBorderColor: number;
  readonly unfilledGlow: boolean;
}

function buildPipRowLayout(
  filledCount: number,
  totalCount: number,
  zoneX: number,
  zoneW: number,
  labelW: number,
  rowCenterY: number,
  rowH: number,
  labelFontSize: number,
  colors: PipRowColors,
): StatusCardPipRowLayout {
  const boxesStartX = zoneX + labelW;
  const boxesAvailW = Math.max(10, zoneW - labelW);
  const boxCount = Math.max(1, totalCount);
  const pipH = Math.max(8, rowH * 0.84);
  // Match the 22×38 tall vertical pip proportions from `src/styles/character.css`
  const idealPipW = pipH * (22 / 38);
  const gap = Math.max(2, Math.min(4.5, pipH * 0.14));
  const pipW = Math.max(3.5, Math.min(idealPipW, (boxesAvailW - gap * (boxCount - 1)) / boxCount));
  const pipRadius = Math.max(1.5, Math.min(3.5, pipW * 0.25));
  const pipBorderWidth = Math.max(1.25, Math.min(2.25, pipH * 0.08));
  const pipY = rowCenterY - pipH / 2;
  const boxes: StatusCardBoxRect[] = Array.from({ length: boxCount }, (_, i) => ({
    x: boxesStartX + i * (pipW + gap),
    y: pipY,
    width: pipW,
    height: pipH,
    filled: i < filledCount,
  }));
  return {
    labelX: zoneX,
    labelY: rowCenterY,
    labelFontSize,
    filledColor: colors.filledColor,
    filledBorderColor: colors.filledBorderColor,
    unfilledFillColor: colors.unfilledFillColor,
    unfilledBorderColor: colors.unfilledBorderColor,
    unfilledGlow: colors.unfilledGlow,
    pipRadius,
    pipBorderWidth,
    boxes,
  };
}

function joinNonEmpty(parts: ReadonlyArray<string>, sep = "  •  "): string {
  return parts
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .join(sep);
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
 * Compute proportional transparent-background vector geometry for rendering a compact `6:1`
 * PC Status Card inside `[0..widthPx] × [0..heightPx]`.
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
  const frame = computeCardFrame(widthPx, heightPx, data.portraitSrc);

  // Top band: Name (left) + Harm (right)
  const harmZoneX = frame.rightX + frame.rightW * 0.52;
  const harmZoneW = Math.max(24, frame.rightX + frame.rightW - harmZoneX);
  const nameX = frame.rightX;
  const nameY = frame.topCenterY;
  const nameMaxWidth = Math.max(30, harmZoneX - frame.rightX - Math.max(6, frame.h * 0.14));

  const harmLabelW = frame.labelFontSize * 3.2;
  const harmStartX = harmZoneX + harmLabelW;
  const harmAvailW = Math.max(12, harmZoneW - harmLabelW);
  const tallyH = Math.max(7, frame.topH * 0.62);
  const tallyTopY = frame.topCenterY - tallyH / 2;
  const baseStepX = Math.max(3, tallyH * 0.34);
  const lvlLabelW = frame.labelFontSize * 1.65;
  const baseGroupGap = Math.max(4, frame.labelFontSize * 0.55);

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

  const activeHarmLevels = harmLevels.filter((item) => item.count > 0);
  let totalBaseTallyAndGapW = 0;
  for (let idx = 0; idx < activeHarmLevels.length; idx += 1) {
    const item = activeHarmLevels[idx]!;
    const { nextX } = buildTallyStrokes(item.count, 0, tallyTopY, tallyH, baseStepX);
    totalBaseTallyAndGapW += nextX + (idx < activeHarmLevels.length - 1 ? baseGroupGap : 0);
  }
  const labelOnlyW = activeHarmLevels.length * lvlLabelW;
  const harmCompression =
    labelOnlyW + totalBaseTallyAndGapW > harmAvailW && totalBaseTallyAndGapW > 0
      ? Math.max(0.45, (harmAvailW - labelOnlyW) / totalBaseTallyAndGapW)
      : 1;
  const stepX = Math.max(1.8, baseStepX * harmCompression);
  const groupGap = Math.max(2.5, baseGroupGap * harmCompression);

  const groups: StatusCardHarmGroupLayout[] = [];
  let cursorX = harmStartX;
  for (const item of activeHarmLevels) {
    const label = `L${item.level}`;
    const labelX = cursorX;
    cursorX += lvlLabelW;
    const { strokes, nextX } = buildTallyStrokes(item.count, cursorX, tallyTopY, tallyH, stepX);
    groups.push({
      level: item.level,
      label,
      labelColor: STATUS_CARD_THEME.stress,
      tallyColor: item.tallyColor,
      labelX,
      labelY: frame.topCenterY,
      tallies: strokes,
    });
    cursorX = nextX + groupGap;
  }

  // Bottom band: Stress (left) + Trauma (right)
  const sectionGap = Math.max(6, frame.rightW * 0.02);
  const traumaX = frame.rightX + frame.rightW * 0.6;
  const stressZoneW = Math.max(30, traumaX - frame.rightX - sectionGap);
  const traumaZoneW = Math.max(24, frame.rightX + frame.rightW - traumaX);

  const stressRow = buildPipRowLayout(
    data.stressValue,
    data.stressMax,
    frame.rightX,
    stressZoneW,
    frame.labelFontSize * 3.8,
    frame.bottomCenterY,
    frame.bottomH,
    frame.labelFontSize,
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
  );

  const traumaTotal = Math.max(data.traumaMax, data.traumaCount);
  const traumaRow = buildPipRowLayout(
    data.traumaCount,
    traumaTotal,
    traumaX,
    traumaZoneW,
    frame.labelFontSize * 4.1,
    frame.bottomCenterY,
    frame.bottomH,
    frame.labelFontSize,
    {
      filledColor: STATUS_CARD_THEME.stress,
      filledBorderColor: STATUS_CARD_THEME.stress,
      unfilledFillColor: STATUS_CARD_THEME.bg,
      unfilledBorderColor: STATUS_CARD_THEME.stress,
      unfilledGlow: false,
    },
  );

  return {
    nameX,
    nameY,
    nameFontSize: frame.nameFontSize,
    nameMaxWidth,
    portraitRect: frame.portraitRect,
    stressRow,
    traumaRow,
    harmRow: {
      labelX: harmZoneX,
      labelY: frame.topCenterY,
      labelFontSize: frame.labelFontSize,
      isEmpty: groups.length === 0,
      emptyX: harmStartX,
      emptyY: frame.topCenterY,
      groups,
    },
  };
}

/**
 * Determine an NPC's single best contact standing (`1` good, `0` neutral, `-1` bad)
 * across every world Character and Crew. Returns `0` when no matching contact links exist.
 *
 * @param npcRef - NPC `{ id, uuid }` reference.
 * @param contactLists - Contact entry lists collected from PCs and Crews.
 * @returns Highest numeric standing found (`-1 | 0 | 1`).
 */
export function resolveNpcBestStanding(
  npcRef: { readonly id: string; readonly uuid: string },
  contactLists: ReadonlyArray<ReadonlyArray<{ readonly actorUuid: string; readonly standing: Standing }>>,
): Standing {
  let best: Standing | null = null;
  for (const contacts of contactLists) {
    for (const entry of contacts) {
      if (!matchesActorRef(entry.actorUuid, npcRef)) continue;
      if (best === null || entry.standing > best) {
        best = entry.standing;
      }
    }
  }
  return best ?? 0;
}

/**
 * Format an NPC's faction name and optional role into a compact label, omitting empty parts.
 */
function formatFactionDisplay(factionName: string, factionRole: string): string {
  const f = factionName.trim();
  const r = factionRole.trim();
  if (f && r) return `${f} (${r})`;
  return f || r;
}

/**
 * Extract pure `NpcStatusCardData` from an `npc` Actor snapshot, world context, and token texture.
 *
 * @param actor - NPC actor name/image/system snapshot.
 * @param world - Snapshot of world Characters, Crews, and Factions.
 * @param tokenTextureSrc - Token's `texture.src` path (checked before `actor.img`).
 * @returns Normalized `NpcStatusCardData`.
 */
export function buildNpcStatusCardSnapshot(
  actor: {
    readonly id?: string;
    readonly uuid?: string;
    readonly name?: string;
    readonly img?: string;
    readonly system?: {
      readonly slug?: string;
      readonly species?: string;
      readonly factionName?: string;
      readonly factionUuid?: string;
      readonly factionRole?: string;
      readonly isCohort?: boolean;
      readonly cohortHarm?: number;
      readonly cohortArmor?: boolean;
    };
  },
  world: StatusCardWorldSnapshot,
  tokenTextureSrc?: string | null,
): NpcStatusCardData {
  const sys = actor.system ?? {};
  const factionUuid = (sys.factionUuid ?? "").trim();
  const linkedFaction = factionUuid
    ? world.factions.find((f) => matchesActorRef(factionUuid, f))
    : undefined;
  const factionName = (linkedFaction?.name ?? sys.factionName ?? "").trim();
  const contactLists = [
    ...world.characters.map((c) => c.contacts ?? []),
    ...world.crews.map((c) => c.contacts ?? []),
  ];
  const standing =
    actor.id || actor.uuid
      ? resolveNpcBestStanding({ id: actor.id ?? "", uuid: actor.uuid ?? "" }, contactLists)
      : 0;
  const harmRaw = Number(sys.cohortHarm ?? 0);
  const cohortHarm = Number.isFinite(harmRaw) ? Math.max(0, Math.min(2, Math.trunc(harmRaw))) : 0;

  return {
    name: (actor.name ?? "NPC").trim() || "NPC",
    portraitSrc: resolveStatusCardPortraitSrc(tokenTextureSrc, actor.img),
    standing,
    factionName,
    factionRole: (sys.factionRole ?? "").trim(),
    species: (sys.species ?? "").trim(),
    slug: (sys.slug ?? "").trim(),
    isCohort: sys.isCohort === true,
    cohortHarm,
    cohortArmor: sys.cohortArmor === true,
  };
}

/**
 * Compute transparent `6:1` layout geometry for an NPC Status Card.
 * Seamlessly omits missing faction, role, species, slug, neutral standing indicators,
 * SVG portraits, and non-cohort Harm/Armor tracks.
 *
 * @param widthPx - Token width in canvas pixels.
 * @param heightPx - Token height in canvas pixels.
 * @param data - Pure NPC status snapshot.
 * @returns Precomputed NPC card layout.
 */
export function computeNpcStatusCardLayout(
  widthPx: number,
  heightPx: number,
  data: NpcStatusCardData,
): NpcStatusCardLayout {
  const frame = computeCardFrame(widthPx, heightPx, data.portraitSrc);
  const factionDisplay = formatFactionDisplay(data.factionName, data.factionRole);
  const subtitle = data.isCohort
    ? joinNonEmpty([factionDisplay, data.species, data.slug])
    : joinNonEmpty([data.species, data.slug]);

  const hasSubtitle = subtitle.length > 0;
  const topCenterY = hasSubtitle ? frame.topCenterY : frame.h / 2;
  const rightEdge = frame.rightX + frame.rightW;
  const gap = Math.max(6, frame.h * 0.14);

  let standingTriangle: StatusCardTriangleIndicator | null = null;
  let nameX = frame.rightX;
  if (data.standing !== 0) {
    const triSize = Math.max(7, Math.round(frame.nameFontSize * 0.54));
    const halfW = triSize * 0.56;
    const halfH = triSize * 0.48;
    const cx = frame.rightX + halfW;
    const cy = topCenterY;
    standingTriangle =
      data.standing > 0
        ? {
            color: STATUS_CARD_THEME.good,
            points: [cx, cy - halfH, cx + halfW, cy + halfH, cx - halfW, cy + halfH],
          }
        : {
            color: STATUS_CARD_THEME.stress,
            points: [cx - halfW, cy - halfH, cx + halfW, cy - halfH, cx, cy + halfH],
          };
    nameX = frame.rightX + halfW * 2 + Math.max(5, frame.h * 0.09);
  }

  let cohortHarmRow: StatusCardPipRowLayout | null = null;
  let cohortArmorRow: StatusCardPipRowLayout | null = null;
  let topRightText: StatusCardTextSlot | null = null;
  let rightReservedX = rightEdge;

  if (data.isCohort) {
    const pipH = Math.max(8, frame.topH * 0.8);
    const cohortZoneX = frame.rightX + frame.rightW * 0.54;
    const harmZoneW = frame.rightW * 0.25;
    const armorX = cohortZoneX + harmZoneW + Math.max(6, frame.rightW * 0.02);
    const armorZoneW = Math.max(24, rightEdge - armorX);

    cohortHarmRow = buildPipRowLayout(
      data.cohortHarm,
      2,
      cohortZoneX,
      harmZoneW,
      frame.labelFontSize * 3.1,
      topCenterY,
      pipH,
      frame.labelFontSize,
      {
        filledColor: STATUS_CARD_THEME.stress,
        filledBorderColor: STATUS_CARD_THEME.stress,
        unfilledFillColor: STATUS_CARD_THEME.bg,
        unfilledBorderColor: STATUS_CARD_THEME.stress,
        unfilledGlow: false,
      },
    );
    cohortArmorRow = buildPipRowLayout(
      data.cohortArmor ? 1 : 0,
      1,
      armorX,
      armorZoneW,
      frame.labelFontSize * 3.6,
      topCenterY,
      pipH,
      frame.labelFontSize,
      {
        filledColor: STATUS_CARD_THEME.text,
        filledBorderColor: STATUS_CARD_THEME.textMuted,
        unfilledFillColor: STATUS_CARD_THEME.bg,
        unfilledBorderColor: STATUS_CARD_THEME.textMuted,
        unfilledGlow: false,
      },
    );
    rightReservedX = cohortZoneX - gap;
  } else if (factionDisplay.length > 0) {
    const maxW = frame.rightW * 0.46;
    topRightText = {
      text: factionDisplay,
      x: rightEdge,
      y: topCenterY,
      fontSize: Math.max(9, Math.round(frame.labelFontSize * 1.05)),
      maxWidth: maxW,
      color: STATUS_CARD_THEME.textMuted,
      align: "right",
      bold: true,
      role: "label",
    };
    rightReservedX = rightEdge - maxW - gap;
  }

  const nameMaxWidth = Math.max(30, rightReservedX - nameX);
  const subtitleText: StatusCardTextSlot | null = hasSubtitle
    ? {
        text: subtitle,
        x: frame.rightX,
        y: frame.bottomCenterY,
        fontSize: frame.labelFontSize,
        maxWidth: frame.rightW,
        color: STATUS_CARD_THEME.textMuted,
        align: "left",
        bold: false,
        role: "body",
      }
    : null;

  return {
    portraitRect: frame.portraitRect,
    standingTriangle,
    nameX,
    nameY: topCenterY,
    nameFontSize: frame.nameFontSize,
    nameMaxWidth,
    topRightText,
    subtitleText,
    cohortHarmRow,
    cohortArmorRow,
  };
}

/**
 * Resolve a Faction's highest recorded Crew relationship status (`-3..+3`), or `null` if none exists.
 *
 * @param factionRef - Target Faction `{ id, uuid }`.
 * @param factionRelations - Faction's own `relations` array.
 * @param crews - World Crews with `relations`.
 * @returns Highest recorded Crew status, or `null` when unrelated.
 */
export function resolveFactionCrewStatus(
  factionRef: { readonly id: string; readonly uuid: string },
  factionRelations: ReadonlyArray<{ readonly actorUuid: string; readonly status: number }>,
  crews: StatusCardWorldSnapshot["crews"],
): number | null {
  let best: number | null = null;
  for (const crew of crews) {
    for (const rel of crew.relations ?? []) {
      if (!matchesActorRef(rel.actorUuid, factionRef)) continue;
      if (best === null || rel.status > best) best = rel.status;
    }
    for (const rel of factionRelations) {
      if (!matchesActorRef(rel.actorUuid, crew)) continue;
      if (best === null || rel.status > best) best = rel.status;
    }
  }
  return best;
}

/**
 * Extract pure `FactionStatusCardData` from a `faction` Actor snapshot, world context, and token texture.
 *
 * @param actor - Faction actor snapshot.
 * @param world - Snapshot of world Characters, Crews, and Factions.
 * @param tokenTextureSrc - Token's `texture.src` path.
 * @returns Normalized `FactionStatusCardData`.
 */
export function buildFactionStatusCardSnapshot(
  actor: {
    readonly id?: string;
    readonly uuid?: string;
    readonly name?: string;
    readonly img?: string;
    readonly system?: {
      readonly slug?: string;
      readonly tier?: number;
      readonly category?: unknown;
      readonly parentUuid?: string;
      readonly relations?: ReadonlyArray<{ readonly actorUuid: string; readonly status: number }>;
    };
  },
  world: StatusCardWorldSnapshot,
  tokenTextureSrc?: string | null,
): FactionStatusCardData {
  const sys = actor.system ?? {};
  const tierRaw = Number(sys.tier ?? 1);
  const tier = Number.isFinite(tierRaw) ? Math.max(1, Math.min(5, Math.trunc(tierRaw))) : 1;
  const category = normalizeFactionCategory(sys.category);
  const categoryLabel = category === "other" ? "" : FACTION_CATEGORY_LABELS[category];
  const parentUuid = (sys.parentUuid ?? "").trim();
  const parentDoc = parentUuid
    ? world.factions.find((f) => matchesActorRef(parentUuid, f))
    : undefined;
  const crewStatus =
    actor.id || actor.uuid
      ? resolveFactionCrewStatus(
          { id: actor.id ?? "", uuid: actor.uuid ?? "" },
          sys.relations ?? [],
          world.crews,
        )
      : null;

  return {
    name: (actor.name ?? "Faction").trim() || "Faction",
    portraitSrc: resolveStatusCardPortraitSrc(tokenTextureSrc, actor.img),
    tier,
    categoryLabel,
    parentName: (parentDoc?.name ?? "").trim(),
    slug: (sys.slug ?? "").trim(),
    crewStatus,
  };
}

/**
 * Compute transparent `6:1` layout geometry for a Faction Status Card.
 *
 * @param widthPx - Token width in canvas pixels.
 * @param heightPx - Token height in canvas pixels.
 * @param data - Pure Faction status snapshot.
 * @returns Precomputed Faction card layout.
 */
export function computeFactionStatusCardLayout(
  widthPx: number,
  heightPx: number,
  data: FactionStatusCardData,
): FactionStatusCardLayout {
  const frame = computeCardFrame(widthPx, heightPx, data.portraitSrc);
  const subtitle = joinNonEmpty([data.categoryLabel, data.parentName, data.slug]);
  const hasSubtitle = subtitle.length > 0;
  const topCenterY = hasSubtitle ? frame.topCenterY : frame.h / 2;
  const rightEdge = frame.rightX + frame.rightW;
  const metaFontSize = Math.max(9, Math.round(frame.labelFontSize * 1.1));
  const gap = Math.max(6, frame.h * 0.14);

  let statusText: StatusCardTextSlot | null = null;
  let tierAnchorX = rightEdge;
  if (data.crewStatus !== null && data.crewStatus !== 0) {
    const formatted = data.crewStatus > 0 ? `+${data.crewStatus}` : `${data.crewStatus}`;
    const statusColor =
      data.crewStatus > 0
        ? STATUS_CARD_THEME.good
        : data.crewStatus <= -3
          ? STATUS_CARD_THEME.stress
          : STATUS_CARD_THEME.accent;
    const statusMaxW = metaFontSize * 2.4;
    statusText = {
      text: formatted,
      x: rightEdge,
      y: topCenterY,
      fontSize: metaFontSize,
      maxWidth: statusMaxW,
      color: statusColor,
      align: "right",
      bold: true,
      role: "label",
    };
    tierAnchorX = rightEdge - statusMaxW - Math.max(6, frame.rightW * 0.02);
  }

  const tierMaxW = metaFontSize * 4.2;
  const tierText: StatusCardTextSlot = {
    text: `TIER ${data.tier}`,
    x: tierAnchorX,
    y: topCenterY,
    fontSize: metaFontSize,
    maxWidth: tierMaxW,
    color: STATUS_CARD_THEME.textMuted,
    align: "right",
    bold: true,
    role: "label",
  };

  const nameMaxWidth = Math.max(30, tierAnchorX - tierMaxW - gap - frame.rightX);
  const subtitleText: StatusCardTextSlot | null = hasSubtitle
    ? {
        text: subtitle,
        x: frame.rightX,
        y: frame.bottomCenterY,
        fontSize: frame.labelFontSize,
        maxWidth: frame.rightW,
        color: STATUS_CARD_THEME.textMuted,
        align: "left",
        bold: false,
        role: "body",
      }
    : null;

  return {
    portraitRect: frame.portraitRect,
    nameX: frame.rightX,
    nameY: topCenterY,
    nameFontSize: frame.nameFontSize,
    nameMaxWidth,
    tierText,
    statusText,
    subtitleText,
  };
}

/**
 * Extract pure `ZoneStatusCardData` from a `zone` Actor snapshot and optional token texture.
 *
 * @param actor - Zone actor snapshot.
 * @param tokenTextureSrc - Token's `texture.src` path.
 * @returns Normalized `ZoneStatusCardData`.
 */
export function buildZoneStatusCardSnapshot(
  actor: {
    readonly name?: string;
    readonly img?: string;
    readonly system?: {
      readonly slug?: string;
      readonly location?: string;
      readonly heat?: number;
      readonly known?: boolean;
      readonly rep?: number;
    };
  },
  tokenTextureSrc?: string | null,
): ZoneStatusCardData {
  const sys = actor.system ?? {};
  const heatRaw = Number(sys.heat ?? 0);
  const repRaw = Number(sys.rep ?? 0);
  const heat = Number.isFinite(heatRaw) ? Math.max(0, Math.min(ZONE_MAX_HEAT, Math.trunc(heatRaw))) : 0;
  const rep = Number.isFinite(repRaw) ? Math.max(0, Math.min(ZONE_MAX_REP, Math.trunc(repRaw))) : 0;

  return {
    name: (actor.name ?? "Zone").trim() || "Zone",
    portraitSrc: resolveStatusCardPortraitSrc(tokenTextureSrc, actor.img),
    location: (sys.location ?? "").trim(),
    slug: (sys.slug ?? "").trim(),
    heat,
    heatMax: ZONE_MAX_HEAT,
    known: sys.known === true,
    rep,
    repMax: ZONE_MAX_REP,
  };
}

/**
 * Compute transparent `6:1` layout geometry for a Zone Status Card
 * (`Name + KNOWN / Location • Slug` on top; `HEAT` + `REP` pip tracks side-by-side on bottom).
 *
 * @param widthPx - Token width in canvas pixels.
 * @param heightPx - Token height in canvas pixels.
 * @param data - Pure Zone status snapshot.
 * @returns Precomputed Zone card layout.
 */
export function computeZoneStatusCardLayout(
  widthPx: number,
  heightPx: number,
  data: ZoneStatusCardData,
): ZoneStatusCardLayout {
  const frame = computeCardFrame(widthPx, heightPx, data.portraitSrc);
  const rightEdge = frame.rightX + frame.rightW;
  const metaFontSize = Math.max(8, frame.labelFontSize);
  const gap = Math.max(6, frame.h * 0.14);

  let knownText: StatusCardTextSlot | null = null;
  let metaRightX = rightEdge;
  if (data.known) {
    const knownW = metaFontSize * 4.3;
    knownText = {
      text: "KNOWN",
      x: rightEdge,
      y: frame.topCenterY,
      fontSize: metaFontSize,
      maxWidth: knownW,
      color: STATUS_CARD_THEME.accent,
      align: "right",
      bold: true,
      role: "label",
    };
    metaRightX = rightEdge - knownW - Math.max(6, frame.rightW * 0.02);
  }

  const metaStr = joinNonEmpty([data.location, data.slug]);
  let metaText: StatusCardTextSlot | null = null;
  let rightReservedX = metaRightX;
  if (metaStr.length > 0) {
    const metaMaxW = Math.min(frame.rightW * 0.36, Math.max(24, metaRightX - frame.rightX - frame.rightW * 0.42));
    metaText = {
      text: metaStr,
      x: metaRightX,
      y: frame.topCenterY,
      fontSize: metaFontSize,
      maxWidth: metaMaxW,
      color: STATUS_CARD_THEME.textMuted,
      align: "right",
      bold: false,
      role: "body",
    };
    rightReservedX = metaRightX - metaMaxW;
  }

  const nameMaxWidth = Math.max(
    30,
    (knownText || metaText ? rightReservedX - gap : rightEdge) - frame.rightX,
  );

  // Bottom band: HEAT (0..8) on left, REP (0..6) on right
  const sectionGap = Math.max(6, frame.rightW * 0.02);
  const repX = frame.rightX + frame.rightW * 0.56;
  const heatZoneW = Math.max(30, repX - frame.rightX - sectionGap);
  const repZoneW = Math.max(24, rightEdge - repX);

  const heatColor = data.known ? STATUS_CARD_THEME.stress : STATUS_CARD_THEME.accent;
  const heatRow = buildPipRowLayout(
    data.heat,
    data.heatMax,
    frame.rightX,
    heatZoneW,
    frame.labelFontSize * 3.1,
    frame.bottomCenterY,
    frame.bottomH,
    frame.labelFontSize,
    {
      filledColor: heatColor,
      filledBorderColor: heatColor,
      unfilledFillColor: STATUS_CARD_THEME.bg,
      unfilledBorderColor: heatColor,
      unfilledGlow: data.known,
    },
  );

  const repRow = buildPipRowLayout(
    data.rep,
    data.repMax,
    repX,
    repZoneW,
    frame.labelFontSize * 2.6,
    frame.bottomCenterY,
    frame.bottomH,
    frame.labelFontSize,
    {
      filledColor: STATUS_CARD_THEME.good,
      filledBorderColor: STATUS_CARD_THEME.good,
      unfilledFillColor: STATUS_CARD_THEME.bg,
      unfilledBorderColor: STATUS_CARD_THEME.good,
      unfilledGlow: false,
    },
  );

  return {
    portraitRect: frame.portraitRect,
    nameX: frame.rightX,
    nameY: frame.topCenterY,
    nameFontSize: frame.nameFontSize,
    nameMaxWidth,
    knownText,
    metaText,
    heatRow,
    repRow,
  };
}
