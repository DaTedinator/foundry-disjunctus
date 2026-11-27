import {
  CLOCK_CATEGORY_META,
  MAX_CLOCK_SEGMENTS,
  normalizeClockCategory,
  type ClockCategory,
  type ClockCount,
  type ClockType,
} from "../data/constants.js";

/**
 * Editable visual geometry configuration for Clock SVG and Track rendering.
 * Adjust these values to tweak clock dimensions without changing logic.
 */
export const CLOCK_STYLE_CONFIG = {
  viewBoxSize: 48,
  center: 24,
  radius: 22,
  listPreviewSize: 42,
  listGridSize: 22,
  sheetPreviewSize: 84,
} as const;

/**
 * Runtime state of a Clock document's system data.
 */
export interface ClockState {
  readonly value: number;
  readonly max: number;
  readonly count: ClockCount;
  readonly type: ClockType;
  readonly category?: ClockCategory;
}

/**
 * Renderable sub-clock or track segment descriptor.
 */
export interface SubClockView {
  readonly index: number;
  readonly filled: number;
  readonly max: number;
  readonly wedges: ReadonlyArray<{
    readonly index: number;
    readonly filled: boolean;
    readonly pathData: string;
  }>;
}

/**
 * Clamp per-clock segments into `1..MAX_CLOCK_SEGMENTS` (`1..12`).
 *
 * @param maxPerClock - Requested segments per individual clock.
 * @returns Clamped integer segment count (`1..12`).
 */
export function clampClockSegments(maxPerClock: number): number {
  if (!Number.isFinite(maxPerClock)) return 4;
  return Math.max(1, Math.min(MAX_CLOCK_SEGMENTS, Math.round(maxPerClock)));
}

/**
 * Compute the total segment capacity across all grouped sub-clocks.
 *
 * @param maxPerClock - Segment count per individual clock (`1..12`).
 * @param count - Number of grouped clocks (`1..4`).
 * @returns Total maximum progress value.
 */
export function getTotalClockCapacity(maxPerClock: number, count: ClockCount): number {
  return clampClockSegments(maxPerClock) * count;
}

/**
 * Clamp a clock progress value into `[0, clampClockSegments(maxPerClock) * count]`.
 *
 * @param value - Proposed progress value.
 * @param maxPerClock - Segment count per individual clock (`1..12`).
 * @param count - Number of grouped clocks (`1..4`).
 * @returns Clamped integer progress value.
 */
export function clampClockValue(value: number, maxPerClock: number, count: ClockCount): number {
  const totalMax = getTotalClockCapacity(maxPerClock, count);
  return Math.max(0, Math.min(totalMax, Math.round(value)));
}

/**
 * Purely advance or rewind a clock by `delta` segments.
 *
 * @param state - Current clock state.
 * @param delta - Segment change (positive or negative).
 * @returns New clamped progress value.
 */
export function advanceClockValue(state: Pick<ClockState, "value" | "max" | "count">, delta: number): number {
  return clampClockValue(state.value + delta, state.max, state.count);
}

/**
 * Build an SVG wedge path for slice `index` of a `max`-segment circle
 * starting at 12 o'clock (`-Math.PI / 2`).
 *
 * @param index - Zero-based slice index.
 * @param max - Total slices in the circle (`1..12`).
 * @param radius - Circle radius in SVG user units.
 * @param center - Circle center coordinate `(center, center)`.
 * @returns SVG `<path d="...">` string.
 */
export function buildClockWedgePath(
  index: number,
  max: number,
  radius: number = CLOCK_STYLE_CONFIG.radius,
  center: number = CLOCK_STYLE_CONFIG.center,
): string {
  if (max <= 1) {
    return `M ${center} ${center - radius} A ${radius} ${radius} 0 1 1 ${center - 0.01} ${center - radius} Z`;
  }
  const startAngle = (index * 2 * Math.PI) / max - Math.PI / 2;
  const endAngle = ((index + 1) * 2 * Math.PI) / max - Math.PI / 2;
  const x1 = center + radius * Math.cos(startAngle);
  const y1 = center + radius * Math.sin(startAngle);
  const x2 = center + radius * Math.cos(endAngle);
  const y2 = center + radius * Math.sin(endAngle);
  const largeArc = (2 * Math.PI) / max > Math.PI ? 1 : 0;
  return `M ${center} ${center} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
}

/**
 * Partition a grouped clock's total progress into `1..4` individual sub-clocks
 * with precomputed SVG wedge paths and filled flags.
 *
 * @param state - Clock state (`value`, `max`, `count`).
 * @returns Array of sub-clock view descriptors.
 */
export function buildSubClocks(state: Pick<ClockState, "value" | "max" | "count">): SubClockView[] {
  const maxPerClock = clampClockSegments(state.max);
  let remaining = clampClockValue(state.value, maxPerClock, state.count);
  const subClocks: SubClockView[] = [];

  for (let c = 0; c < state.count; c++) {
    const filled = Math.min(maxPerClock, remaining);
    remaining -= filled;
    const wedges = Array.from({ length: maxPerClock }, (_, i) => ({
      index: i,
      filled: i < filled,
      pathData: buildClockWedgePath(i, maxPerClock),
    }));
    subClocks.push({
      index: c,
      filled,
      max: maxPerClock,
      wedges,
    });
  }

  return subClocks;
}

/**
 * Normalized view-model for rendering a `clock` Actor in lists or sheets.
 */
export interface ClockViewData {
  readonly id: string;
  readonly uuid: string;
  readonly name: string;
  readonly description: string;
  readonly value: number;
  readonly max: number;
  readonly totalMax: number;
  readonly count: ClockCount;
  readonly isTrack: boolean;
  readonly category: ClockCategory;
  readonly categoryLabel: string;
  readonly folderType: string;
  readonly folderSubtype: string;
  readonly isOwner: boolean;
  readonly subClocks: SubClockView[];
}

/**
 * Extract and normalize clock fields from a Foundry `clock` Actor into a view-model.
 *
 * @param actor - Foundry Actor with `type === "clock"`.
 * @returns Normalized `ClockViewData`.
 */
export function toClockViewData(actor: Actor): ClockViewData {
  const sys = actor.system;
  const max = clampClockSegments(typeof sys.max === "number" ? sys.max : 4);
  const rawCount = typeof sys.count === "number" ? sys.count : 1;
  const count = ([1, 2, 3, 4].includes(rawCount) ? rawCount : 1) as ClockCount;
  const value = clampClockValue(typeof sys.value === "number" ? sys.value : 0, max, count);
  const type = (sys.type === "track" ? "track" : "clock") as ClockType;
  const category = normalizeClockCategory(sys.category);
  const meta = CLOCK_CATEGORY_META[category];

  return {
    id: actor.id,
    uuid: actor.uuid,
    name: actor.name,
    description: typeof sys.description === "string" ? sys.description : "",
    value,
    max,
    totalMax: getTotalClockCapacity(max, count),
    count,
    isTrack: type === "track",
    category,
    categoryLabel: meta.label,
    folderType: meta.folderType,
    folderSubtype: meta.folderSubtype,
    isOwner: actor.isOwner,
    subClocks: buildSubClocks({ value, max, count }),
  };
}
