import {
  SYSTEM_ID,
  ZONE_MAX_HEAT,
  ZONE_MAX_REP,
  matchesActorRef,
  normalizeClockCategory,
} from "../data/constants.js";
import {
  GM_REQUIRED_MESSAGE,
  getCrossActorEditState,
  type CrossActorEditState,
} from "../logic/actor-links.js";
import {
  clampRelationStatus,
  removeFactionRelation,
  toggleZoneTutorUnlocked,
  upsertFactionRelation,
} from "../logic/relations.js";
import { recordLogNote, recordSheetChange } from "../logging/change-log.js";
import {
  improveEmbeddedUpgrade,
  toggleEmbeddedUpgradeUnlocked,
} from "../sheets/sheet-helpers.js";
import {
  getCharacterSystem,
  getCrewSystem,
  getFactionSystem,
  getNpcSystem,
  getUpgradeSystem,
  getZoneSystem,
} from "../types/system.js";
import {
  GRANT_CONTACT_OBSERVER_QUERY,
  handleGrantContactObserverQuery,
} from "./actor-links.js";
import { advanceWorldClock, resolveAutoClockFolder } from "./clock.js";
import {
  DELETE_TRIGGERING_CLOCK_QUERY,
  DISPATCH_CLOCK_EVENT_QUERY,
  handleDeleteTriggeringClockQuery,
  handleDispatchClockEventQuery,
} from "./events.js";
import { ENSURE_AUTO_SORT_FOLDER_QUERY, resolveAutoContactFolder } from "./folders.js";
import { generateAndCreateNpcActor } from "./npc-generator.js";

export const SYNC_FACTION_RELATION_QUERY = `${SYSTEM_ID}.syncFactionRelation` as const;
export const UPDATE_COHORT_STATUS_QUERY = `${SYSTEM_ID}.updateCohortStatus` as const;
export const UPDATE_ZONE_STATE_QUERY = `${SYSTEM_ID}.updateZoneState` as const;
export const TOGGLE_ZONE_UPGRADE_QUERY = `${SYSTEM_ID}.toggleZoneUpgrade` as const;
export const IMPROVE_ZONE_UPGRADE_QUERY = `${SYSTEM_ID}.improveZoneUpgrade` as const;
export const TOGGLE_ZONE_TUTOR_QUERY = `${SYSTEM_ID}.toggleZoneTutor` as const;
export const GENERATE_CONTACT_QUERY = `${SYSTEM_ID}.generateContact` as const;
export const ADVANCE_CLOCK_QUERY = `${SYSTEM_ID}.advanceClock` as const;

const OWNER_ACTOR_TYPES = ["character", "npc", "faction", "zone", "crew"] as const;
const ZONE_TRACK_MAX: Record<"heat" | "rep", number> = {
  heat: ZONE_MAX_HEAT,
  rep: ZONE_MAX_REP,
};

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null;
}

/**
 * Determine whether the Foundry query `caller` holds Owner permission on `actor`.
 * Always rejects missing/unauthenticated callers.
 *
 * @param actor - Target Foundry Actor document.
 * @param caller - Authenticated User supplied by Foundry's `CONFIG.queries` context.
 * @returns `true` if `caller` is a GM or owns `actor`.
 */
export function callerOwnsActor(actor: Actor, caller: UserDocument | undefined): boolean {
  if (!caller) return false;
  if (caller.isGM) return true;
  if (typeof actor.testUserPermission === "function") {
    return actor.testUserPermission(caller, "OWNER");
  }
  const ownership = actor.ownership ?? {};
  const direct = ownership[caller.id];
  if (typeof direct === "number" && direct >= 3) return true;
  const def = ownership.default;
  return typeof def === "number" && def >= 3;
}

/**
 * Display the standard warning toast explaining that an active GM is required.
 */
export function warnGmRequired(): void {
  ui.notifications.warn(GM_REQUIRED_MESSAGE);
}

/**
 * Resolve how the current user can mutate `target` (`direct`, `gm-query`, or `gm-offline`).
 *
 * @param target - Target Actor (or `null`/`undefined`).
 * @returns Edit mode for UI controls and action routing.
 */
