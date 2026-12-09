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
  toggleZoneMedicUnlocked,
  toggleZoneMerchantUnlocked,
  toggleZoneTutorUnlocked,
  upsertFactionRelation,
  removeFactionRelation,
  clampRelationStatus,
} from "../logic/relations.js";
import { getWorldBooleanSetting } from "../logging/settings.js";
import { recordLogNote, recordSheetChange } from "../logging/change-log.js";
import { DELETE_PUBLIC_LOG_QUERY } from "../logic/change-log.js";
import { normalizeEventBlueprint, type EventBlueprint } from "../logic/events.js";
import {
  collectActorWhisperRecipients,
  findOwningPlayerIds,
  normalizeRollDialogConfig,
  normalizeUseForceDialogConfig,
  type RollDialogConfig,
  type UseForceDialogConfig,
} from "../logic/rolls.js";
import { escapeHtml } from "../logic/text.js";
import {
  improveEmbeddedUpgrade,
  toggleEmbeddedUpgradeUnlocked,
} from "../sheets/sheet-helpers.js";
import {
  getAbilitySystem,
  getCharacterSystem,
  getCrewSystem,
  getDisjunctusChatFlags,
  getFactionSystem,
  getNpcSystem,
  getUpgradeSystem,
  getZoneSystem,
} from "../types/system.js";
import type { DisjunctusActor } from "./actor.js";
import {
  GRANT_CONTACT_OBSERVER_QUERY,
  handleGrantContactObserverQuery,
} from "./actor-links.js";
import { advanceWorldClock, createCategorizedClock, resolveAutoClockFolder } from "./clock.js";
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
export const TOGGLE_ZONE_MERCHANT_QUERY = `${SYSTEM_ID}.toggleZoneMerchant` as const;
export const TOGGLE_ZONE_MEDIC_QUERY = `${SYSTEM_ID}.toggleZoneMedic` as const;
export const GENERATE_CONTACT_QUERY = `${SYSTEM_ID}.generateContact` as const;
export const ADVANCE_CLOCK_QUERY = `${SYSTEM_ID}.advanceClock` as const;
export const CREATE_CLOCK_QUERY = `${SYSTEM_ID}.createClock` as const;
export const GRANT_CREW_MEMBERS_RESOURCE_QUERY = `${SYSTEM_ID}.grantCrewMembersResource` as const;
export const UPDATE_ZONE_UPGRADE_QUERY = `${SYSTEM_ID}.updateZoneUpgrade` as const;
export const GRANT_CREW_ABILITY_QUERY = `${SYSTEM_ID}.grantCrewAbility` as const;
export const SEND_ROLL_DIALOG_QUERY = `${SYSTEM_ID}.sendRollDialog` as const;
export const SEND_USE_FORCE_DIALOG_QUERY = `${SYSTEM_ID}.sendUseForceDialog` as const;
export const RESOLVE_INVOKE_PROMPT_QUERY = `${SYSTEM_ID}.resolveInvokePrompt` as const;
export { DELETE_PUBLIC_LOG_QUERY };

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
 * Ensure an NPC Actor has at least `OBSERVER` (`2`) default ownership when the
 * active GM or an owner unlocks or links it for players.
 *
 * @param npc - NPC Actor document.
 */
export async function ensureNpcObserverOwnership(npc: Actor): Promise<void> {
  if (npc.type !== "npc") return;
  if (game.user?.isActiveGM !== true && !npc.isOwner) return;
  const currentDefault = npc.ownership?.default;
  if (typeof currentDefault === "number" && currentDefault >= 2) return;
  await npc.update({ "ownership.default": 2 });
}

type ZoneUnlockableKind = "tutor" | "merchant" | "medic";

const ZONE_UNLOCKABLE_CONFIG: Record<
  ZoneUnlockableKind,
  {
    readonly field: "tutors" | "merchants" | "medics";
    readonly payloadKey: "tutorUuid" | "merchantUuid" | "medicUuid";
    readonly queryName: string;
    readonly label: string;
    readonly toggleFn: (
      entries: unknown,
      ref: { readonly uuid: string; readonly id: string },
    ) => {
      readonly nextEntries: unknown;
      readonly changed: boolean;
      readonly unlocked: boolean;
    };
  }
