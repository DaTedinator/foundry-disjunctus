import {
  CREW_MAX_INFAMY,
  ZONE_MAX_HEAT,
  ZONE_MAX_REP,
  matchesActorRef,
  type Standing,
} from "../data/constants.js";
import { computeCrewInfamy } from "./relations.js";
import { type FactionCardMode, toRomanNumeral } from "./status-card-modes.js";
import {
  STATUS_CARD_THEME,
  buildPipRowLayout,
  computeCardFrame,
  joinNonEmpty,
  resolveCategoryLabel,
  resolveStatusCardPortraitSrc,
  type StatusCardIconBadge,
  type StatusCardPillBadge,
  type StatusCardPipRowLayout,
  type StatusCardPortraitRect,
  type StatusCardTextSlot,
  type StatusCardWorldSnapshot,
} from "./status-card-primitives.js";
import { isSupplyNpcUsableInActiveZone } from "./supply.js";

export * from "./status-card-modes.js";
export * from "./status-card-primitives.js";
export * from "./status-cards-character.js";

export interface StatusCardTriangleIndicator {
  readonly points: readonly number[];
  readonly color: number;
}

export interface NpcStatusCardData {
  readonly name: string;
  readonly portraitSrc: string | null;
  readonly isContact: boolean;
  readonly standing: Standing;
  readonly factionName: string;
  readonly factionRole: string;
  readonly species: string;
  readonly slug: string;
  readonly isMerchant: boolean;
  readonly merchantActive: boolean;
  readonly isTutor: boolean;
  readonly tutorActive: boolean;
  readonly isVicePurveyor: boolean;
  readonly vicePurveyorActive: boolean;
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
  readonly serviceIcons: readonly StatusCardIconBadge[];
  readonly topRightText: StatusCardTextSlot | null;
  readonly subtitleText: StatusCardTextSlot | null;
  readonly cohortHarmRow: StatusCardPipRowLayout | null;
  readonly cohortArmorRow: StatusCardPipRowLayout | null;
}

export interface CrewStatusCardData {
  readonly name: string;
  readonly portraitSrc: string | null;
  readonly tier: number;
  readonly infamy: number;
  readonly infamyMax: number;
  readonly coin: number;
  readonly level: number;
  readonly reputation: string;
  readonly activeZoneName: string;
}

export interface CrewStatusCardLayout {
  readonly portraitRect: StatusCardPortraitRect | null;
  readonly nameX: number;
  readonly nameY: number;
  readonly nameFontSize: number;
  readonly nameMaxWidth: number;
  readonly tierText: StatusCardTextSlot;
  readonly activeZoneText: StatusCardTextSlot | null;
  readonly infamyRow: StatusCardPipRowLayout;
  readonly metaText: StatusCardTextSlot | null;
}

export interface FactionStatusCardData {
  readonly name: string;
  readonly portraitSrc: string | null;
  readonly tier: number;
  readonly categoryLabel: string;
  readonly parentUuid: string;
  readonly parentName: string;
  readonly slug: string;
  readonly crewStatus: number | null;
}

export interface FactionStatusCardLayout {
  readonly portraitRect: StatusCardPortraitRect | null;
  readonly isSubfaction: boolean;
  readonly treeConnector: {
    readonly x1: number;
    readonly y1: number;
    readonly cornerX: number;
    readonly cornerY: number;
    readonly x2: number;
  } | null;
  readonly nameX: number;
  readonly nameY: number;
  readonly nameFontSize: number;
  readonly nameMaxWidth: number;
  readonly statusIcon: StatusCardIconBadge | null;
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
  readonly isCurrentZone: boolean;
}