export function getClientCrossActorEditState(
  target: { readonly isOwner?: boolean } | null | undefined,
): CrossActorEditState {
  const isOwner = target?.isOwner === true;
  const hasActiveGm = Boolean(game.users?.activeGM);
  const canQuery = game.user?.hasPermission ? game.user.hasPermission("QUERY_USER") : true;
  return getCrossActorEditState(isOwner, hasActiveGm, canQuery);
}

/**
 * Execute a named GM `CONFIG.queries` request when an active GM and `QUERY_USER`
 * permission are available, otherwise display a warning toast and return `null`.
 *
 * @param queryName - Registered `CONFIG.queries` key.
 * @param payload - JSON-serializable query payload.
 * @returns Query return value, or `null` when unavailable/failed.
 */
export async function dispatchGmQuery<T = boolean>(
  queryName: string,
  payload: Record<string, unknown>,
): Promise<T | null> {
  const canQuery = game.user?.hasPermission ? game.user.hasPermission("QUERY_USER") : true;
  const activeGm = game.users?.activeGM;
  if (!canQuery || !activeGm?.query) {
    warnGmRequired();
    return null;
  }
  try {
    return (await activeGm.query(queryName, payload)) as T;
  } catch (err) {
    console.warn(`Disjunctus | GM query '${queryName}' failed:`, err);
    warnGmRequired();
    return null;
  }
}

/**
 * GM query handler (`SYNC_FACTION_RELATION_QUERY`): atomically sets or removes
 * a symmetric relation between two distinct `faction`/`crew` Actors after verifying
 * caller ownership on `sourceUuid`.
 */
export async function handleSyncFactionRelationQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  if (game.user?.isActiveGM !== true) return false;
  if (!isRecord(payload)) return false;

  const sourceUuid = typeof payload.sourceUuid === "string" ? payload.sourceUuid.trim() : "";
  const targetUuid = typeof payload.targetUuid === "string" ? payload.targetUuid.trim() : "";
  const statusRaw = payload.status;
  if (!sourceUuid || !targetUuid || sourceUuid === targetUuid) return false;
  if (statusRaw !== null && (typeof statusRaw !== "number" || !Number.isFinite(statusRaw))) {
    return false;
  }

  const [source, target] = await Promise.all([fromUuid(sourceUuid), fromUuid(targetUuid)]);
  if (!source || !target || !("items" in source) || !("items" in target)) return false;
  if (!["faction", "crew"].includes(source.type) || !["faction", "crew"].includes(target.type)) {
    return false;
  }
  if (source.uuid === target.uuid) return false;
  if (!callerOwnsActor(source, context?.user)) return false;

  if (statusRaw === null) {
    const srcRes = removeFactionRelation(source.system.relations, target);
    const tgtRes = removeFactionRelation(target.system.relations, source);
    if (srcRes.changed) await source.update({ "system.relations": srcRes.relations });
    if (tgtRes.changed) await target.update({ "system.relations": tgtRes.relations });
    return true;
  }

  const clamped = clampRelationStatus(statusRaw);
  const srcRes = upsertFactionRelation(source.system.relations, target, clamped);
  const tgtRes = upsertFactionRelation(target.system.relations, source, clamped);
  if (srcRes.changed) await source.update({ "system.relations": srcRes.relations });
  if (tgtRes.changed) await target.update({ "system.relations": tgtRes.relations });
  return true;
}

/**
 * GM query handler (`UPDATE_COHORT_STATUS_QUERY`): updates `cohortHarm` (`0..2`)
 * and/or `cohortArmor` on a Cohort NPC linked to a caller-owned Crew.
 */
export async function handleUpdateCohortStatusQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  if (game.user?.isActiveGM !== true) return false;
  if (!isRecord(payload)) return false;

  const crewUuid = typeof payload.crewUuid === "string" ? payload.crewUuid.trim() : "";
  const npcUuid = typeof payload.npcUuid === "string" ? payload.npcUuid.trim() : "";
  if (!crewUuid || !npcUuid) return false;

  const hasHarm = payload.cohortHarm !== undefined;
  const hasArmor = payload.cohortArmor !== undefined;
  if (!hasHarm && !hasArmor) return false;

  const [crew, npc] = await Promise.all([fromUuid(crewUuid), fromUuid(npcUuid)]);
  if (!crew || !npc || !("items" in crew) || !("items" in npc)) return false;
  if (crew.type !== "crew" || npc.type !== "npc" || !getNpcSystem(npc).isCohort) return false;
  if (!callerOwnsActor(crew, context?.user)) return false;

  const isLinked = getCrewSystem(crew).contacts.some((c) => matchesActorRef(c.actorUuid, npc));
  if (!isLinked) return false;

  const updates: Record<string, unknown> = {};
  if (hasHarm) {
    const num = Number(payload.cohortHarm);
    if (!Number.isFinite(num)) return false;
    updates["system.cohortHarm"] = Math.max(0, Math.min(2, Math.trunc(num)));
  }
  if (hasArmor) {
    if (typeof payload.cohortArmor !== "boolean") return false;
    updates["system.cohortArmor"] = payload.cohortArmor;
  }

  await npc.update(updates);
  return true;
}

/**
 * GM query handler (`UPDATE_ZONE_STATE_QUERY`): updates `heat`, `known`, `rep`, or
 * `pointOfContactUuid` on a Zone linked to a caller-owned Crew.
 * When `heat` reaches `8` (`ZONE_MAX_HEAT`), automatically sets `known: true`.
 */
export async function handleUpdateZoneStateQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  if (game.user?.isActiveGM !== true) return false;
  if (!isRecord(payload)) return false;

  const crewUuid = typeof payload.crewUuid === "string" ? payload.crewUuid.trim() : "";
  const zoneUuid = typeof payload.zoneUuid === "string" ? payload.zoneUuid.trim() : "";
  const field = typeof payload.field === "string" ? payload.field : "";
  if (!crewUuid || !zoneUuid) return false;
  if (
    field !== "heat" &&
    field !== "known" &&
    field !== "rep" &&
    field !== "pointOfContactUuid"
  ) {
    return false;
  }

  const [crew, zone] = await Promise.all([fromUuid(crewUuid), fromUuid(zoneUuid)]);
  if (!crew || !zone || !("items" in crew) || !("items" in zone)) return false;
  if (crew.type !== "crew" || zone.type !== "zone") return false;
  if (!callerOwnsActor(crew, context?.user)) return false;

  if (!getCrewSystem(crew).zones.some((z) => matchesActorRef(z, zone))) return false;

  if (field === "pointOfContactUuid") {
    if (typeof payload.value !== "string") return false;
    const nextPoc = payload.value.trim();
    if (nextPoc) {
      const npc = await fromUuid(nextPoc);
      if (!npc || !("items" in npc) || npc.type !== "npc") return false;
    }
    await zone.update({ "system.pointOfContactUuid": nextPoc });
    return true;
  }

  if (field === "known") {
    if (typeof payload.value !== "boolean") return false;
    await zone.update({ "system.known": payload.value });
    return true;
  }

  if (typeof payload.value !== "number" || !Number.isFinite(payload.value)) return false;
  const maxVal = ZONE_TRACK_MAX[field];
  const clamped = Math.max(0, Math.min(maxVal, Math.trunc(payload.value)));
  const updates: Record<string, unknown> = { [`system.${field}`]: clamped };
  if (field === "heat" && clamped >= ZONE_MAX_HEAT) {
    updates["system.known"] = true;
  }
  await zone.update(updates);
  return true;
}

/**
 * GM query handler (`TOGGLE_ZONE_UPGRADE_QUERY`): toggles `unlocked` on
 * an embedded Zone Upgrade owned by a Zone linked to a caller-owned Crew.
 */
export async function handleToggleZoneUpgradeQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  if (game.user?.isActiveGM !== true) return false;
  if (!isRecord(payload)) return false;

  const crewUuid = typeof payload.crewUuid === "string" ? payload.crewUuid.trim() : "";
  const zoneUuid = typeof payload.zoneUuid === "string" ? payload.zoneUuid.trim() : "";
  const itemId = typeof payload.itemId === "string" ? payload.itemId.trim() : "";
  if (!crewUuid || !zoneUuid || !itemId) return false;

  const [crew, zone] = await Promise.all([fromUuid(crewUuid), fromUuid(zoneUuid)]);
  if (!crew || !zone || !("items" in crew) || !("items" in zone)) return false;
  if (crew.type !== "crew" || zone.type !== "zone") return false;
  if (!callerOwnsActor(crew, context?.user)) return false;

  if (!getCrewSystem(crew).zones.some((z) => matchesActorRef(z, zone))) return false;

  const item = zone.items.get(itemId);
  if (!item || item.type !== "upgrade" || getUpgradeSystem(item).scope !== "zone") return false;

  await toggleEmbeddedUpgradeUnlocked(zone, itemId);
  return true;
}

/**
 * GM query handler (`IMPROVE_ZONE_UPGRADE_QUERY`): unlocks the next Improvement tier
 * on an embedded Zone Upgrade owned by a Zone linked to a caller-owned Crew.
 */
export async function handleImproveZoneUpgradeQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  if (game.user?.isActiveGM !== true) return false;
  if (!isRecord(payload)) return false;

  const crewUuid = typeof payload.crewUuid === "string" ? payload.crewUuid.trim() : "";
  const zoneUuid = typeof payload.zoneUuid === "string" ? payload.zoneUuid.trim() : "";
  const itemId = typeof payload.itemId === "string" ? payload.itemId.trim() : "";
  if (!crewUuid || !zoneUuid || !itemId) return false;

  const [crew, zone] = await Promise.all([fromUuid(crewUuid), fromUuid(zoneUuid)]);
  if (!crew || !zone || !("items" in crew) || !("items" in zone)) return false;
  if (crew.type !== "crew" || zone.type !== "zone") return false;
  if (!callerOwnsActor(crew, context?.user)) return false;

  if (!getCrewSystem(crew).zones.some((z) => matchesActorRef(z, zone))) return false;

  const item = zone.items.get(itemId);
  if (!item || item.type !== "upgrade" || getUpgradeSystem(item).scope !== "zone") return false;

  await improveEmbeddedUpgrade(zone, itemId);
  return true;
}

/**
 * GM query handler (`TOGGLE_ZONE_TUTOR_QUERY`): toggles `unlocked` on a Tutor entry
 * stored in `zone.system.tutors` for a Zone linked to a caller-owned Crew.
 */
export async function handleToggleZoneTutorQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  if (game.user?.isActiveGM !== true) return false;
  if (!isRecord(payload)) return false;

  const crewUuid = typeof payload.crewUuid === "string" ? payload.crewUuid.trim() : "";
  const zoneUuid = typeof payload.zoneUuid === "string" ? payload.zoneUuid.trim() : "";
  const tutorUuid = typeof payload.tutorUuid === "string" ? payload.tutorUuid.trim() : "";
  if (!crewUuid || !zoneUuid || !tutorUuid) return false;

  const [crew, zone] = await Promise.all([fromUuid(crewUuid), fromUuid(zoneUuid)]);
  if (!crew || !zone || !("items" in crew) || !("items" in zone)) return false;
  if (crew.type !== "crew" || zone.type !== "zone") return false;
  if (!callerOwnsActor(crew, context?.user)) return false;
  if (!getCrewSystem(crew).zones.some((z) => matchesActorRef(z, zone))) return false;

  const res = toggleZoneTutorUnlocked(getZoneSystem(zone).tutors, {
    uuid: tutorUuid,
    id: tutorUuid.split(".").pop() ?? tutorUuid,
  });
  if (!res.changed) return false;
  await zone.update({ "system.tutors": res.tutors });
  return true;
}

/**
 * GM query handler (`ADVANCE_CLOCK_QUERY`): advances or rewinds a Clock Actor
 * when the caller owns the Clock or owns a sheet linking it.
 */