> = {
  tutor: {
    field: "tutors",
    payloadKey: "tutorUuid",
    queryName: TOGGLE_ZONE_TUTOR_QUERY,
    label: "Tutor",
    toggleFn: (entries, ref) => {
      const res = toggleZoneTutorUnlocked(entries, ref);
      return { nextEntries: res.tutors, changed: res.changed, unlocked: res.unlocked };
    },
  },
  merchant: {
    field: "merchants",
    payloadKey: "merchantUuid",
    queryName: TOGGLE_ZONE_MERCHANT_QUERY,
    label: "Merchant",
    toggleFn: (entries, ref) => {
      const res = toggleZoneMerchantUnlocked(entries, ref);
      return { nextEntries: res.merchants, changed: res.changed, unlocked: res.unlocked };
    },
  },
  medic: {
    field: "medics",
    payloadKey: "medicUuid",
    queryName: TOGGLE_ZONE_MEDIC_QUERY,
    label: "Medic",
    toggleFn: (entries, ref) => {
      const res = toggleZoneMedicUnlocked(entries, ref);
      return { nextEntries: res.medics, changed: res.changed, unlocked: res.unlocked };
    },
  },
};

async function handleToggleZoneUnlockableQuery(
  kind: ZoneUnlockableKind,
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  if (game.user?.isActiveGM !== true) return false;
  if (!isRecord(payload)) return false;

  const cfg = ZONE_UNLOCKABLE_CONFIG[kind];
  const crewUuid = typeof payload.crewUuid === "string" ? payload.crewUuid.trim() : "";
  const zoneUuid = typeof payload.zoneUuid === "string" ? payload.zoneUuid.trim() : "";
  const rawTarget = payload[cfg.payloadKey];
  const targetUuid = typeof rawTarget === "string" ? rawTarget.trim() : "";
  if (!crewUuid || !zoneUuid || !targetUuid) return false;

  const [crew, zone] = await Promise.all([fromUuid(crewUuid), fromUuid(zoneUuid)]);
  if (!crew || !zone || !("items" in crew) || !("items" in zone)) return false;
  if (crew.type !== "crew" || zone.type !== "zone") return false;
  if (!callerOwnsActor(crew, context?.user)) return false;
  if (!getCrewSystem(crew).zones.some((z) => matchesActorRef(z, zone))) return false;

  const targetRef = { uuid: targetUuid, id: targetUuid.split(".").pop() ?? targetUuid };
  const zSys = getZoneSystem(zone);
  const res = cfg.toggleFn(zSys[cfg.field], targetRef);
  if (!res.changed) return false;
  await zone.update({ [`system.${cfg.field}`]: res.nextEntries });

  if (res.unlocked) {
    const npcDoc = await fromUuid(targetUuid);
    if (npcDoc && "items" in npcDoc && npcDoc.type === "npc") {
      await ensureNpcObserverOwnership(npcDoc);
    }
  }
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
  return handleToggleZoneUnlockableQuery("tutor", payload, context);
}

/**
 * GM query handler (`TOGGLE_ZONE_MERCHANT_QUERY`): toggles `unlocked` on a Merchant entry
 * stored in `zone.system.merchants` for a Zone linked to a caller-owned Crew.
 */
export async function handleToggleZoneMerchantQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  return handleToggleZoneUnlockableQuery("merchant", payload, context);
}

/**
 * GM query handler (`TOGGLE_ZONE_MEDIC_QUERY`): toggles `unlocked` on a Medic entry
 * stored in `zone.system.medics` for a Zone linked to a caller-owned Crew.
 */
export async function handleToggleZoneMedicQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  return handleToggleZoneUnlockableQuery("medic", payload, context);
}

/**
 * GM query handler (`CREATE_CLOCK_QUERY`): creates a world `clock` Actor on behalf
 * of a caller who owns `ownerUuid`, inheriting ownership and linking cleanly.
 */