export interface ZoneStatusCardLayout {
  readonly portraitRect: StatusCardPortraitRect | null;
  readonly nameX: number;
  readonly nameY: number;
  readonly nameFontSize: number;
  readonly nameMaxWidth: number;
  readonly currentZonePill: StatusCardPillBadge;
  readonly knownPill: StatusCardPillBadge;
  readonly knownText: StatusCardTextSlot | null;
  readonly metaText: StatusCardTextSlot | null;
  readonly heatRow: StatusCardPipRowLayout;
  readonly repRow: StatusCardPipRowLayout;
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

function formatFactionDisplay(factionName: string, factionRole: string): string {
  const f = factionName.trim();
  const r = factionRole.trim();
  if (f && r) return `${f} (${r})`;
  return f || r;
}

function resolveNpcServiceStates(
  npcRef: { readonly id: string; readonly uuid: string },
  world: StatusCardWorldSnapshot,
): { readonly merchantActive: boolean; readonly tutorActive: boolean; readonly vicePurveyorActive: boolean } {
  const worldZones = world.zones ?? [];
  const activeZonesForCrews = world.crews.map((c) => ({
    activeZoneUuid: (c.activeZoneUuid ?? "").trim(),
    zones: (c.zones ?? [])
      .map((zUuid) => worldZones.find((z) => matchesActorRef(zUuid, z)))
      .filter((z): z is NonNullable<typeof z> => z !== undefined),
  }));

  const isUnlockedInZoneRole = (role: "merchants" | "tutors"): boolean => {
    for (const entry of activeZonesForCrews) {
      const targetZones = entry.activeZoneUuid
        ? entry.zones.filter((z) => matchesActorRef(entry.activeZoneUuid, z))
        : entry.zones;
      for (const zone of targetZones) {
        if ((zone[role] ?? []).some((u) => u.unlocked && matchesActorRef(u.actorUuid, npcRef))) {
          return true;
        }
      }
    }
    return false;
  };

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
  const primaryActiveZoneUuid = (world.crews[0]?.activeZoneUuid ?? "").trim();
  const inUsableSupplyClock = (world.supplyClocks ?? []).some((clk) => {
    const attached = (clk.supplyNpcs ?? []).some((u) => matchesActorRef(u, npcRef));
    if (!attached) return false;
    return isSupplyNpcUsableInActiveZone(
      { id: npcRef.id, uuid: npcRef.uuid },
      primaryActiveZoneUuid,
      supplyZoneSnapshots,
    ).usable;
  });

  const vicePurveyorActive = world.characters.some((pc) =>
    (pc.vicePurveyors ?? []).some((vpUuid) => matchesActorRef(vpUuid, npcRef)),
  );

  return {
    merchantActive: isUnlockedInZoneRole("merchants") || inUsableSupplyClock,
    tutorActive: isUnlockedInZoneRole("tutors") || inUsableSupplyClock,
    vicePurveyorActive,
  };
}

/**
 * Extract pure `NpcStatusCardData` from an `npc` Actor snapshot, world context, and token texture.
 *
 * @param actor - NPC actor name/image/system snapshot.
 * @param world - Snapshot of world Characters, Crews, Factions, Zones, and Supply Clocks.
 * @param tokenTextureSrc - Token's `texture.src` path.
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
      readonly isContact?: boolean;
      readonly isMerchant?: boolean;
      readonly isTutor?: boolean;
      readonly isVicePurveyor?: boolean;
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
  const npcRef = { id: actor.id ?? "", uuid: actor.uuid ?? "" };
  const isContact = sys.isContact !== false;
  const standing = isContact && (actor.id || actor.uuid) ? resolveNpcBestStanding(npcRef, contactLists) : 0;
  const harmRaw = Number(sys.cohortHarm ?? 0);
  const cohortHarm = Number.isFinite(harmRaw) ? Math.max(0, Math.min(2, Math.trunc(harmRaw))) : 0;
  const serviceStates =
    actor.id || actor.uuid
      ? resolveNpcServiceStates(npcRef, world)
      : { merchantActive: false, tutorActive: false, vicePurveyorActive: false };

  return {
    name: (actor.name ?? "NPC").trim() || "NPC",
    portraitSrc: resolveStatusCardPortraitSrc(tokenTextureSrc, actor.img),
    isContact,
    standing,
    factionName,
    factionRole: (sys.factionRole ?? "").trim(),
    species: (sys.species ?? "").trim(),
    slug: (sys.slug ?? "").trim(),
    isMerchant: sys.isMerchant === true,
    merchantActive: serviceStates.merchantActive,
    isTutor: sys.isTutor === true,
    tutorActive: serviceStates.tutorActive,
    isVicePurveyor: sys.isVicePurveyor === true,
    vicePurveyorActive: serviceStates.vicePurveyorActive,
    isCohort: sys.isCohort === true,
    cohortHarm,
    cohortArmor: sys.cohortArmor === true,
  };
}

/**
 * Compute proportional `5:1` layout geometry for an NPC Status Card.
 * Includes optional standing triangle, Merchant/Tutor/Vice Purveyor service badges
 * (active color when unlocked/usable), Faction (Role), Species/Slug, and Cohort 2-box Harm + Armor.
 *
 * @param widthPx - Token width in canvas pixels.
 * @param heightPx - Token height in canvas pixels.
 * @param data - Pure NPC status snapshot.
 * @returns Precomputed `NpcStatusCardLayout`.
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
  const gap = Math.max(5, frame.h * 0.1);

  let standingTriangle: StatusCardTriangleIndicator | null = null;
  let nameX = frame.rightX;
  if (data.isContact && data.standing !== 0) {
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
    nameX = frame.rightX + halfW * 2 + Math.max(4, frame.h * 0.08);
  }

  let cohortHarmRow: StatusCardPipRowLayout | null = null;
  let cohortArmorRow: StatusCardPipRowLayout | null = null;
  let topRightText: StatusCardTextSlot | null = null;
  let rightReservedX = rightEdge;

  if (data.isCohort) {
    const pipH = Math.max(8, frame.topH * 0.8);
    const cohortZoneX = frame.rightX + frame.rightW * 0.54;
    const harmZoneW = frame.rightW * 0.25;
    const armorX = cohortZoneX + harmZoneW + Math.max(5, frame.rightW * 0.02);
    const armorZoneW = Math.max(24, rightEdge - armorX);

    cohortHarmRow = buildPipRowLayout(
      data.cohortHarm,
      2,
      cohortZoneX,
      harmZoneW,
      frame.labelFontSize * 3.7,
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
      frame.labelFontSize * 4.3,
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
    const maxW = frame.rightW * 0.42;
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

  // Place NPC service badges just left of rightReservedX
  const iconSpecs: Array<{
    readonly kind: StatusCardIconBadge["kind"];
    readonly color: number;
    readonly active: boolean;
  }> = [];
  if (data.isMerchant) {
    iconSpecs.push({
      kind: "merchant",
      color: data.merchantActive ? STATUS_CARD_THEME.accent : STATUS_CARD_THEME.inactiveIcon,
      active: data.merchantActive,
    });
  }
  if (data.isTutor) {
    iconSpecs.push({
      kind: "tutor",
      color: data.tutorActive ? STATUS_CARD_THEME.downtimeBlue : STATUS_CARD_THEME.inactiveIcon,
      active: data.tutorActive,
    });
  }
  if (data.isVicePurveyor) {
    iconSpecs.push({
      kind: "vicePurveyor",
      color: data.vicePurveyorActive ? STATUS_CARD_THEME.force : STATUS_CARD_THEME.inactiveIcon,
      active: data.vicePurveyorActive,
    });
  }

  const serviceIcons: StatusCardIconBadge[] = [];
  if (iconSpecs.length > 0) {
    const iconSize = Math.max(11, Math.round(frame.topH * 0.56));
    const iconGap = Math.max(4, Math.round(iconSize * 0.32));
    let cursorX = rightReservedX;
    for (let i = iconSpecs.length - 1; i >= 0; i -= 1) {
      const spec = iconSpecs[i]!;
      cursorX -= iconSize;
      serviceIcons.unshift({
        kind: spec.kind,
        x: cursorX + iconSize / 2,
        y: topCenterY,
        size: iconSize,
        color: spec.color,
        active: spec.active,
      });
      cursorX -= iconGap;
    }
    rightReservedX = cursorX;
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
    serviceIcons,
    topRightText,
    subtitleText,
    cohortHarmRow,
    cohortArmorRow,
  };
}

/**
 * Extract pure `CrewStatusCardData` from a `crew` Actor snapshot and world Zones.
 *
 * @param actor - Crew Actor snapshot.
 * @param world - Snapshot containing `zones`.
 * @param tokenTextureSrc - Token's `texture.src` path.
 * @returns Normalized `CrewStatusCardData`.
 */
export function buildCrewStatusCardSnapshot(
  actor: {
    readonly name?: string;
    readonly img?: string;
    readonly system?: {
      readonly tier?: number;
      readonly reputation?: string;
      readonly infamyModifier?: number;
      readonly coin?: number;
      readonly activeZoneUuid?: string;
      readonly zones?: readonly string[];
      readonly levelUp?: { readonly level?: number };
    };
  },
  world: StatusCardWorldSnapshot,
  tokenTextureSrc?: string | null,
): CrewStatusCardData {
  const sys = actor.system ?? {};
  const tierRaw = Number(sys.tier ?? 0);
  const tier = Number.isFinite(tierRaw) ? Math.max(0, Math.min(5, Math.trunc(tierRaw))) : 0;
  const worldZones = world.zones ?? [];
  const linkedZoneRefs = Array.isArray(sys.zones) ? sys.zones : [];
  let knownCount = 0;
  for (const zUuid of linkedZoneRefs) {
    const zDoc = worldZones.find((z) => matchesActorRef(zUuid, z));
    if (zDoc?.known) knownCount += 1;
  }
  const infamyModifier = Number(sys.infamyModifier ?? 0) || 0;
  const infamy = computeCrewInfamy(knownCount, infamyModifier);

  const activeZoneUuid = (sys.activeZoneUuid ?? "").trim();
  const activeZoneDoc = activeZoneUuid
    ? worldZones.find((z) => matchesActorRef(activeZoneUuid, z))
    : undefined;

  return {
    name: (actor.name ?? "Crew").trim() || "Crew",
    portraitSrc: resolveStatusCardPortraitSrc(tokenTextureSrc, actor.img),
    tier,
    infamy,
    infamyMax: CREW_MAX_INFAMY,
    coin: Math.max(0, Math.trunc(Number(sys.coin ?? 0) || 0)),
    level: Math.max(1, Math.trunc(Number(sys.levelUp?.level ?? 1) || 1)),
    reputation: (sys.reputation ?? "").trim(),
    activeZoneName: (activeZoneDoc?.name ?? "").trim(),
  };
}

/**
 * Compute proportional `4:1` layout geometry for a Crew Status Card (`320×80px` at 80px grid).
 *
 * @param widthPx - Token width in canvas pixels.
 * @param heightPx - Token height in canvas pixels.
 * @param data - Pure Crew status snapshot.
 * @returns Precomputed `CrewStatusCardLayout`.
 */
export function computeCrewStatusCardLayout(
  widthPx: number,
  heightPx: number,
  data: CrewStatusCardData,
): CrewStatusCardLayout {
  const frame = computeCardFrame(widthPx, heightPx, data.portraitSrc);
  const rightEdge = frame.rightX + frame.rightW;
  const metaFont = Math.max(8, Math.round(frame.labelFontSize * 0.98));
  const gap = Math.max(5, frame.h * 0.09);

  const tierMaxW = metaFont * 4.4;
  const tierText: StatusCardTextSlot = {
    text: `TIER ${toRomanNumeral(data.tier)}`,
    x: rightEdge,
    y: frame.topCenterY,
    fontSize: metaFont,
    maxWidth: tierMaxW,
    color: STATUS_CARD_THEME.textMuted,
    align: "right",
    bold: true,
    role: "label",
  };
  let nameRightLimit = rightEdge - tierMaxW - gap;

  let activeZoneText: StatusCardTextSlot | null = null;
  if (data.activeZoneName.length > 0) {
    const zoneMaxW = Math.min(frame.rightW * 0.36, metaFont * 8);
    activeZoneText = {
      text: data.activeZoneName,
      x: nameRightLimit,
      y: frame.topCenterY,
      fontSize: Math.max(8, Math.round(metaFont * 0.92)),
      maxWidth: zoneMaxW,
      color: STATUS_CARD_THEME.good,
      align: "right",
      bold: true,
      role: "label",
    };
    nameRightLimit -= zoneMaxW + gap;
  }

  const nameMaxWidth = Math.max(30, nameRightLimit - frame.rightX);

  const infamyZoneW = Math.round(frame.rightW * 0.56);
  const infamyRow = buildPipRowLayout(
    data.infamy,
    data.infamyMax,
    frame.rightX,
    infamyZoneW,
    frame.labelFontSize * 4.9,
    frame.bottomCenterY,
    frame.bottomH,
    frame.labelFontSize,
    {
      filledColor: STATUS_CARD_THEME.stress,
      filledBorderColor: STATUS_CARD_THEME.stress,
      unfilledFillColor: STATUS_CARD_THEME.bg,
      unfilledBorderColor: STATUS_CARD_THEME.accent,
      unfilledGlow: false,
    },
  );

  const metaParts: string[] = [`LVL ${data.level}`, `COIN ${data.coin}`];
  const metaStr = joinNonEmpty(metaParts);
  const metaX = frame.rightX + infamyZoneW + gap;
  const metaMaxW = Math.max(24, rightEdge - metaX);
  const metaText: StatusCardTextSlot = {
    text: metaStr,
    x: rightEdge,
    y: frame.bottomCenterY,
    fontSize: Math.max(8, Math.round(frame.labelFontSize * 0.92)),
    maxWidth: metaMaxW,
    color: STATUS_CARD_THEME.textMuted,
    align: "right",
    bold: true,
    role: "label",
  };

  return {
    portraitRect: frame.portraitRect,
    nameX: frame.rightX,
    nameY: frame.topCenterY,
    nameFontSize: frame.nameFontSize,
    nameMaxWidth,
    tierText,
    activeZoneText,
    infamyRow,
    metaText,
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
  const categoryLabel = resolveCategoryLabel(sys.category);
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
    parentUuid,
    parentName: (parentDoc?.name ?? "").trim(),
    slug: (sys.slug ?? "").trim(),
    crewStatus,
  };
}

/**
 * Compute proportional `4:1` layout geometry for a Faction Status Card (`320×80px` at 80px grid).
 * Uses Roman numeral Tiers, Ally flag (`crewStatus >= 3`), At War crossed sabers (`crewStatus <= -3`),
 * and an indented tree connector + smaller title when rendered in `"subfaction"` mode.
 *
 * @param widthPx - Token width in canvas pixels.
 * @param heightPx - Token height in canvas pixels.
 * @param data - Pure Faction status snapshot.
 * @param mode - `"default"` or `"subfaction"`.
 * @returns Precomputed `FactionStatusCardLayout`.
 */
export function computeFactionStatusCardLayout(
  widthPx: number,
  heightPx: number,
  data: FactionStatusCardData,
  mode: FactionCardMode = "default",
): FactionStatusCardLayout {
  const isSubfaction = mode === "subfaction" && data.parentUuid.length > 0;
  const leftIndent = isSubfaction ? Math.max(14, Math.round(widthPx * 0.08)) : 0;
  const frame = computeCardFrame(widthPx, heightPx, data.portraitSrc, leftIndent);
  const subtitle = joinNonEmpty([data.categoryLabel, data.parentName, data.slug]);
  const hasSubtitle = subtitle.length > 0;
  const topCenterY = hasSubtitle ? frame.topCenterY : frame.h / 2;
  const rightEdge = frame.rightX + frame.rightW;
  const metaFontSize = Math.max(8, Math.round(frame.labelFontSize * 1.02));
  const gap = Math.max(5, frame.h * 0.1);

  let statusIcon: StatusCardIconBadge | null = null;
  let rightCursorX = rightEdge;
  if (data.crewStatus !== null && (data.crewStatus >= 3 || data.crewStatus <= -3)) {
    const iconSize = Math.max(11, Math.round(frame.topH * 0.56));
    statusIcon = {
      kind: data.crewStatus >= 3 ? "allyFlag" : "atWar",
      x: rightEdge - iconSize / 2,
      y: topCenterY,
      size: iconSize,
      color: data.crewStatus >= 3 ? STATUS_CARD_THEME.good : STATUS_CARD_THEME.stress,
      active: true,
    };
    rightCursorX -= iconSize + gap;
  }

  let statusText: StatusCardTextSlot | null = null;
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
      x: rightCursorX,
      y: topCenterY,
      fontSize: metaFontSize,
      maxWidth: statusMaxW,
      color: statusColor,
      align: "right",
      bold: true,
      role: "label",
    };
    rightCursorX -= statusMaxW + Math.max(5, frame.rightW * 0.02);
  }

  const tierMaxW = metaFontSize * 4.5;
  const tierText: StatusCardTextSlot = {
    text: `TIER ${toRomanNumeral(data.tier)}`,
    x: rightCursorX,
    y: topCenterY,
    fontSize: metaFontSize,
    maxWidth: tierMaxW,
    color: STATUS_CARD_THEME.textMuted,
    align: "right",
    bold: true,
    role: "label",
  };

  const nameFontSize = isSubfaction
    ? Math.max(10, Math.round(frame.nameFontSize * 0.84))
    : frame.nameFontSize;
  const nameMaxWidth = Math.max(28, rightCursorX - tierMaxW - gap - frame.rightX);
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

  const treeConnector = isSubfaction
    ? {
        x1: Math.round(leftIndent * 0.42),
        y1: Math.round(frame.h * 0.14),
        cornerX: Math.round(leftIndent * 0.42),
        cornerY: Math.round(topCenterY),
        x2: Math.round(leftIndent * 0.88),
      }
    : null;

  return {
    portraitRect: frame.portraitRect,
    isSubfaction,
    treeConnector,
    nameX: frame.rightX,
    nameY: topCenterY,
    nameFontSize,
    nameMaxWidth,
    statusIcon,
    tierText,
    statusText,
    subtitleText,
  };
}