export async function handleAdvanceClockQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  if (game.user?.isActiveGM !== true) return false;
  if (!isRecord(payload)) return false;

  const clockUuid = typeof payload.clockUuid === "string" ? payload.clockUuid.trim() : "";
  const rawDelta = typeof payload.delta === "number" ? payload.delta : 0;
  if (!clockUuid || !Number.isFinite(rawDelta) || Math.trunc(rawDelta) === 0) return false;
  const delta = Math.max(-12, Math.min(12, Math.trunc(rawDelta)));

  const clock = await fromUuid(clockUuid);
  if (!clock || !("items" in clock) || clock.type !== "clock") return false;

  const caller = context?.user;
  const directOwner = callerOwnsActor(clock, caller);
  const getLinkedClocks = (doc: Actor): readonly string[] => {
    if (doc.type === "character") return getCharacterSystem(doc).clocks;
    if (doc.type === "crew") return getCrewSystem(doc).clocks;
    if (doc.type === "faction") return getFactionSystem(doc).clocks;
    if (doc.type === "zone") return getZoneSystem(doc).clocks;
    if (doc.type === "npc") return getNpcSystem(doc).clocks;
    return [];
  };
  const linkedOwner =
    directOwner ||
    game.actors.contents.some(
      (owner) =>
        (OWNER_ACTOR_TYPES as readonly string[]).includes(owner.type) &&
        callerOwnsActor(owner, caller) &&
        getLinkedClocks(owner).some((c) => matchesActorRef(c, clock)),
    );

  if (!linkedOwner) return false;

  await advanceWorldClock(clock, delta, context?.user?.id);
  return true;
}

/**
 * GM query handler (`ENSURE_AUTO_SORT_FOLDER_QUERY`): resolves or creates an auto-sort
 * folder path for a Clock (`clock`) or Contact (`contact`) created by a Player who owns
 * `ownerUuid`, recomputing folder segments server-side from world settings.
 */
export async function handleEnsureAutoSortFolderQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<string | null> {
  if (game.user?.isActiveGM !== true) return null;
  if (!isRecord(payload)) return null;

  const ownerUuid = typeof payload.ownerUuid === "string" ? payload.ownerUuid.trim() : "";
  const kind = payload.kind;
  if (!ownerUuid || (kind !== "clock" && kind !== "contact")) return null;

  const owner = await fromUuid(ownerUuid);
  if (!owner || !("items" in owner)) return null;
  if (!callerOwnsActor(owner, context?.user)) return null;

  if (kind === "clock") {
    if (!(OWNER_ACTOR_TYPES as readonly string[]).includes(owner.type)) return null;
    const autoSort =
      owner.type === "character"
        ? getCharacterSystem(owner).autoSortClocks
        : owner.type === "crew"
          ? getCrewSystem(owner).autoSortClocks
          : owner.type === "faction"
            ? getFactionSystem(owner).autoSortClocks
            : owner.type === "zone"
              ? getZoneSystem(owner).autoSortClocks
              : getNpcSystem(owner).autoSortClocks;
    if (!autoSort) return null;
    const category = normalizeClockCategory(payload.category);
    return resolveAutoClockFolder(category, owner);
  }

  if (owner.type !== "character" || !getCharacterSystem(owner).autoSortContacts) return null;
  return resolveAutoContactFolder(owner);
}

/**
 * GM query handler (`GENERATE_CONTACT_QUERY`): generates a fresh NPC Contact matching
 * caller-supplied tags for a Character owned by the caller (used when a player lacks
 * `ACTOR_CREATE` permission during Class setup) and returns its newly created UUID.
 */
export async function handleGenerateContactQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<string | null> {
  if (game.user?.isActiveGM !== true) return null;
  if (!isRecord(payload)) return null;

  const characterUuid = typeof payload.characterUuid === "string" ? payload.characterUuid.trim() : "";
  const contactTags = Array.isArray(payload.contactTags)
    ? payload.contactTags.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
    : [];
  const rawFolderId = typeof payload.folderId === "string" && payload.folderId.trim() ? payload.folderId.trim() : null;
  if (!characterUuid) return null;

  const character = await fromUuid(characterUuid);
  if (!character || !("items" in character) || character.type !== "character") return null;
  if (!callerOwnsActor(character, context?.user)) return null;

  const folderId = rawFolderId ?? (await resolveAutoContactFolder(character));
  const created = await generateAndCreateNpcActor({
    contactTags,
    isContact: true,
    folderId,
    grantObserver: true,
  });
  return created?.uuid ?? null;
}