export async function handleCreateClockQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<string | null> {
  if (game.user?.isActiveGM !== true) return null;
  if (!isRecord(payload)) return null;

  const ownerUuid = typeof payload.ownerUuid === "string" ? payload.ownerUuid.trim() : "";
  if (!ownerUuid) return null;

  const owner = await fromUuid(ownerUuid);
  if (!owner || !("items" in owner)) return null;
  if (!["character", "crew"].includes(owner.type)) return null;
  if (!callerOwnsActor(owner, context?.user)) return null;

  const category = normalizeClockCategory(payload.category);
  const bypassPlayerRestriction = payload.bypassPlayerRestriction === true;
  if (
    getWorldBooleanSetting("restrictPlayerClocks") &&
    !(bypassPlayerRestriction && (category === "project" || category === "other"))
  ) {
    return null;
  }

  const name = typeof payload.name === "string" && payload.name.trim() ? payload.name.trim() : undefined;
  const rawMax = typeof payload.max === "number" && Number.isFinite(payload.max) ? payload.max : undefined;
  const description = typeof payload.description === "string" ? payload.description : undefined;
  const completionEvent: EventBlueprint | null =
    payload.completionEvent !== undefined ? normalizeEventBlueprint(payload.completionEvent) : null;
  const deleteOnComplete =
    typeof payload.deleteOnComplete === "boolean" ? payload.deleteOnComplete : undefined;

  const created = await createCategorizedClock(category, owner as DisjunctusActor, name, {
    ...(rawMax !== undefined ? { max: rawMax } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(payload.completionEvent !== undefined ? { completionEvent } : {}),
    ...(deleteOnComplete !== undefined ? { deleteOnComplete } : {}),
    bypassPlayerRestriction: true,
  });
  return created?.uuid ?? null;
}

/**
 * GM query handler (`GRANT_CREW_MEMBERS_RESOURCE_QUERY`): awards XP or Stash to all
 * Character Actors linked to a caller-owned Crew.
 */
export async function handleGrantCrewMembersResourceQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<number> {
  if (game.user?.isActiveGM !== true) return 0;
  if (!isRecord(payload)) return 0;

  const crewUuid = typeof payload.crewUuid === "string" ? payload.crewUuid.trim() : "";
  const field = payload.field;
  const rawAmount = typeof payload.amount === "number" ? payload.amount : NaN;
  if (!crewUuid || (field !== "xp" && field !== "stash") || !Number.isFinite(rawAmount)) {
    return 0;
  }
  const amount = Math.max(1, Math.min(20, Math.trunc(rawAmount)));

  const crew = await fromUuid(crewUuid);
  if (!crew || !("items" in crew) || crew.type !== "crew") return 0;
  if (!callerOwnsActor(crew, context?.user)) return 0;

  const members = game.actors.contents.filter(
    (a) => a.type === "character" && matchesActorRef(getCharacterSystem(a).crewUuid, crew),
  );
  let count = 0;
  for (const pc of members) {
    if (field === "xp") {
      const prev = getCharacterSystem(pc).levelUp.xp;
      const next = prev + amount;
      await pc.update({ "system.levelUp.xp": next });
      await recordSheetChange("xp", pc, `XP: ${prev} → ${next}`, "system.levelUp.xp", prev, next);
    } else {
      const prev = getCharacterSystem(pc).stash;
      const next = Math.max(0, Math.min(40, prev + amount));
      await pc.update({ "system.stash": next });
      await recordSheetChange("coinStash", pc, `Stash: ${prev} → ${next}`, "system.stash", prev, next);
    }
    count += 1;
  }
  return count;
}

/**
 * GM query handler (`UPDATE_ZONE_UPGRADE_QUERY`): applies an Event reward update
 * (`unlock`, `selectOption`, `unlockImprovement`, `unlockEnhancement`) to an embedded
 * Zone Upgrade owned by a Zone linked to a caller-owned Crew.
 */
export async function handleUpdateZoneUpgradeQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  if (game.user?.isActiveGM !== true) return false;
  if (!isRecord(payload)) return false;

  const crewUuid = typeof payload.crewUuid === "string" ? payload.crewUuid.trim() : "";
  const zoneUuid = typeof payload.zoneUuid === "string" ? payload.zoneUuid.trim() : "";
  const itemId = typeof payload.itemId === "string" ? payload.itemId.trim() : "";
  const itemName = typeof payload.itemName === "string" ? payload.itemName.trim() : "";
  const mode = payload.mode;
  if (
    !crewUuid ||
    !zoneUuid ||
    (!itemId && !itemName) ||
    (mode !== "unlock" &&
      mode !== "selectOption" &&
      mode !== "unlockImprovement" &&
      mode !== "unlockEnhancement")
  ) {
    return false;
  }

  const [crew, zone] = await Promise.all([fromUuid(crewUuid), fromUuid(zoneUuid)]);
  if (!crew || !zone || !("items" in crew) || !("items" in zone)) return false;
  if (crew.type !== "crew" || zone.type !== "zone") return false;
  if (!callerOwnsActor(crew, context?.user)) return false;
  if (!getCrewSystem(crew).zones.some((z) => matchesActorRef(z, zone))) return false;

  const item =
    (itemId ? zone.items.get(itemId) : undefined) ??
    zone.items.contents.find(
      (i) => i.type === "upgrade" && i.name.trim().toLowerCase() === itemName.toLowerCase(),
    );
  if (!item || item.type !== "upgrade") return false;
  const upgSys = getUpgradeSystem(item);

  if (mode === "unlock") {
    await item.update({ "system.unlocked": true });
    return true;
  }

  if (mode === "selectOption") {
    const optIdx = Number(payload.optionIndex);
    if (!Number.isFinite(optIdx) || optIdx < 0 || optIdx >= upgSys.options.length) return false;
    await item.update({
      "system.unlocked": true,
      "system.selectedOption": Math.trunc(optIdx),
    });
    return true;
  }

  if (mode === "unlockImprovement") {
    const tierIndex = Number(payload.tierIndex);
    if (!Number.isFinite(tierIndex)) return false;
    const ti = Math.trunc(tierIndex);
    const tier = upgSys.improvements[ti];
    if (!tier) return false;
    const rawSel = payload.selectedOption;
    const resolvedOption =
      typeof rawSel === "number" && Number.isFinite(rawSel)
        ? Math.trunc(rawSel)
        : tier.options.length === 1 && tier.selectedOption < 0
          ? 0
          : undefined;
    const updated = upgSys.improvements.map((t, idx) =>
      idx === ti
        ? {
            ...t,
            unlocked: true,
            ...(resolvedOption !== undefined ? { selectedOption: resolvedOption } : {}),
          }
        : t,
    );
    await item.update({ "system.improvements": updated });
    return true;
  }

  const enhIndex = Number(payload.enhancementIndex ?? -1);
  const enhLabel = typeof payload.enhancementLabel === "string" ? payload.enhancementLabel.trim() : "";
  const idx =
    Number.isFinite(enhIndex) && upgSys.enhancements[Math.trunc(enhIndex)] !== undefined
      ? Math.trunc(enhIndex)
      : upgSys.enhancements.findIndex(
          (e) => e.label.trim().toLowerCase() === enhLabel.toLowerCase(),
        );
  if (idx < 0 || !upgSys.enhancements[idx]) return false;
  const updated = upgSys.enhancements.map((e, i) => (i === idx ? { ...e, unlocked: true } : e));
  await item.update({ "system.enhancements": updated });
  return true;
}