/**
 * Extract pure `ZoneStatusCardData` from a `zone` Actor snapshot, optional token texture,
 * and optional world snapshot (to detect whether this Zone is the linked Crew's `activeZoneUuid`).
 *
 * @param actor - Zone actor snapshot.
 * @param tokenTextureSrc - Token's `texture.src` path.
 * @param world - Optional world snapshot containing Crews.
 * @returns Normalized `ZoneStatusCardData`.
 */
export function buildZoneStatusCardSnapshot(
  actor: {
    readonly id?: string;
    readonly uuid?: string;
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
  world?: StatusCardWorldSnapshot,
): ZoneStatusCardData {
  const sys = actor.system ?? {};
  const heatRaw = Number(sys.heat ?? 0);
  const repRaw = Number(sys.rep ?? 0);
  const heat = Number.isFinite(heatRaw) ? Math.max(0, Math.min(ZONE_MAX_HEAT, Math.trunc(heatRaw))) : 0;
  const rep = Number.isFinite(repRaw) ? Math.max(0, Math.min(ZONE_MAX_REP, Math.trunc(repRaw))) : 0;

  const zoneRef = { id: actor.id ?? "", uuid: actor.uuid ?? "" };
  const isCurrentZone =
    Boolean(world && (zoneRef.id || zoneRef.uuid)) &&
    (world?.crews ?? []).some((c) => {
      const az = (c.activeZoneUuid ?? "").trim();
      return Boolean(az && matchesActorRef(az, zoneRef));
    });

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
    isCurrentZone,
  };
}

