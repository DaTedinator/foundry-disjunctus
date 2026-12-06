import { DEFAULT_XP_PER_LEVEL, matchesActorRef } from "../data/constants.js";
import { willOverindulge } from "./downtime.js";
import { collectAvailableTutorUuids } from "./relations.js";
import { computeCarriedLoad } from "./rolls.js";
import { getActorSelectedTutorUuid } from "./status-card-modes.js";
import { isSupplyNpcUsableInActiveZone, makeSupplyCarryKey } from "./supply.js";
import {
  STATUS_CARD_THEME,
  buildPipRowLayout,
  computeCardFrame,
  resolveStatusCardPortraitSrc,
  type StatusCardPillBadge,
  type StatusCardPipRowLayout,
  type StatusCardPortraitRect,
  type StatusCardRect,
  type StatusCardTextSlot,
  type StatusCardWorldSnapshot,
} from "./status-card-primitives.js";

export interface StatusCardHarmCounts {
  readonly l1: number;
  readonly l2: number;
  readonly l3: number;
  readonly l4: number;
}

export interface StatusCardHarmItemSnapshot {
  readonly index: number;
  readonly level: number;
  readonly label: string;
  readonly toughedOut: boolean;
}

export interface CharacterCarriedGearSnapshot {
  readonly name: string;
  readonly load: number;
  readonly fine: boolean;
  readonly isSupply: boolean;
}

