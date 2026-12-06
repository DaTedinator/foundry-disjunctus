import {
  FACTION_CATEGORY_LABELS,
  type Standing,
  normalizeFactionCategory,
} from "../data/constants.js";
import { DEFAULT_FONT_SELECTION, buildFontStack } from "./fonts.js";
import { isDefaultDocumentImage } from "./text.js";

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
  downtimeBlue: 0x38a5e0,
  inactiveIcon: 0x5c6b80,
  pillBg: 0x151920,
} as const;

export interface StatusCardRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface StatusCardBoxRect extends StatusCardRect {
  readonly filled: boolean;
}

export interface StatusCardPipRowLayout {
  readonly labelX: number;
  readonly labelY: number;
  readonly labelFontSize: number;
  readonly labelMaxWidth: number;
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

export interface StatusCardTextSlot {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly fontSize: number;
  readonly maxWidth: number;
  readonly color: number;
  readonly align: "left" | "right" | "center";
  readonly bold?: boolean;
  readonly role?: "label" | "body" | "title";
}

export interface StatusCardPillBadge {
  readonly rect: StatusCardRect;
  readonly text: string;
  readonly fontSize: number;
  readonly active: boolean;
  readonly fillColor: number;
  readonly borderColor: number;
  readonly textColor: number;
  readonly glow?: boolean;
}

export interface StatusCardIconBadge {
  readonly kind: "merchant" | "tutor" | "vicePurveyor" | "allyFlag" | "atWar" | "locationPin";
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly color: number;
  readonly active: boolean;
}

export interface StatusCardWorldSnapshot {
  readonly characters: ReadonlyArray<{
    readonly id: string;
    readonly uuid: string;
    readonly contacts?: ReadonlyArray<{ readonly actorUuid: string; readonly standing: Standing }>;
    readonly vicePurveyors?: readonly string[];
  }>;
  readonly crews: ReadonlyArray<{
    readonly id: string;
    readonly uuid: string;
    readonly name?: string;
    readonly activeZoneUuid?: string;
    readonly zones?: readonly string[];
    readonly contacts?: ReadonlyArray<{ readonly actorUuid: string; readonly standing: Standing }>;
    readonly relations?: ReadonlyArray<{ readonly actorUuid: string; readonly status: number }>;
    readonly armoryItems?: ReadonlyArray<{
      readonly id: string;
      readonly name: string;
      readonly type: string;
      readonly system: Record<string, unknown>;
    }>;
  }>;
  readonly factions: ReadonlyArray<{
    readonly id: string;
    readonly uuid: string;
    readonly name?: string;
  }>;
  readonly npcs?: ReadonlyArray<{
    readonly id: string;
    readonly uuid: string;
    readonly name: string;
    readonly system?: Record<string, unknown>;
  }>;
  readonly zones?: ReadonlyArray<{
    readonly id: string;
    readonly uuid: string;
    readonly name: string;
    readonly known?: boolean;
    readonly pointOfContactUuid?: string;
    readonly npcs?: ReadonlyArray<{ readonly actorUuid: string; readonly role: string }>;
    readonly tutors?: ReadonlyArray<{ readonly actorUuid: string; readonly unlocked: boolean }>;
    readonly merchants?: ReadonlyArray<{ readonly actorUuid: string; readonly unlocked: boolean }>;
    readonly medics?: ReadonlyArray<{ readonly actorUuid: string; readonly unlocked: boolean }>;
  }>;
  readonly supplyClocks?: ReadonlyArray<{
    readonly id: string;
    readonly uuid: string;
    readonly name: string;
    readonly supplyNpcs?: readonly string[];
    readonly gearItems?: ReadonlyArray<{
      readonly id: string;
      readonly name: string;
      readonly type: string;
      readonly system: Record<string, unknown>;
    }>;
  }>;
}

export interface CardFrame {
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

function isUsablePortraitImage(src: string | null | undefined): src is string {
  if (typeof src !== "string") return false;
  const trimmed = src.trim();
  if (!trimmed || isDefaultDocumentImage(trimmed)) return false;
  return !/\.svg(\?.*)?$/i.test(trimmed);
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
 * Compute proportional single-row card frame metrics for `(widthPx, heightPx)` and optional portrait.
 * Tuned so 80px grid cards (`320×80`, `400×80`) remain legible and balanced.
 *
 * @param widthPx - Token width in canvas pixels.
 * @param heightPx - Token height in canvas pixels.
 * @param portraitSrc - Optional resolved portrait path (null omits portrait box).
 * @param leftIndent - Optional horizontal indent (e.g., Subfaction card indent).
 * @returns Computed frame geometry.
 */
export function computeCardFrame(
  widthPx: number,
  heightPx: number,
  portraitSrc: string | null,
  leftIndent = 0,
): CardFrame {
  const w = Math.max(60, widthPx);
  const h = Math.max(24, heightPx);
  const pad = Math.max(2, h * 0.045);
  const innerH = Math.max(18, h - pad * 2);

  let portraitRect: StatusCardPortraitRect | null = null;
  let rightX = pad + leftIndent;
  if (portraitSrc !== null) {
    const portraitSize = Math.max(16, Math.min(innerH, w * 0.22));
    portraitRect = {
      x: pad + leftIndent,
      y: (h - portraitSize) / 2,
      size: portraitSize,
      radius: Math.max(2, Math.round(portraitSize * 0.06)),
    };
    rightX = portraitRect.x + portraitSize + Math.max(5, h * 0.11);
  }
  const rightW = Math.max(40, w - pad - rightX);

  const topH = innerH * 0.47;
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
    labelFontSize: Math.max(8, Math.round(bottomH * 0.48)),
  };
}

export interface PipRowColors {
  readonly filledColor: number;
  readonly filledBorderColor: number;
  readonly unfilledFillColor: number;
  readonly unfilledBorderColor: number;
  readonly unfilledGlow: boolean;
}

/**
 * Compute proportional vertical pip boxes alongside a left label.
 *
 * @param filledCount - Number of filled pips (`0..totalCount`).
 * @param totalCount - Total pip boxes.
 * @param zoneX - Horizontal origin of label + boxes.
 * @param zoneW - Total width budget.
 * @param labelW - Width reserved for the label prefix.
 * @param rowCenterY - Vertical center Y.
 * @param rowH - Row height budget.
 * @param labelFontSize - Label font size in pixels.
 * @param colors - Filled and unfilled color palette.
 * @returns Precomputed `StatusCardPipRowLayout`.
 */
export function buildPipRowLayout(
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
  const safeLabelW = Math.min(labelW, zoneW * 0.45);
  const boxesStartX = zoneX + safeLabelW;
  const boxesAvailW = Math.max(8, zoneW - safeLabelW);
  const boxCount = Math.max(1, totalCount);
  const pipH = Math.max(8, rowH * 0.84);
  const idealPipW = pipH * (22 / 38);
  const baseGap = Math.max(1.5, Math.min(4.5, pipH * 0.14));
  const gap =
    boxCount > 1 ? Math.min(baseGap, (boxesAvailW * 0.32) / (boxCount - 1)) : 0;
  const pipW = Math.max(1.5, Math.min(idealPipW, (boxesAvailW - gap * (boxCount - 1)) / boxCount));
  const pipRadius = Math.max(1, Math.min(3.5, pipW * 0.25));
  const pipBorderWidth = Math.max(1.15, Math.min(2.25, pipH * 0.08));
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
    labelMaxWidth: Math.max(8, safeLabelW - 4),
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

/**
 * Join non-empty trimmed strings with a display separator.
 */
export function joinNonEmpty(parts: ReadonlyArray<string>, sep = "  •  "): string {
  return parts
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .join(sep);
}

/**
 * Resolve normalized Faction category label (`""` when `"other"`).
 */
export function resolveCategoryLabel(categoryRaw: unknown): string {
  const cat = normalizeFactionCategory(categoryRaw);
  return cat === "other" ? "" : FACTION_CATEGORY_LABELS[cat];
}