/**
 * Compute proportional `5:1` layout geometry for a Zone Status Card (`400×80px` at 80px grid):
 * - Top row: Name + Location/Slug + reserved Known & Current Zone pill slots.
 * - Bottom row: `HEAT` (`0..8`) & `REP` (`0..6`) interactive pip rows.
 *
 * @param widthPx - Token width in canvas pixels.
 * @param heightPx - Token height in canvas pixels.
 * @param data - Pure Zone status snapshot.
 * @returns Precomputed `ZoneStatusCardLayout`.
 */
export function computeZoneStatusCardLayout(
  widthPx: number,
  heightPx: number,
  data: ZoneStatusCardData,
): ZoneStatusCardLayout {
  const frame = computeCardFrame(widthPx, heightPx, data.portraitSrc);
  const rightEdge = frame.rightX + frame.rightW;
  const metaFontSize = Math.max(8, frame.labelFontSize);
  const gap = Math.max(5, frame.h * 0.09);

  // Reserve Known pill on far right, Current Zone pill immediately left of it
  const pillH = Math.max(12, Math.round(frame.topH * 0.58));
  const pillFont = Math.max(7, Math.round(frame.topH * 0.34));
  const knownW = Math.max(36, Math.round(pillFont * 4.4));
  const knownPill: StatusCardPillBadge = {
    rect: {
      x: rightEdge - knownW,
      y: frame.topCenterY - pillH / 2,
      width: knownW,
      height: pillH,
    },
    text: "KNOWN",
    fontSize: pillFont,
    active: data.known,
    fillColor: data.known ? STATUS_CARD_THEME.accent : STATUS_CARD_THEME.pillBg,
    borderColor: data.known ? STATUS_CARD_THEME.accent : STATUS_CARD_THEME.border,
    textColor: data.known ? STATUS_CARD_THEME.barBg : STATUS_CARD_THEME.textMuted,
    glow: data.known,
  };

  const currentW = Math.max(44, Math.round(pillFont * 5.2));
  const currentRightX = knownPill.rect.x - gap;
  const currentZonePill: StatusCardPillBadge = {
    rect: {
      x: currentRightX - currentW,
      y: frame.topCenterY - pillH / 2,
      width: currentW,
      height: pillH,
    },
    text: "CURRENT",
    fontSize: pillFont,
    active: data.isCurrentZone,
    fillColor: data.isCurrentZone ? STATUS_CARD_THEME.good : STATUS_CARD_THEME.pillBg,
    borderColor: data.isCurrentZone ? STATUS_CARD_THEME.good : STATUS_CARD_THEME.border,
    textColor: data.isCurrentZone ? STATUS_CARD_THEME.barBg : STATUS_CARD_THEME.textMuted,
    glow: data.isCurrentZone,
  };

  const knownText: StatusCardTextSlot | null = data.known
    ? {
        text: "KNOWN",
        x: rightEdge,
        y: frame.topCenterY,
        fontSize: metaFontSize,
        maxWidth: knownW,
        color: STATUS_CARD_THEME.accent,
        align: "right",
        bold: true,
        role: "label",
      }
    : null;

  const metaRightX = currentZonePill.rect.x - gap;
  const metaStr = joinNonEmpty([data.location, data.slug]);
  let metaText: StatusCardTextSlot | null = null;
  let rightReservedX = metaRightX;
  if (metaStr.length > 0) {
    const metaMaxW = Math.min(frame.rightW * 0.3, Math.max(20, metaRightX - frame.rightX - frame.rightW * 0.35));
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

  const nameMaxWidth = Math.max(28, rightReservedX - gap - frame.rightX);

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
    frame.labelFontSize * 3.6,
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
    frame.labelFontSize * 2.9,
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
    currentZonePill,
    knownPill,
    knownText,
    metaText,
    heatRow,
    repRow,
  };
}