export interface CharacterAvailableTutorSnapshot {
  readonly uuid: string;
  readonly name: string;
  readonly supplyClockUuid: string;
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

export interface CharacterStatusCardData extends StatusCardData {
  readonly forceSensitive: boolean;
  readonly traumaConditions: readonly string[];
  readonly harmEntries: readonly StatusCardHarmItemSnapshot[];
  readonly edgeValue: number;
  readonly loadSelected: "" | "discreet" | "conspicuous";
  readonly carriedLoad: number;
  readonly loadMax: number;
  readonly carriedItems: readonly CharacterCarriedGearSnapshot[];
  readonly downtimeActionsTaken: number;
  readonly downtimeExtraCoinActions: number;
  readonly downtimeSpendCoin: boolean;
  readonly willOverindulge: boolean;
  readonly hasHarms: boolean;
  readonly readyToLevel: boolean;
  readonly availableTutors: readonly CharacterAvailableTutorSnapshot[];
  readonly selectedTutorUuid: string;
  readonly selectedTutorName: string;
  readonly selectedTutorSupplyClockUuid: string;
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

export interface StatusCardHarmRowLayout {
  readonly labelX: number;
  readonly labelY: number;
  readonly labelFontSize: number;
  readonly labelMaxWidth: number;
  readonly isEmpty: boolean;
  readonly emptyX: number;
  readonly emptyY: number;
  readonly groups: readonly StatusCardHarmGroupLayout[];
}

export interface StatusCardLayout {
  readonly nameX: number;
  readonly nameY: number;
  readonly nameFontSize: number;
  readonly nameMaxWidth: number;
  readonly portraitRect: StatusCardPortraitRect | null;
  readonly temptedPill: StatusCardPillBadge | null;
  readonly edgeText: StatusCardTextSlot | null;
  readonly stressRow: StatusCardPipRowLayout;
  readonly traumaRow: StatusCardPipRowLayout;
  readonly harmRow: StatusCardHarmRowLayout;
}

export interface CharacterInvokeEntrySlot {
  readonly kind: "harm" | "trauma";
  readonly rect: StatusCardRect;
  readonly text: string;
  readonly fontSize: number;
  readonly color: number;
  readonly harmIndex?: number;
  readonly level?: number;
  readonly condition?: string;
}

export interface CharacterCarriedItemSlot {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly maxWidth: number;
  readonly fontSize: number;
  readonly color: number;
}

export interface CharacterFullLayout {
  readonly portraitRect: StatusCardPortraitRect | null;
  readonly nameX: number;
  readonly nameY: number;
  readonly nameFontSize: number;
  readonly nameMaxWidth: number;
  readonly temptedPill: StatusCardPillBadge | null;
  readonly edgeText: StatusCardTextSlot;
  readonly loadText: StatusCardTextSlot | null;
  readonly stressRow: StatusCardPipRowLayout;
  readonly dividerH: { readonly x1: number; readonly y: number; readonly x2: number };
  readonly dividerV: { readonly x: number; readonly y1: number; readonly y2: number };
  readonly harmHeader: StatusCardTextSlot;
  readonly harmEntries: readonly CharacterInvokeEntrySlot[];
  readonly harmEmptyText: StatusCardTextSlot | null;
  readonly traumaHeader: StatusCardTextSlot;
  readonly traumaEntries: readonly CharacterInvokeEntrySlot[];
  readonly traumaEmptyText: StatusCardTextSlot | null;
  readonly itemsHeader: StatusCardTextSlot;
  readonly itemLines: readonly CharacterCarriedItemSlot[];
  readonly itemsEmptyText: StatusCardTextSlot | null;
}

export interface CharacterDowntimeActionPip {
  readonly kind: "free" | "coin";
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
  readonly borderWidth: number;
  readonly filled: boolean;
  readonly fillColor: number;
  readonly borderColor: number;
}

export interface CharacterDowntimeLayout {
  readonly portraitRect: StatusCardPortraitRect | null;
  readonly nameX: number;
  readonly nameY: number;
  readonly nameFontSize: number;
  readonly nameMaxWidth: number;
  readonly temptedPill: StatusCardPillBadge | null;
  readonly harmRow: StatusCardHarmRowLayout;
  readonly stressRow: StatusCardPipRowLayout;
  readonly dividerH: { readonly x1: number; readonly y: number; readonly x2: number };
  readonly actionsLabel: StatusCardTextSlot;
  readonly actionPips: readonly CharacterDowntimeActionPip[];
  readonly tutorRow: {
    readonly label: StatusCardTextSlot;
    readonly valueText: StatusCardTextSlot;
    readonly rect: StatusCardRect;
  } | null;
}

function buildHarmCounts(
  entries: ReadonlyArray<{ readonly level?: number; readonly toughedOut?: boolean }>,
): StatusCardHarmCounts {
  let l1 = 0;
  let l2 = 0;
  let l3 = 0;
  let l4 = 0;
  for (const entry of entries) {
    if (entry.toughedOut === true) continue;
    const lvl = Math.trunc(Number(entry.level ?? 0));
    if (lvl === 1) l1 += 1;
    else if (lvl === 2) l2 += 1;
    else if (lvl === 3) l3 += 1;
    else if (lvl >= 4) l4 += 1;
  }
  return { l1, l2, l3, l4 };
}

/**
 * Legacy helper preserving `buildStatusCardSnapshot` signature for Compact card snapshots
 * without requiring a full world context.
 *
 * @param actor - Character actor name/image/system snapshot.
 * @param tokenTextureSrc - Token's `texture.src` path.
 * @returns Normalized `StatusCardData`.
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

  return {
    name: (actor.name ?? "Character").trim() || "Character",
    portraitSrc: resolveStatusCardPortraitSrc(tokenTextureSrc, actor.img),
    stressValue,
    stressMax,
    tempted: sys.tempted === true,
    actualized: sys.actualized === true,
    traumaCount,
    traumaMax,
    harmCounts: buildHarmCounts(sys.harm?.entries ?? []),
  };
}

/**
 * Extract full `CharacterStatusCardData` supporting Compact (`4×1`), Full (`6×2`), and Downtime (`4×2`)
 * layouts, including carried gear (personal + crew armory + supply clock gear, excluding skills),
 * zone-filtered available tutors, persisted selected tutor, and Downtime action/coin pips.
 *
 * @param actor - Character actor snapshot (with embedded items & flags).
 * @param world - Snapshot of world Crews, Zones, NPCs, and Supply Clocks.
 * @param tokenTextureSrc - Token's `texture.src` path.
 * @param xpPerLevel - World XP threshold per level (default `8`).
 * @returns Normalized `CharacterStatusCardData`.
 */
export function buildCharacterCardSnapshot(
  actor: {
    readonly id?: string;
    readonly uuid?: string;
    readonly name?: string;
    readonly img?: string;
    readonly flags?: Record<string, unknown>;
    readonly items?: ReadonlyArray<{
      readonly id?: string;
      readonly name?: string;
      readonly type?: string;
      readonly system?: Record<string, unknown>;
    }>;
    readonly system?: {
      readonly crewUuid?: string;
      readonly forceSensitive?: boolean;
      readonly stress?: { readonly value?: number; readonly max?: number };
      readonly tempted?: boolean;
      readonly actualized?: boolean;
      readonly edge?: { readonly value?: number };
      readonly trauma?: { readonly conditions?: readonly string[]; readonly max?: number };
      readonly harm?: {
        readonly entries?: ReadonlyArray<{
          readonly level?: number;
          readonly label?: string;
          readonly toughedOut?: boolean;
        }>;
      };
      readonly load?: {
        readonly selected?: string;
        readonly discreetMax?: number;
        readonly conspicuousMax?: number;
        readonly carriedArmoryIds?: readonly string[];
        readonly carriedSupplyKeys?: readonly string[];
      };
      readonly clocks?: readonly string[];
      readonly downtime?: {
        readonly actionsTaken?: number;
        readonly extraCoinActions?: number;
        readonly spendCoin?: boolean;
      };
      readonly levelUp?: { readonly xp?: number };
    };
  },
  world: StatusCardWorldSnapshot,
  tokenTextureSrc?: string | null,
  xpPerLevel = DEFAULT_XP_PER_LEVEL,
): CharacterStatusCardData {
  const sys = actor.system ?? {};
  const stressMax = Math.max(1, Math.trunc(Number(sys.stress?.max ?? 6) || 6));
  const stressValue = Math.max(0, Math.min(stressMax, Math.trunc(Number(sys.stress?.value ?? 0) || 0)));
  const traumaConditions = Array.isArray(sys.trauma?.conditions)
    ? sys.trauma.conditions.map((c) => String(c).trim()).filter(Boolean)
    : [];
  const traumaMax = Math.max(1, Math.trunc(Number(sys.trauma?.max ?? 4) || 4));
  const rawHarms = Array.isArray(sys.harm?.entries) ? sys.harm.entries : [];
  const harmEntries: StatusCardHarmItemSnapshot[] = rawHarms.map((e, index) => ({
    index,
    level: Math.max(1, Math.min(4, Math.trunc(Number(e.level ?? 1) || 1))),
    label: (e.label ?? "").trim() || "Harm",
    toughedOut: e.toughedOut === true,
  }));

  const rawEdge = Number(sys.edge?.value ?? 0);
  const edgeValue = Number.isFinite(rawEdge) ? Math.max(0, Math.trunc(rawEdge)) : 0;

  const rawLoadSel = (sys.load?.selected ?? "").trim();
  const loadSelected: "" | "discreet" | "conspicuous" =
    rawLoadSel === "discreet" || rawLoadSel === "conspicuous" ? rawLoadSel : "";
  const discreetMax = Math.max(0, Math.trunc(Number(sys.load?.discreetMax ?? 4) || 0));
  const conspicuousMax = Math.max(0, Math.trunc(Number(sys.load?.conspicuousMax ?? 6) || 0));
  const loadMax =
    loadSelected === "discreet" ? discreetMax : loadSelected === "conspicuous" ? conspicuousMax : 0;

  const carriedArmoryIds = Array.isArray(sys.load?.carriedArmoryIds)
    ? sys.load.carriedArmoryIds.map((id) => String(id))
    : [];
  const carriedSupplyKeys = Array.isArray(sys.load?.carriedSupplyKeys)
    ? sys.load.carriedSupplyKeys.map((k) => String(k))
    : [];
  const carriedArmorySet = new Set(carriedArmoryIds);
  const carriedSupplySet = new Set(carriedSupplyKeys);

  const crewUuid = (sys.crewUuid ?? "").trim();
  const crew = crewUuid
    ? world.crews.find((c) => matchesActorRef(crewUuid, c))
    : world.crews[0];
  const armoryItems = crew?.armoryItems ?? [];
  const activeZoneUuid = (crew?.activeZoneUuid ?? "").trim();

  const worldZones = world.zones ?? [];
  const crewZones = (crew?.zones ?? [])
    .map((zUuid) => worldZones.find((z) => matchesActorRef(zUuid, z)))
    .filter((z): z is NonNullable<typeof z> => z !== undefined);

  const pcClockRefs = Array.isArray(sys.clocks) ? sys.clocks.map((c) => String(c)) : [];
  const linkedSupplyClocks = (world.supplyClocks ?? []).filter((clk) =>
    pcClockRefs.some((ref) => matchesActorRef(ref, clk)),
  );

  const supplyLoadItems: Array<{
    readonly supplyKey: string;
    readonly type: string;
    readonly system: Record<string, unknown>;
  }> = [];
  const carriedItems: CharacterCarriedGearSnapshot[] = [];

  for (const item of armoryItems) {
    if (item.type !== "gear") continue;
    const itemLoad = Math.max(0, Number(item.system?.load ?? 0) || 0);
    if (itemLoad === 0 || carriedArmorySet.has(item.id)) {
      carriedItems.push({
        name: (item.name ?? "Item").trim() || "Item",
        load: itemLoad,
        fine: item.system?.fine === true,
        isSupply: false,
      });
    }
  }

  const personalItems = actor.items ?? [];
  for (const item of personalItems) {
    if (item.type !== "gear") continue;
    const itemLoad = Math.max(0, Number(item.system?.load ?? 0) || 0);
    if (itemLoad === 0 || item.system?.carried === true) {
      carriedItems.push({
        name: (item.name ?? "Item").trim() || "Item",
        load: itemLoad,
        fine: item.system?.fine === true,
        isSupply: false,
      });
    }
  }

  for (const sClk of linkedSupplyClocks) {
    for (const item of sClk.gearItems ?? []) {
      if (item.type !== "gear") continue;
      const supplyKey = makeSupplyCarryKey(sClk.uuid, item.id);
      supplyLoadItems.push({ supplyKey, type: item.type, system: item.system });
      const itemLoad = Math.max(0, Number(item.system?.load ?? 0) || 0);
      if (itemLoad === 0 || carriedSupplySet.has(supplyKey)) {
        carriedItems.push({
          name: (item.name ?? "Supply").trim() || "Supply",
          load: itemLoad,
          fine: item.system?.fine === true,
          isSupply: true,
        });
      }
    }
  }

  const carriedLoad = computeCarriedLoad(
    personalItems.map((i) => ({ type: i.type ?? "", system: i.system ?? {} })),
    armoryItems.map((i) => ({ id: i.id, type: i.type, system: i.system })),
    carriedArmoryIds,
    supplyLoadItems,
    carriedSupplyKeys,
  );

  // Resolve available Tutors (unlocked in active zone / crew zones + usable supply tutors)
  const worldNpcs = world.npcs ?? [];
  const availableTutors: CharacterAvailableTutorSnapshot[] = [];
  const tutorCands = collectAvailableTutorUuids(
    activeZoneUuid,
    crewZones.map((z) => ({ uuid: z.uuid, id: z.id, name: z.name, tutors: z.tutors ?? [] })),
  );
  for (const cand of tutorCands) {
    const npc = worldNpcs.find((n) => matchesActorRef(cand.tutorUuid, n));
    if (!npc) continue;
    availableTutors.push({ uuid: npc.uuid, name: npc.name, supplyClockUuid: "" });
  }

  const supplyZoneSnapshots = worldZones.map((z) => ({
    uuid: z.uuid,
    id: z.id,
    name: z.name,
    pointOfContactUuid: z.pointOfContactUuid ?? "",
    npcs: z.npcs ?? [],
    tutors: z.tutors ?? [],
    merchants: z.merchants ?? [],
    medics: z.medics ?? [],
  }));
  for (const sClk of linkedSupplyClocks) {
    for (const npcUuid of sClk.supplyNpcs ?? []) {
      const npc = worldNpcs.find((n) => matchesActorRef(npcUuid, n));
      if (!npc || npc.system?.isTutor !== true) continue;
      const check = isSupplyNpcUsableInActiveZone(npc, activeZoneUuid, supplyZoneSnapshots);
      if (!check.usable) continue;
      if (!availableTutors.some((t) => matchesActorRef(t.uuid, npc))) {
        availableTutors.push({ uuid: npc.uuid, name: npc.name, supplyClockUuid: sClk.uuid });
      }
    }
  }

  const rawSelectedTutor = getActorSelectedTutorUuid(actor);
  const matchedTutor = rawSelectedTutor
    ? availableTutors.find((t) => matchesActorRef(rawSelectedTutor, { id: t.uuid, uuid: t.uuid }))
    : undefined;

  const actionsTaken = Math.max(0, Math.trunc(Number(sys.downtime?.actionsTaken ?? 0) || 0));
  const extraCoinActions = Math.max(
    0,
    Math.trunc(Number(sys.downtime?.extraCoinActions ?? 0) || 0),
  );
  const xp = Math.max(0, Math.trunc(Number(sys.levelUp?.xp ?? 0) || 0));
  const tempted = sys.tempted === true;

  return {
    name: (actor.name ?? "Character").trim() || "Character",
    portraitSrc: resolveStatusCardPortraitSrc(tokenTextureSrc, actor.img),
    stressValue,
    stressMax,
    tempted,
    actualized: sys.actualized === true,
    forceSensitive: sys.forceSensitive === true,
    traumaConditions,
    traumaCount: traumaConditions.length,
    traumaMax,
    harmEntries,
    harmCounts: buildHarmCounts(rawHarms),
    edgeValue,
    loadSelected,
    carriedLoad,
    loadMax,
    carriedItems,
    downtimeActionsTaken: actionsTaken,
    downtimeExtraCoinActions: extraCoinActions,
    downtimeSpendCoin: sys.downtime?.spendCoin === true,
    willOverindulge: willOverindulge(stressValue, tempted),
    hasHarms: harmEntries.length > 0,
    readyToLevel: xp >= Math.max(1, xpPerLevel),
    availableTutors,
    selectedTutorUuid: matchedTutor?.uuid ?? "",
    selectedTutorName: matchedTutor?.name ?? "",
    selectedTutorSupplyClockUuid: matchedTutor?.supplyClockUuid ?? "",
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

function buildHarmRowGeometry(
  harmCounts: StatusCardHarmCounts,
  zoneX: number,
  zoneW: number,
  centerY: number,
  rowH: number,
  labelFontSize: number,
): StatusCardHarmRowLayout {
  const harmLabelW = Math.min(labelFontSize * 3.8, zoneW * 0.34);
  const harmStartX = zoneX + harmLabelW;
  const harmAvailW = Math.max(12, zoneW - harmLabelW);
  const tallyH = Math.max(7, rowH * 0.62);
  const tallyTopY = centerY - tallyH / 2;
  const baseStepX = Math.max(3, tallyH * 0.34);
  const lvlLabelW = labelFontSize * 1.75;
  const baseGroupGap = Math.max(4, labelFontSize * 0.5);

  const harmLevels: ReadonlyArray<{
    readonly level: 1 | 2 | 3 | 4;
    readonly count: number;
    readonly tallyColor: number;
  }> = [
    { level: 4, count: harmCounts.l4, tallyColor: STATUS_CARD_THEME.harmL3 },
    { level: 3, count: harmCounts.l3, tallyColor: STATUS_CARD_THEME.harmL3 },
    { level: 2, count: harmCounts.l2, tallyColor: STATUS_CARD_THEME.accent },
    { level: 1, count: harmCounts.l1, tallyColor: STATUS_CARD_THEME.textMuted },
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
      ? Math.max(0.28, (harmAvailW - labelOnlyW) / totalBaseTallyAndGapW)
      : 1;
  const stepX = Math.max(1.5, baseStepX * harmCompression);
  const groupGap = Math.max(2, baseGroupGap * harmCompression);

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
      labelY: centerY,
      tallies: strokes,
    });
    cursorX = nextX + groupGap;
  }

  return {
    labelX: zoneX,
    labelY: centerY,
    labelFontSize,
    labelMaxWidth: Math.max(10, harmStartX - zoneX - 3),
    isEmpty: groups.length === 0,
    emptyX: harmStartX,
    emptyY: centerY,
    groups,
  };
}

function buildStressRow(
  stressValue: number,
  stressMax: number,
  tempted: boolean,
  zoneX: number,
  zoneW: number,
  centerY: number,
  rowH: number,
  labelFontSize: number,
): StatusCardPipRowLayout {
  return buildPipRowLayout(
    stressValue,
    stressMax,
    zoneX,
    zoneW,
    labelFontSize * 4.7,
    centerY,
    rowH,
    labelFontSize,
    tempted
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
}

function buildTemptedPill(
  active: boolean,
  rightEdgeX: number,
  centerY: number,
  rowH: number,
): StatusCardPillBadge {
  const pillFont = Math.max(7, Math.round(rowH * 0.34));
  const pillW = Math.max(44, Math.round(pillFont * 5.3));
  const pillH = Math.max(12, Math.round(rowH * 0.56));
  return {
    rect: {
      x: rightEdgeX - pillW,
      y: centerY - pillH / 2,
      width: pillW,
      height: pillH,
    },
    text: "TEMPTED",
    fontSize: pillFont,
    active,
    fillColor: active ? STATUS_CARD_THEME.force : STATUS_CARD_THEME.pillBg,
    borderColor: active ? STATUS_CARD_THEME.force : STATUS_CARD_THEME.border,
    textColor: active ? STATUS_CARD_THEME.text : STATUS_CARD_THEME.textMuted,
    glow: active,
  };
}

/**
 * Compute proportional layout for a Compact PC Status Card (`4×1` = `320×80px` at 80px grid;
 * also powers legacy `computeStatusCardLayout`).
 *
 * Displays: Name, optional Portrait, Stress pips, Tempted pill slot (visible when Tempted or in HUD),
 * Trauma pips, Harm tallies, and Edge (only if `edgeValue > 0`).
 *
 * @param widthPx - Token width in pixels.
 * @param heightPx - Token height in pixels.
 * @param data - PC Compact or full snapshot.
 * @returns Precomputed `StatusCardLayout`.
 */
export function computeCharacterCompactLayout(
  widthPx: number,
  heightPx: number,
  data: StatusCardData & { readonly edgeValue?: number },
): StatusCardLayout {
  const frame = computeCardFrame(widthPx, heightPx, data.portraitSrc);

  // Top band: Name (left) + optional Edge + optional Tempted slot + Harm (right)
  const harmZoneX = frame.rightX + frame.rightW * 0.56;
  const harmZoneW = Math.max(24, frame.rightX + frame.rightW - harmZoneX);
  const gap = Math.max(4, frame.h * 0.08);
  const temptedPill = data.actualized
    ? null
    : buildTemptedPill(data.tempted, harmZoneX - gap, frame.topCenterY, frame.topH);

  let leftReservedRight = temptedPill ? temptedPill.rect.x - gap : harmZoneX - gap;
  const edgeValue = Math.max(0, Math.trunc(data.edgeValue ?? 0));
  let edgeText: StatusCardTextSlot | null = null;
  if (edgeValue > 0) {
    const edgeFont = Math.max(8, Math.round(frame.labelFontSize * 0.92));
    const edgeMaxW = edgeFont * 4.4;
    edgeText = {
      text: `EDGE ${edgeValue}`,
      x: leftReservedRight,
      y: frame.topCenterY,
      fontSize: edgeFont,
      maxWidth: edgeMaxW,
      color: STATUS_CARD_THEME.accent,
      align: "right",
      bold: true,
      role: "label",
    };
    leftReservedRight -= edgeMaxW + gap;
  }

  const nameX = frame.rightX;
  const nameY = frame.topCenterY;
  const nameMaxWidth = Math.max(28, leftReservedRight - frame.rightX);
  const harmRow = buildHarmRowGeometry(
    data.harmCounts,
    harmZoneX,
    harmZoneW,
    frame.topCenterY,
    frame.topH,
    frame.labelFontSize,
  );

  // Bottom band: Stress (left) + Trauma (right)
  const sectionGap = Math.max(5, frame.rightW * 0.02);
  const traumaX = frame.rightX + frame.rightW * 0.6;
  const stressZoneW = Math.max(30, traumaX - frame.rightX - sectionGap);
  const traumaZoneW = Math.max(24, frame.rightX + frame.rightW - traumaX);

  const stressRow = buildStressRow(
    data.stressValue,
    data.stressMax,
    data.tempted,
    frame.rightX,
    stressZoneW,
    frame.bottomCenterY,
    frame.bottomH,
    frame.labelFontSize,
  );

  const traumaTotal = Math.max(data.traumaMax, data.traumaCount);
  const traumaRow = buildPipRowLayout(
    data.traumaCount,
    traumaTotal,
    traumaX,
    traumaZoneW,
    frame.labelFontSize * 4.8,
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
    temptedPill,
    edgeText,
    stressRow,
    traumaRow,
    harmRow,
  };
}

/**
 * Legacy entry point delegating to `computeCharacterCompactLayout`.
 */
export function computeStatusCardLayout(
  widthPx: number,
  heightPx: number,
  data: StatusCardData,
): StatusCardLayout {
  return computeCharacterCompactLayout(widthPx, heightPx, data);
}

function layoutInvokeChips<T>(
  items: readonly T[],
  startX: number,
  startY: number,
  availW: number,
  availH: number,
  baseFont: number,
  buildEntry: (
    item: T,
    rect: StatusCardRect,
    fontSize: number,
  ) => CharacterInvokeEntrySlot,
): CharacterInvokeEntrySlot[] {
  const shown = items.slice(0, 6);
  if (shown.length === 0) return [];
  const cols = shown.length <= 2 ? 1 : shown.length <= 4 ? 2 : 3;
  const rows = Math.max(1, Math.ceil(shown.length / cols));
  const colGap = 4;
  const rowGap = 2;
  const chipW = Math.max(24, Math.floor((availW - colGap * (cols - 1)) / cols));
  const chipH = Math.max(
    8,
    Math.min(12, Math.floor((availH - rowGap * (rows - 1)) / rows)),
  );
  const fontSize = Math.max(7.5, Math.min(baseFont, Math.round(chipH * 0.78)));

  return shown.map((item, i) => {
    const col = cols === 1 ? 0 : i % cols;
    const row = cols === 1 ? i : Math.floor(i / cols);
    return buildEntry(
      item,
      {
        x: startX + col * (chipW + colGap),
        y: startY + row * (chipH + rowGap),
        width: chipW,
        height: chipH,
      },
      fontSize,
    );
  });
}

/**
 * Compute proportional layout for a Full PC Status Card (`6×2` = `480×160px` at 80px grid).
 *
 * - Top band: Optional portrait, Name, Tempted pill slot, Edge (always shown even if `0`),
 *   Load (`Discreet #/#` or `Conspicuous #/#`, hidden when empty), and Stress pips.
 * - Bottom left: clickable Harm entries + clickable Trauma conditions (for GM/player invoke).
 * - Bottom right: wrapped carried/load-0 Gear items (never skills).
 *
 * @param widthPx - Token width in pixels.
 * @param heightPx - Token height in pixels.
 * @param data - Full PC card snapshot.
 * @returns Precomputed `CharacterFullLayout`.
 */
export function computeCharacterFullLayout(
  widthPx: number,
  heightPx: number,
  data: CharacterStatusCardData,
): CharacterFullLayout {
  const w = Math.max(160, widthPx);
  const h = Math.max(80, heightPx);
  const pad = Math.max(3, Math.round(h * 0.03));
  const topBandH = Math.round(h * 0.44);
  const dividerY = pad + topBandH + Math.round(h * 0.015);
  const bottomTopY = dividerY + Math.round(h * 0.025);
  const bottomH = Math.max(24, h - pad - bottomTopY);

  const topFrame = computeCardFrame(w, topBandH, data.portraitSrc);
  const rightEdge = topFrame.rightX + topFrame.rightW;
  const gap = Math.max(5, Math.round(topBandH * 0.1));
  const topSubFont = Math.max(9, Math.round(topBandH * 0.19));

  let cursorRight = rightEdge;

  const edgeMaxW = Math.round(topSubFont * 4.6);
  const edgeText: StatusCardTextSlot = {
    text: `EDGE ${data.edgeValue}`,
    x: cursorRight,
    y: topFrame.topCenterY,
    fontSize: topSubFont,
    maxWidth: edgeMaxW,
    color: data.edgeValue > 0 ? STATUS_CARD_THEME.accent : STATUS_CARD_THEME.textMuted,
    align: "right",
    bold: true,
    role: "label",
  };
  cursorRight -= edgeMaxW + gap;

  const temptedPill = data.actualized
    ? null
    : buildTemptedPill(data.tempted, cursorRight, topFrame.topCenterY, topFrame.topH);
  if (temptedPill) {
    cursorRight = temptedPill.rect.x - gap;
  }

  const nameMaxWidth = Math.max(36, cursorRight - topFrame.rightX);
  const stressRow = buildStressRow(
    data.stressValue,
    data.stressMax,
    data.tempted,
    topFrame.rightX,
    topFrame.rightW,
    topFrame.bottomCenterY,
    topFrame.bottomH,
    Math.max(9, Math.round(topFrame.labelFontSize * 0.92)),
  );

  // Bottom band: Left = Harm + Trauma, Right = Carried & 0-Load Items
  const innerW = w - pad * 2;
  const colGap = Math.max(8, Math.round(w * 0.025));
  const leftColW = Math.round(innerW * 0.49);
  const dividerX = pad + leftColW + Math.round(colGap / 2);
  const rightColX = dividerX + Math.round(colGap / 2);
  const rightColW = Math.max(40, w - pad - rightColX);

  const sectionHeaderFont = Math.max(9, Math.round(bottomH * 0.14));
  const entryFont = Math.max(9, Math.round(bottomH * 0.14));
  const lineH = Math.max(12, Math.round(bottomH * 0.18));

  const harmHeaderY = bottomTopY + Math.round(sectionHeaderFont * 0.52);
  const harmHeader: StatusCardTextSlot = {
    text: "HARM",
    x: pad,
    y: harmHeaderY,
    fontSize: sectionHeaderFont,
    maxWidth: leftColW,
    color: STATUS_CARD_THEME.textMuted,
    align: "left",
    bold: true,
    role: "label",
  };

  const traumaHeaderY = bottomTopY + Math.round(bottomH * 0.54);
  const harmStartY = harmHeaderY + Math.round(sectionHeaderFont * 0.72);
  const harmAvailH = Math.max(
    12,
    traumaHeaderY - harmStartY - Math.round(sectionHeaderFont * 0.55) - 2,
  );
  const activeHarms = data.harmEntries.filter((hEntry) => !hEntry.toughedOut);
  const harmEntries = layoutInvokeChips(
    activeHarms,
    pad,
    harmStartY,
    leftColW,
    harmAvailH,
    entryFont,
    (entry, rect, fontSize) => ({
      kind: "harm",
      rect,
      text: `L${entry.level}: ${entry.label}`,
      fontSize,
      color: entry.level >= 3 ? STATUS_CARD_THEME.harmL3 : STATUS_CARD_THEME.accent,
      harmIndex: entry.index,
      level: entry.level,
    }),
  );
  const harmEmptyText: StatusCardTextSlot | null =
    harmEntries.length === 0
      ? {
          text: "—",
          x: pad + Math.round(sectionHeaderFont * 3.4),
          y: harmHeaderY,
          fontSize: entryFont,
          maxWidth: leftColW - Math.round(sectionHeaderFont * 3.4),
          color: STATUS_CARD_THEME.textMuted,
          align: "left",
          role: "body",
        }
      : null;

  const traumaHeader: StatusCardTextSlot = {
    text: "TRAUMA",
    x: pad,
    y: traumaHeaderY,
    fontSize: sectionHeaderFont,
    maxWidth: leftColW,
    color: STATUS_CARD_THEME.textMuted,
    align: "left",
    bold: true,
    role: "label",
  };

  const traumaStartY = traumaHeaderY + Math.round(sectionHeaderFont * 0.72);
  const traumaAvailH = Math.max(12, h - pad - traumaStartY);
  const traumaEntries = layoutInvokeChips(
    data.traumaConditions,
    pad,
    traumaStartY,
    leftColW,
    traumaAvailH,
    entryFont,
    (cond, rect, fontSize) => ({
      kind: "trauma",
      rect,
      text: cond,
      fontSize,
      color: STATUS_CARD_THEME.stress,
      condition: cond,
    }),
  );
  const traumaEmptyText: StatusCardTextSlot | null =
    traumaEntries.length === 0
      ? {
          text: "—",
          x: pad + Math.round(sectionHeaderFont * 4.5),
          y: traumaHeaderY,
          fontSize: entryFont,
          maxWidth: leftColW - Math.round(sectionHeaderFont * 4.5),
          color: STATUS_CARD_THEME.textMuted,
          align: "left",
          role: "body",
        }
      : null;

  // Right column: Items header + Load badge right next to it, over a 2-column grid of crisp labels
  let loadText: StatusCardTextSlot | null = null;
  let itemsHeaderMaxW = rightColW;
  if (data.loadSelected) {
    const loadLabel = data.loadSelected === "discreet" ? "DISC" : "CONSP";
    const loadStr = `${loadLabel} ${data.carriedLoad}/${data.loadMax}`;
    const loadMaxW = Math.min(Math.round(rightColW * 0.56), Math.round(sectionHeaderFont * 7.2));
    loadText = {
      text: loadStr,
      x: rightColX + rightColW,
      y: harmHeaderY,
      fontSize: sectionHeaderFont,
      maxWidth: loadMaxW,
      color:
        data.carriedLoad > data.loadMax
          ? STATUS_CARD_THEME.stress
          : STATUS_CARD_THEME.textMuted,
      align: "right",
      bold: true,
      role: "label",
    };
    itemsHeaderMaxW = Math.max(24, rightColW - loadMaxW - 6);
  }

  const itemsHeader: StatusCardTextSlot = {
    text: "ITEMS",
    x: rightColX,
    y: harmHeaderY,
    fontSize: sectionHeaderFont,
    maxWidth: itemsHeaderMaxW,
    color: STATUS_CARD_THEME.textMuted,
    align: "left",
    bold: true,
    role: "label",
  };

  const itemLines: CharacterCarriedItemSlot[] = [];
  const itemRows = 4;
  const itemCols = 2;
  const maxShownItems = itemRows * itemCols;
  const colW = Math.max(30, Math.floor((rightColW - 6) / itemCols));
  const hasOverflow = data.carriedItems.length > maxShownItems;
  const itemsToDraw = hasOverflow
    ? data.carriedItems.slice(0, maxShownItems - 1)
    : data.carriedItems.slice(0, maxShownItems);

  for (let i = 0; i < itemsToDraw.length; i += 1) {
    const item = itemsToDraw[i]!;
    const col = Math.floor(i / itemRows);
    const row = i % itemRows;
    itemLines.push({
      text: item.fine ? `${item.name} *` : item.name,
      x: rightColX + col * (colW + 6),
      y: harmStartY + row * lineH + Math.round(lineH * 0.42),
      maxWidth: colW,
      fontSize: entryFont,
      color: item.isSupply
        ? STATUS_CARD_THEME.force
        : item.fine
          ? STATUS_CARD_THEME.accent
          : STATUS_CARD_THEME.text,
    });
  }
  if (hasOverflow) {
    const overflowCount = data.carriedItems.length - (maxShownItems - 1);
    const idx = maxShownItems - 1;
    itemLines.push({
      text: `+${overflowCount} more`,
      x: rightColX + Math.floor(idx / itemRows) * (colW + 6),
      y: harmStartY + (idx % itemRows) * lineH + Math.round(lineH * 0.42),
      maxWidth: colW,
      fontSize: entryFont,
      color: STATUS_CARD_THEME.textMuted,
    });
  }

  const itemsEmptyText: StatusCardTextSlot | null =
    itemLines.length === 0
      ? {
          text: "—",
          x: rightColX + Math.round(sectionHeaderFont * 3.6),
          y: harmHeaderY,
          fontSize: entryFont,
          maxWidth: rightColW - Math.round(sectionHeaderFont * 3.6),
          color: STATUS_CARD_THEME.textMuted,
          align: "left",
          role: "body",
        }
      : null;

  return {
    portraitRect: topFrame.portraitRect,
    nameX: topFrame.rightX,
    nameY: topFrame.topCenterY,
    nameFontSize: topFrame.nameFontSize,
    nameMaxWidth,
    temptedPill,
    edgeText,
    loadText,
    stressRow,
    dividerH: { x1: pad, y: dividerY, x2: w - pad },
    dividerV: { x: dividerX, y1: bottomTopY, y2: h - pad },
    harmHeader,
    harmEntries,
    harmEmptyText,
    traumaHeader,
    traumaEntries,
    traumaEmptyText,
    itemsHeader,
    itemLines,
    itemsEmptyText,
  };
}

/**
 * Compute proportional layout for a Downtime PC Status Card (`4×2` = `320×160px` at 80px grid).
 *
 * - Top band: Optional portrait, Name, Tempted pill slot, Harm tallies, and clickable Stress pips.
 * - Bottom row 1: Downtime Actions pips (`2` solid blue pips for free actions left +
 *   `extraCoinActions` empty yellow-bordered pips).
 * - Bottom row 2: Active Zone / Supply Tutor cycle button (`"No tutor"` when none chosen),
 *   completely omitted (`null`) if `availableTutors.length === 0`.
 *
 * @param widthPx - Token width in pixels.
 * @param heightPx - Token height in pixels.
 * @param data - Full PC card snapshot.
 * @returns Precomputed `CharacterDowntimeLayout`.
 */
export function computeCharacterDowntimeLayout(
  widthPx: number,
  heightPx: number,
  data: CharacterStatusCardData,
): CharacterDowntimeLayout {
  const w = Math.max(120, widthPx);
  const h = Math.max(80, heightPx);
  const pad = Math.max(3, Math.round(h * 0.03));
  const topBandH = Math.round(h * 0.45);
  const dividerY = pad + topBandH + Math.round(h * 0.015);
  const bottomTopY = dividerY + Math.round(h * 0.025);
  const bottomH = Math.max(24, h - pad - bottomTopY);

  const topFrame = computeCardFrame(w, topBandH, data.portraitSrc);
  const rightEdge = topFrame.rightX + topFrame.rightW;
  const gap = Math.max(4, Math.round(topBandH * 0.08));

  const temptedPill = data.actualized
    ? null
    : buildTemptedPill(data.tempted, rightEdge, topFrame.topCenterY, topFrame.topH);
  const nameMaxWidth = Math.max(
    24,
    (temptedPill ? temptedPill.rect.x - gap : rightEdge) - topFrame.rightX,
  );
  const stressRow = buildStressRow(
    data.stressValue,
    data.stressMax,
    data.tempted,
    topFrame.rightX,
    topFrame.rightW,
    topFrame.bottomCenterY,
    topFrame.bottomH,
    Math.max(8, Math.round(topFrame.labelFontSize * 0.9)),
  );

  // Bottom half: Row 1 = ACTIONS pips in line with TUTOR (when availableTutors > 0); Row 2 = HARM tallies
  const hasTutors = data.availableTutors.length > 0;
  const topRowCenterY = bottomTopY + Math.round(bottomH * 0.28);
  const harmRowCenterY = bottomTopY + Math.round(bottomH * 0.74);
  const rowFont = Math.max(9, Math.round(bottomH * 0.165));
  const innerW = w - pad * 2;

  const actionsZoneW = hasTutors ? Math.round(innerW * 0.46) : innerW;
  const actionsLabelW = Math.min(Math.round(rowFont * 5.2), Math.round(actionsZoneW * 0.48));
  const actionsLabel: StatusCardTextSlot = {
    text: "ACTIONS",
    x: pad,
    y: topRowCenterY,
    fontSize: rowFont,
    maxWidth: Math.max(12, actionsLabelW - 4),
    color: STATUS_CARD_THEME.textMuted,
    align: "left",
    bold: true,
    role: "label",
  };

  const freeTotal = 2;
  const freeRemaining = Math.max(0, freeTotal - data.downtimeActionsTaken);
  const extraCount = Math.min(8, Math.max(0, data.downtimeExtraCoinActions));
  const totalPips = freeTotal + extraCount;
  const pipAreaX = pad + actionsLabelW;
  const pipAreaW = Math.max(16, actionsZoneW - actionsLabelW);
  const pipH = Math.max(11, Math.round(bottomH * 0.34));
  const idealPipW = pipH * (22 / 38);
  const basePipGap = Math.max(2, Math.min(6, pipH * 0.18));
  const pipGap =
    totalPips > 1 ? Math.min(basePipGap, (pipAreaW * 0.3) / (totalPips - 1)) : 0;
  const pipW = Math.max(2, Math.min(idealPipW, (pipAreaW - pipGap * (totalPips - 1)) / totalPips));
  const pipY = topRowCenterY - pipH / 2;
  const pipRadius = Math.max(1.5, Math.min(3.5, pipW * 0.25));
  const borderWidth = Math.max(1.25, Math.min(2.25, pipH * 0.08));

  const actionPips: CharacterDowntimeActionPip[] = [];
  for (let i = 0; i < freeTotal; i += 1) {
    const filled = i < freeRemaining;
    actionPips.push({
      kind: "free",
      x: pipAreaX + i * (pipW + pipGap),
      y: pipY,
      width: pipW,
      height: pipH,
      radius: pipRadius,
      borderWidth,
      filled,
      fillColor: filled ? STATUS_CARD_THEME.downtimeBlue : STATUS_CARD_THEME.bg,
      borderColor: STATUS_CARD_THEME.downtimeBlue,
    });
  }
  for (let j = 0; j < extraCount; j += 1) {
    const idx = freeTotal + j;
    actionPips.push({
      kind: "coin",
      x: pipAreaX + idx * (pipW + pipGap),
      y: pipY,
      width: pipW,
      height: pipH,
      radius: pipRadius,
      borderWidth,
      filled: false,
      fillColor: STATUS_CARD_THEME.bg,
      borderColor: STATUS_CARD_THEME.accent,
    });
  }

  let tutorRow: CharacterDowntimeLayout["tutorRow"] = null;
  if (hasTutors) {
    const colGap = Math.max(6, Math.round(w * 0.02));
    const tutorX = pad + actionsZoneW + colGap;
    const tutorZoneW = Math.max(40, w - pad - tutorX);
    const tutorLabelW = Math.min(Math.round(rowFont * 4.0), Math.round(tutorZoneW * 0.36));
    const tutorRectH = Math.max(16, Math.round(bottomH * 0.38));
    const tutorValX = tutorX + tutorLabelW;
    const tutorValW = Math.max(24, w - pad - tutorValX);
    const displayTutor = data.selectedTutorName.trim() || "No tutor";
    tutorRow = {
      label: {
        text: "TUTOR",
        x: tutorX,
        y: topRowCenterY,
        fontSize: rowFont,
        maxWidth: Math.max(12, tutorLabelW - 4),
        color: STATUS_CARD_THEME.textMuted,
        align: "left",
        bold: true,
        role: "label",
      },
      valueText: {
        text: displayTutor,
        x: tutorValX + 5,
        y: topRowCenterY,
        fontSize: Math.max(9, Math.round(rowFont * 0.98)),
        maxWidth: Math.max(16, tutorValW - 10),
        color: data.selectedTutorName ? STATUS_CARD_THEME.accent : STATUS_CARD_THEME.textMuted,
        align: "left",
        bold: Boolean(data.selectedTutorName),
        role: "body",
      },
      rect: {
        x: tutorValX,
        y: topRowCenterY - tutorRectH / 2,
        width: tutorValW,
        height: tutorRectH,
      },
    };
  }

  const harmRow = buildHarmRowGeometry(
    data.harmCounts,
    pad,
    innerW,
    harmRowCenterY,
    Math.round(bottomH * 0.42),
    rowFont,
  );

  return {
    portraitRect: topFrame.portraitRect,
    nameX: topFrame.rightX,
    nameY: topFrame.topCenterY,
    nameFontSize: topFrame.nameFontSize,
    nameMaxWidth,
    temptedPill,
    harmRow,
    stressRow,
    dividerH: { x1: pad, y: dividerY, x2: w - pad },
    actionsLabel,
    actionPips,
    tutorRow,
  };
}