/**
 * GM query handler (`GRANT_CREW_ABILITY_QUERY`): embeds a `crewAbility` Item onto
 * `crewUuid` when triggered from a linked Character owned by the caller.
 */
export async function handleGrantCrewAbilityQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  if (game.user?.isActiveGM !== true) return false;
  if (!isRecord(payload)) return false;

  const characterUuid = typeof payload.characterUuid === "string" ? payload.characterUuid.trim() : "";
  const crewUuid = typeof payload.crewUuid === "string" ? payload.crewUuid.trim() : "";
  const itemUuid = typeof payload.itemUuid === "string" ? payload.itemUuid.trim() : "";
  const itemName = typeof payload.itemName === "string" ? payload.itemName.trim() : "";
  if (!characterUuid || !crewUuid || (!itemUuid && !itemName)) return false;

  const [character, crew] = await Promise.all([fromUuid(characterUuid), fromUuid(crewUuid)]);
  if (!character || !crew || !("items" in character) || !("items" in crew)) return false;
  if (character.type !== "character" || crew.type !== "crew") return false;
  if (!callerOwnsActor(character, context?.user)) return false;
  if (!matchesActorRef(getCharacterSystem(character).crewUuid, crew)) return false;

  const worldByUuid = itemUuid ? await fromUuid(itemUuid) : null;
  const worldDoc =
    (worldByUuid && "toObject" in worldByUuid && worldByUuid.type === "ability" ? worldByUuid : null) ??
    game.items.contents.find(
      (i) =>
        i.type === "ability" &&
        getAbilitySystem(i).crewAbility &&
        i.name.trim().toLowerCase() === itemName.toLowerCase(),
    ) ??
    null;

  if (worldDoc && !getAbilitySystem(worldDoc).crewAbility) return false;

  const data = worldDoc
    ? worldDoc.toObject()
    : {
        name: itemName,
        type: "ability",
        system: {
          category: typeof payload.category === "string" ? payload.category : "Crew",
          rarity: typeof payload.rarity === "string" ? payload.rarity : "common",
          forcePower: false,
          crewAbility: true,
          summary: typeof payload.summary === "string" ? payload.summary : "",
        },
      };

  await crew.createEmbeddedDocuments("Item", [data]);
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
 * Client query handler (`SEND_ROLL_DIALOG_QUERY`): opens a GM-sent preconfigured
 * `DisjunctusRollDialog` on an owning player's client.
 */