/**
 * Register all Disjunctus `CONFIG.queries` handlers during Foundry `init`.
 */
export function registerGmQueries(): void {
  CONFIG.queries = CONFIG.queries ?? {};
  CONFIG.queries[GRANT_CONTACT_OBSERVER_QUERY] = handleGrantContactObserverQuery;
  CONFIG.queries[SYNC_FACTION_RELATION_QUERY] = handleSyncFactionRelationQuery;
  CONFIG.queries[UPDATE_COHORT_STATUS_QUERY] = handleUpdateCohortStatusQuery;
  CONFIG.queries[UPDATE_ZONE_STATE_QUERY] = handleUpdateZoneStateQuery;
  CONFIG.queries[TOGGLE_ZONE_UPGRADE_QUERY] = handleToggleZoneUpgradeQuery;
  CONFIG.queries[IMPROVE_ZONE_UPGRADE_QUERY] = handleImproveZoneUpgradeQuery;
  CONFIG.queries[TOGGLE_ZONE_TUTOR_QUERY] = handleToggleZoneTutorQuery;
  CONFIG.queries[ADVANCE_CLOCK_QUERY] = handleAdvanceClockQuery;
  CONFIG.queries[ENSURE_AUTO_SORT_FOLDER_QUERY] = handleEnsureAutoSortFolderQuery;
  CONFIG.queries[DISPATCH_CLOCK_EVENT_QUERY] = handleDispatchClockEventQuery;
  CONFIG.queries[DELETE_TRIGGERING_CLOCK_QUERY] = handleDeleteTriggeringClockQuery;
  CONFIG.queries[GENERATE_CONTACT_QUERY] = handleGenerateContactQuery;
}

/**
 * Request generation of a fresh NPC Contact with `contactTags` via active GM when
 * the current client lacks `ACTOR_CREATE` permission.
 *
 * @param characterUuid - Receiving Character Actor UUID.
 * @param contactTags - Class/request contact tags steering generation.
 * @param folderId - Optional pre-resolved folder ID.
 * @returns Created NPC Actor UUID or `null`.
 */
export async function requestGenerateContact(
  characterUuid: string,
  contactTags: readonly string[],
  folderId: string | null,
): Promise<string | null> {
  const res = await dispatchGmQuery<string | null>(GENERATE_CONTACT_QUERY, {
    characterUuid,
    contactTags,
    folderId,
  });
  return typeof res === "string" && res.trim() ? res.trim() : null;
}

/**
 * Update a Cohort NPC's Harm or Armor either directly (if owner) or via GM query.
 */
export async function requestCohortStatusUpdate(
  crew: Actor,
  npc: Actor,
  update: { readonly cohortHarm?: number; readonly cohortArmor?: boolean },
): Promise<boolean> {
  if (npc.isOwner) {
    const directPayload: Record<string, unknown> = {};
    if (update.cohortHarm !== undefined) {
      directPayload["system.cohortHarm"] = Math.max(0, Math.min(2, Math.trunc(update.cohortHarm)));
    }
    if (update.cohortArmor !== undefined) {
      directPayload["system.cohortArmor"] = update.cohortArmor;
    }
    await npc.update(directPayload);
    return true;
  }
  const res = await dispatchGmQuery<boolean>(UPDATE_COHORT_STATUS_QUERY, {
    crewUuid: crew.uuid,
    npcUuid: npc.uuid,
    ...update,
  });
  return res === true;
}

/**
 * Update a linked Zone's Heat, Known toggle, Rep, or Point of Contact directly (if owner) or via GM query.
 * Automatically sets `system.known = true` when `field === "heat"` and `value >= 8`.
 */