export async function handleSendRollDialogQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  if (context?.user && context.user.isGM !== true) return false;
  if (!isRecord(payload)) return false;
  const actorUuid = typeof payload.actorUuid === "string" ? payload.actorUuid.trim() : "";
  if (!actorUuid) return false;
  const doc = await fromUuid(actorUuid);
  if (!doc || !("items" in doc) || doc.type !== "character") return false;
  const config = normalizeRollDialogConfig(payload.config);
  const { openRollDialog } = await import("../rolls/roll-dialog.js");
  await openRollDialog(doc as DisjunctusActor, config.tab, config.selectedStat, config);
  return true;
}

/**
 * Client query handler (`SEND_USE_FORCE_DIALOG_QUERY`): opens a GM-sent preconfigured
 * `UseTheForceDialog` on an owning player's client.
 */
export async function handleSendUseForceDialogQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  if (context?.user && context.user.isGM !== true) return false;
  if (!isRecord(payload)) return false;
  const actorUuid = typeof payload.actorUuid === "string" ? payload.actorUuid.trim() : "";
  if (!actorUuid) return false;
  const doc = await fromUuid(actorUuid);
  if (!doc || !("items" in doc) || doc.type !== "character") return false;
  const config = normalizeUseForceDialogConfig(payload.config);
  const { openUseTheForceDialog } = await import("../rolls/use-force-dialog.js");
  await openUseTheForceDialog(doc as DisjunctusActor, config.tab, config);
  return true;
}

/**
 * GM query handler (`RESOLVE_INVOKE_PROMPT_QUERY`): marks a whispered Harm/Trauma
 * invoke prompt `ChatMessage` as resolved so players without `MESSAGE_UPDATE`
 * cannot double-click or re-trigger the prompt.
 */
export async function handleResolveInvokePromptQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  if (game.user?.isActiveGM !== true) return false;
  if (!isRecord(payload)) return false;
  const messageId = typeof payload.messageId === "string" ? payload.messageId.trim() : "";
  const resolution = payload.resolution === "toughedOut" ? "toughedOut" : "accepted";
  if (!messageId) return false;
  const msg = game.messages?.get(messageId);
  if (!msg) return false;
  const sysFlags = (msg.flags?.[SYSTEM_ID] ?? {}) as Record<string, unknown>;
  const invokePrompt =
    typeof sysFlags.invokePrompt === "object" && sysFlags.invokePrompt !== null
      ? (sysFlags.invokePrompt as Record<string, unknown>)
      : null;
  if (!invokePrompt) return false;
  const actorUuid = typeof invokePrompt.actorUuid === "string" ? invokePrompt.actorUuid.trim() : "";
  const actor = actorUuid ? await fromUuid(actorUuid) : null;
  if (context?.user && (!actor || !("items" in actor) || !callerOwnsActor(actor, context.user))) {
    return false;
  }

  await msg.update({
    [`flags.${SYSTEM_ID}.invokePrompt`]: {
      ...invokePrompt,
      resolved: true,
      resolution,
    },
  });
  return true;
}

/**
 * GM query handler (`DELETE_PUBLIC_LOG_QUERY`): deletes a linked public display
 * `ChatMessage` on behalf of a non-GM user who undid the corresponding tidy change log.
 * Restricted strictly to messages tagged with `flags.disjunctus.publicLog`.
 *
 * @param payload - `{ messageId }` payload.
 * @param context - Foundry query caller context.
 * @returns `true` if deleted or already missing, `false` if invalid or unauthorized.
 */
export async function handleDeletePublicLogQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  if (game.user?.isActiveGM !== true) return false;
  if (!isRecord(payload)) return false;
  const messageId = typeof payload.messageId === "string" ? payload.messageId.trim() : "";
  if (!messageId) return false;

  const msg =
    game.messages?.get?.(messageId) ?? game.messages?.contents?.find((m) => m.id === messageId);
  if (!msg) return true;

  const pubFlag = getDisjunctusChatFlags(msg).publicLog;
  if (!pubFlag) return false;

  const caller = context?.user;
  if (!caller) return false;
  let permitted = caller.isGM === true || msg.author?.id === caller.id;
  if (!permitted && pubFlag.actorUuid) {
    const actorDoc =
      game.actors.contents.find((a) => matchesActorRef(pubFlag.actorUuid!, a)) ??
      (await fromUuid(pubFlag.actorUuid));
    if (actorDoc && "items" in actorDoc && callerOwnsActor(actorDoc, caller)) {
      permitted = true;
    }
  }
  if (!permitted) return false;

  await msg.delete();
  return true;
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
  CONFIG.queries[TOGGLE_ZONE_MERCHANT_QUERY] = handleToggleZoneMerchantQuery;
  CONFIG.queries[TOGGLE_ZONE_MEDIC_QUERY] = handleToggleZoneMedicQuery;
  CONFIG.queries[ADVANCE_CLOCK_QUERY] = handleAdvanceClockQuery;
  CONFIG.queries[CREATE_CLOCK_QUERY] = handleCreateClockQuery;
  CONFIG.queries[GRANT_CREW_MEMBERS_RESOURCE_QUERY] = handleGrantCrewMembersResourceQuery;
  CONFIG.queries[UPDATE_ZONE_UPGRADE_QUERY] = handleUpdateZoneUpgradeQuery;
  CONFIG.queries[GRANT_CREW_ABILITY_QUERY] = handleGrantCrewAbilityQuery;
  CONFIG.queries[ENSURE_AUTO_SORT_FOLDER_QUERY] = handleEnsureAutoSortFolderQuery;
  CONFIG.queries[DISPATCH_CLOCK_EVENT_QUERY] = handleDispatchClockEventQuery;
  CONFIG.queries[DELETE_TRIGGERING_CLOCK_QUERY] = handleDeleteTriggeringClockQuery;
  CONFIG.queries[GENERATE_CONTACT_QUERY] = handleGenerateContactQuery;
  CONFIG.queries[SEND_ROLL_DIALOG_QUERY] = handleSendRollDialogQuery;
  CONFIG.queries[SEND_USE_FORCE_DIALOG_QUERY] = handleSendUseForceDialogQuery;
  CONFIG.queries[RESOLVE_INVOKE_PROMPT_QUERY] = handleResolveInvokePromptQuery;
  CONFIG.queries[DELETE_PUBLIC_LOG_QUERY] = handleDeletePublicLogQuery;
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
    const crewOwners = findOwningPlayerIds(crew, game.users?.contents ?? []).allOwnerIds;
    const logOpts = crewOwners.length > 0 ? { extraRecipientIds: crewOwners } : undefined;
    if (field === "heat" || field === "rep") {
      const label = field === "heat" ? "Heat" : "Rep";
      await recordSheetChange("crew", zone, `${label}: ${prevVal} → ${value}`, `system.${field}`, prevVal, value, undefined, logOpts);
    } else if (field === "known") {
      await recordSheetChange(
        "crew",
        zone,
        `Known: ${prevVal ? "Yes" : "No"} → ${value ? "Yes" : "No"}`,
        "system.known",
        prevVal,
        value,
        undefined,
        logOpts,
      );
    } else if (field === "pointOfContactUuid") {
      await recordLogNote("crew", zone, `Updated Point of Contact`, logOpts);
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

async function requestToggleZoneUnlockable(
  kind: ZoneUnlockableKind,
  crew: Actor,
  zone: Actor,
  targetUuid: string,
): Promise<boolean> {
  const cfg = ZONE_UNLOCKABLE_CONFIG[kind];
  const ref = { uuid: targetUuid, id: targetUuid.split(".").pop() ?? targetUuid };
  let ok = false;
  if (zone.isOwner) {
    const zSys = getZoneSystem(zone);
    const res = cfg.toggleFn(zSys[cfg.field], ref);
    if (!res.changed) return false;
    await zone.update({ [`system.${cfg.field}`]: res.nextEntries });
    if (res.unlocked) {
      const npcDoc = await fromUuid(targetUuid);
      if (npcDoc && "items" in npcDoc && npcDoc.type === "npc") {
        await ensureNpcObserverOwnership(npcDoc);
      }
    }
    ok = true;
  } else {
    const res = await dispatchGmQuery<boolean>(cfg.queryName, {
      crewUuid: crew.uuid,
      zoneUuid: zone.uuid,
      [cfg.payloadKey]: targetUuid,
    });
    ok = res === true;
  }

  if (ok) {
    const crewOwners = findOwningPlayerIds(crew, game.users?.contents ?? []).allOwnerIds;
    const logOpts = crewOwners.length > 0 ? { extraRecipientIds: crewOwners } : undefined;
    const targetName =
      game.actors.contents.find((a) => matchesActorRef(targetUuid, a))?.name ?? cfg.label;
    await recordLogNote("crew", zone, `Toggled ${cfg.label}: ${targetName}`, logOpts);
  }
  return ok;
}

/**
 * Toggle a Tutor's `unlocked` state on a Zone directly (if owner) or via GM query.
 */
export async function requestToggleZoneTutor(
  crew: Actor,
  zone: Actor,
  tutorUuid: string,
): Promise<boolean> {
  return requestToggleZoneUnlockable("tutor", crew, zone, tutorUuid);
}

/**
 * Toggle a Merchant's `unlocked` state on a Zone directly (if owner) or via GM query.
 */
export async function requestToggleZoneMerchant(
  crew: Actor,
  zone: Actor,
  merchantUuid: string,
): Promise<boolean> {
  return requestToggleZoneUnlockable("merchant", crew, zone, merchantUuid);
}

/**
 * Toggle a Medic's `unlocked` state on a Zone directly (if owner) or via GM query.
 */
export async function requestToggleZoneMedic(
  crew: Actor,
  zone: Actor,
  medicUuid: string,
): Promise<boolean> {
  return requestToggleZoneUnlockable("medic", crew, zone, medicUuid);
}

/**
 * Request creation of a categorized Clock Actor via the active GM when the local
 * user lacks `ACTOR_CREATE` permission.
 */
export async function requestCreateClock(
  category: string,
  owner: Actor,
  name?: string,
  options?: {
    readonly max?: number;
    readonly description?: string;
    readonly completionEvent?: EventBlueprint | null;
    readonly deleteOnComplete?: boolean;
    readonly bypassPlayerRestriction?: boolean;
  },
): Promise<string | null> {
  const res = await dispatchGmQuery<string | null>(CREATE_CLOCK_QUERY, {
    ownerUuid: owner.uuid,
    category,
    ...(name ? { name } : {}),
    ...(options?.max !== undefined ? { max: options.max } : {}),
    ...(options?.description !== undefined ? { description: options.description } : {}),
    ...(options?.completionEvent !== undefined ? { completionEvent: options.completionEvent } : {}),
    ...(options?.deleteOnComplete !== undefined ? { deleteOnComplete: options.deleteOnComplete } : {}),
    ...(options?.bypassPlayerRestriction ? { bypassPlayerRestriction: true } : {}),
  });
  return typeof res === "string" && res.trim() ? res.trim() : null;
}

/**
 * Request the active GM to distribute XP or Stash across all Crewmember PCs linked to `crew`.
 */
export async function requestGrantCrewMembersResource(
  crew: Actor,
  field: "xp" | "stash",
  amount: number,
): Promise<number> {
  const res = await dispatchGmQuery<number>(GRANT_CREW_MEMBERS_RESOURCE_QUERY, {
    crewUuid: crew.uuid,
    field,
    amount,
  });
  return typeof res === "number" && Number.isFinite(res) ? res : 0;
}

/**
 * Request the active GM to apply an Event reward update to an embedded Upgrade on `zone`.
 */
export async function requestZoneUpgradeEventUpdate(
  crew: Actor,
  zone: Actor,
  payload: {
    readonly mode: "unlock" | "selectOption" | "unlockImprovement" | "unlockEnhancement";
    readonly itemId: string;
    readonly itemName?: string;
    readonly optionIndex?: number;
    readonly tierIndex?: number;
    readonly selectedOption?: number;
    readonly enhancementIndex?: number;
    readonly enhancementLabel?: string;
  },
): Promise<boolean> {
  const res = await dispatchGmQuery<boolean>(UPDATE_ZONE_UPGRADE_QUERY, {
    crewUuid: crew.uuid,
    zoneUuid: zone.uuid,
    ...payload,
  });
  return res === true;
}

/**
 * Request the active GM to embed a Crew Ability onto an unowned Crew on behalf of a member PC.
 */
export async function requestGrantCrewAbility(
  character: Actor,
  crew: Actor,
  reward: {
    readonly itemUuid: string;
    readonly itemName: string;
    readonly category: string;
    readonly rarity: string;
    readonly summary?: string;
  },
): Promise<boolean> {
  const res = await dispatchGmQuery<boolean>(GRANT_CREW_ABILITY_QUERY, {
    characterUuid: character.uuid,
    crewUuid: crew.uuid,
    itemUuid: reward.itemUuid,
    itemName: reward.itemName,
    category: reward.category,
    rarity: reward.rarity,
    ...(reward.summary ? { summary: reward.summary } : {}),
  });
  return res === true;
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

async function sendConfiguredDialogToOwner(
  actor: DisjunctusActor,
  kind: "roll" | "useForce",
  queryName: string,
  config: RollDialogConfig | UseForceDialogConfig,
  summaryText: string,
): Promise<boolean> {
  const users = game.users?.contents ?? [];
  const { activeOwnerIds } = findOwningPlayerIds(actor, users);
  const deliveredNames: string[] = [];

  for (const userId of activeOwnerIds) {
    const user = users.find((u) => u.id === userId);
    if (!user?.query) continue;
    try {
      const ok = await user.query(queryName, { actorUuid: actor.uuid, config });
      if (ok) deliveredNames.push(user.name?.trim() || user.id);
    } catch (err) {
      console.warn(`Disjunctus | Failed sending ${kind} dialog to ${userId}:`, err);
    }
  }

  if (deliveredNames.length > 0) {
    ui.notifications.info(`Sent roll dialog to ${deliveredNames.join(", ")}.`);
    return true;
  }

  const whisperIds = collectActorWhisperRecipients(actor, users, game.user?.id);
  const title = kind === "useForce" ? "GM Sent Use the Force Prompt" : "GM Sent Roll Prompt";
  await ChatMessage.create({
    whisper: whisperIds,
    speaker: ChatMessage.getSpeaker({ actor }),
    flags: {
      [SYSTEM_ID]: {
        sentRoll: {
          kind,
          actorUuid: actor.uuid,
          config,
        },
      },
    },
    content: `
      <div class="disjunctus-chat-card">
        <h3>${escapeHtml(title)}</h3>
        <p>${escapeHtml(summaryText)}</p>
        <div class="disjunctus-chat-actions">
          <button type="button" class="disjunctus-chat-btn" data-action="open-sent-roll">
            Open Roll Dialog
          </button>
        </div>
      </div>
    `,
  });
  ui.notifications.warn(
    `No online player owns ${actor.name} — whispered roll prompt to chat instead.`,
  );
  return true;
}

/**
 * Forward a preconfigured `DisjunctusRollDialog` to the online player owning `actor`
 * (or whisper an interactive chat launcher if no owning player is online).
 *
 * @param actor - Target Character Actor.
 * @param config - Normalized roll dialog settings to open for the player.
 * @returns `true` once sent or whispered.
 */
export async function sendRollDialogToOwner(
  actor: DisjunctusActor,
  config: RollDialogConfig,
): Promise<boolean> {
  const normalized = normalizeRollDialogConfig(config);
  const summary =
    normalized.tab === "fortune"
      ? `Fortune Roll (${normalized.extraDice >= 0 ? `+${normalized.extraDice}` : normalized.extraDice}d)`
      : `${normalized.tab === "push" ? "Push" : "Threat"} Roll — ${normalized.selectedStat}${normalized.threatText ? ` (${normalized.threatText})` : ""}`;
  return sendConfiguredDialogToOwner(actor, "roll", SEND_ROLL_DIALOG_QUERY, normalized, summary);
}

/**
 * Forward a preconfigured `UseTheForceDialog` to the online player owning `actor`
 * (or whisper an interactive chat launcher if no owning player is online).
 *
 * @param actor - Target Character Actor.
 * @param config - Normalized Use the Force dialog settings.
 * @returns `true` once sent or whispered.
 */
export async function sendUseForceDialogToOwner(
  actor: DisjunctusActor,
  config: UseForceDialogConfig,
): Promise<boolean> {
  const normalized = normalizeUseForceDialogConfig(config);
  const summary =
    normalized.tab === "edge"
      ? "Use the Force — Spend 1 Edge"
      : `Use the Force — Push Roll (${normalized.selectedStat})`;
  return sendConfiguredDialogToOwner(
    actor,
    "useForce",
    SEND_USE_FORCE_DIALOG_QUERY,
    normalized,
    summary,
  );
}