export async function requestZoneStateUpdate(
  crew: Actor,
  zone: Actor,
  field: "heat" | "known" | "rep" | "pointOfContactUuid",
  value: number | boolean | string,
): Promise<boolean> {
  const prevZoneSys = getZoneSystem(zone);
  const prevVal = prevZoneSys[field];

  let ok = false;
  if (zone.isOwner) {
    const updates: Record<string, unknown> = { [`system.${field}`]: value };
    if (field === "heat" && typeof value === "number" && value >= ZONE_MAX_HEAT) {
      updates["system.known"] = true;
    }
    await zone.update(updates);
    ok = true;
  } else {
    const res = await dispatchGmQuery<boolean>(UPDATE_ZONE_STATE_QUERY, {
      crewUuid: crew.uuid,
      zoneUuid: zone.uuid,
      field,
      value,
    });
    ok = res === true;
  }

  if (ok && prevVal !== value) {
    if (field === "heat" || field === "rep") {
      const label = field === "heat" ? "Heat" : "Rep";
      await recordSheetChange("crew", zone, `${label}: ${prevVal} → ${value}`, `system.${field}`, prevVal, value);
    } else if (field === "known") {
      await recordSheetChange(
        "crew",
        zone,
        `Known: ${prevVal ? "Yes" : "No"} → ${value ? "Yes" : "No"}`,
        "system.known",
        prevVal,
        value,
      );
    } else if (field === "pointOfContactUuid") {
      await recordLogNote("crew", zone, `Updated Point of Contact`);
    }
  }
  return ok;
}

/**
 * Toggle an embedded Zone Upgrade's `unlocked` flag directly (if owner) or via GM query.
 */
export async function requestZoneUpgradeUnlocked(
  crew: Actor,
  zone: Actor,
  itemId: string,
): Promise<boolean> {
  if (zone.isOwner) {
    await toggleEmbeddedUpgradeUnlocked(zone, itemId);
    return true;
  }
  const res = await dispatchGmQuery<boolean>(TOGGLE_ZONE_UPGRADE_QUERY, {
    crewUuid: crew.uuid,
    zoneUuid: zone.uuid,
    itemId,
  });
  return res === true;
}

/**
 * Unlock the next Improvement tier on an embedded Zone Upgrade directly (if owner) or via GM query.
 */
export async function requestZoneUpgradeImprove(
  crew: Actor,
  zone: Actor,
  itemId: string,
): Promise<boolean> {
  if (zone.isOwner) {
    await improveEmbeddedUpgrade(zone, itemId);
    return true;
  }
  const res = await dispatchGmQuery<boolean>(IMPROVE_ZONE_UPGRADE_QUERY, {
    crewUuid: crew.uuid,
    zoneUuid: zone.uuid,
    itemId,
  });
  return res === true;
}

/**
 * Toggle a Tutor's `unlocked` state on a Zone directly (if owner) or via GM query.
 */
export async function requestToggleZoneTutor(
  crew: Actor,
  zone: Actor,
  tutorUuid: string,
): Promise<boolean> {
  let ok = false;
  if (zone.isOwner) {
    const res = toggleZoneTutorUnlocked(getZoneSystem(zone).tutors, {
      uuid: tutorUuid,
      id: tutorUuid.split(".").pop() ?? tutorUuid,
    });
    if (!res.changed) return false;
    await zone.update({ "system.tutors": res.tutors });
    ok = true;
  } else {
    const res = await dispatchGmQuery<boolean>(TOGGLE_ZONE_TUTOR_QUERY, {
      crewUuid: crew.uuid,
      zoneUuid: zone.uuid,
      tutorUuid,
    });
    ok = res === true;
  }

  if (ok) {
    const tutorName =
      game.actors.contents.find((a) => matchesActorRef(tutorUuid, a))?.name ?? "Tutor";
    await recordLogNote("crew", zone, `Toggled Tutor: ${tutorName}`);
  }
  return ok;
}

/**
 * Advance or rewind a Clock directly (if owner) or via GM query.
 */
export async function requestAdvanceClock(clock: Actor, delta: number): Promise<boolean> {
  if (clock.type !== "clock") return false;
  if (clock.isOwner) {
    await advanceWorldClock(clock, delta);
    return true;
  }
  const res = await dispatchGmQuery<boolean>(ADVANCE_CLOCK_QUERY, {
    clockUuid: clock.uuid,
    delta,
  });
  return res === true;
}
