import { SYSTEM_ID, matchesActorRef, type Standing } from "../data/constants.js";
import {
  removeFactionRelation,
  removeZoneMedic,
  removeZoneMerchant,
  removeZoneNpc,
  removeZoneTutor,
} from "./relations.js";

/**
 * Actor types whose canvas tokens should always link back to their canonical world Actor
 * (`prototypeToken.actorLink = true` / `TokenDocument.actorLink = true`).
 */
export const LINKED_ACTOR_TYPES = ["character", "npc", "clock", "faction", "crew", "zone"] as const;

/**
 * Normalized contact reference stored on a Character Actor's `system.contacts` array.
 */
export interface ContactLinkEntry {
  readonly actorUuid: string;
  readonly standing: Standing;
}

/**
 * Determine whether canvas tokens for an Actor of `actorType` must always link
 * to the canonical world Actor rather than spawning unlinked synthetic deltas.
 *
 * @param actorType - Actor document `type` string.
 * @returns `true` if `actorType` is one of `LINKED_ACTOR_TYPES`.
 */
export function shouldEnforceActorLink(actorType: string): boolean {
  return (LINKED_ACTOR_TYPES as readonly string[]).includes(actorType);
}

function normalizeStanding(raw: unknown): Standing {
  const num = Number(raw);
  if (num === 1) return 1;
  if (num === -1) return -1;
  return 0;
}

function normalizeContactList(rawList: unknown): ContactLinkEntry[] {
  if (!Array.isArray(rawList)) return [];
  const entries: ContactLinkEntry[] = [];
  for (const item of rawList) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as { actorUuid?: unknown; standing?: unknown };
    if (typeof rec.actorUuid !== "string") continue;
    const actorUuid = rec.actorUuid.trim();
    if (!actorUuid) continue;
    entries.push({
      actorUuid,
      standing: normalizeStanding(rec.standing),
    });
  }
  return entries;
}

function toActorRef(uuid: string): { readonly uuid: string; readonly id: string } {
  const id = uuid.split(".").pop() ?? uuid;
  return { uuid, id };
}

/**
 * Merge contact links accumulated on an unlinked synthetic Token Actor back into
 * the canonical base world Character Actor's `system.contacts` list before
 * switching `actorLink` to `true`.
 *
 * - Preserves base contact ordering and existing non-neutral standings.
 * - Appends contacts present only on the synthetic token.
 * - Upgrades a base contact's neutral (`0`) standing when the token holds `-1` or `1`.
 *
 * @param baseContacts - `system.contacts` from the base world `character` Actor.
 * @param tokenContacts - `system.contacts` from the unlinked synthetic Token Actor.
 * @returns Merged immutable contact array plus `changed` flag indicating whether base needs an update.
 */
export function mergeContactLinks(
  baseContacts: unknown,
  tokenContacts: unknown,
): { readonly merged: ContactLinkEntry[]; readonly changed: boolean } {
  const merged = normalizeContactList(baseContacts).map((entry) => ({ ...entry }));
  const incoming = normalizeContactList(tokenContacts);
  let changed = false;

  for (const tokEntry of incoming) {
    const ref = toActorRef(tokEntry.actorUuid);
    const existingIdx = merged.findIndex((b) => matchesActorRef(b.actorUuid, ref));
    if (existingIdx === -1) {
      merged.push({ ...tokEntry });
      changed = true;
      continue;
    }

    const existing = merged[existingIdx];
    if (existing && existing.standing === 0 && tokEntry.standing !== 0) {
      merged[existingIdx] = { actorUuid: existing.actorUuid, standing: tokEntry.standing };
      changed = true;
    }
  }

  return {
    merged,
    changed,
  };
}

/**
 * Resolution mode for a cross-Actor control rendered on a sheet.
 * - `"direct"`: Current user owns the target Actor and can update it directly.
 * - `"gm-query"`: Current user lacks ownership, but an active GM is online for `CONFIG.queries`.
 * - `"gm-offline"`: Current user lacks ownership and no active GM (or query permission) is available.
 */
export type CrossActorEditState = "direct" | "gm-query" | "gm-offline";

export const GM_REQUIRED_MESSAGE = "An active GM must be logged in to edit this.";

/**
 * Determine whether a control mutating `targetActor` should execute directly,
 * delegate to the active GM via `CONFIG.queries`, or present as GM-offline.
 *
 * @param isTargetOwner - Whether the current user has Owner permission on the target Actor.
 * @param hasActiveGm - Whether `game.users?.activeGM` is currently connected.
 * @param canQueryUsers - Whether the current user holds Foundry's `QUERY_USER` permission.
 * @returns Edit mode (`"direct" | "gm-query" | "gm-offline"`).
 */
export function getCrossActorEditState(
  isTargetOwner: boolean,
  hasActiveGm: boolean,
  canQueryUsers = true,
): CrossActorEditState {
  if (isTargetOwner) return "direct";
  return hasActiveGm && canQueryUsers ? "gm-query" : "gm-offline";
}

/**
 * Minimal identifying reference for a deleted or live world Actor.
 */
export interface ActorRefSummary {
  readonly id: string;
  readonly uuid: string;
  readonly type: string;
}

/**
 * Pure snapshot of a world Actor inspected for dangling cross-actor links.
 */
export interface OrphanCleanupActorSnapshot {
  readonly id: string;
  readonly uuid: string;
  readonly type: string;
  readonly system: Readonly<Record<string, unknown>>;
  readonly selectedTutorUuid?: string;
}

/**
 * Consolidated Foundry `actor.update(update)` payload produced by orphan cleanup planners.
 */
export interface ActorCleanupPatch {
  readonly actorId: string;
  readonly update: Record<string, unknown>;
}

const CLOCK_OWNER_TYPES: ReadonlySet<string> = new Set([
  "character",
  "npc",
  "faction",
  "zone",
  "crew",
]);

function readStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === "string");
}

function doesSupplyCarryKeyMatchClock(
  key: string,
  clockRef: { readonly uuid: string; readonly id: string },
): boolean {
  const sep = key.indexOf("::");
  if (sep <= 0) return false;
  return matchesActorRef(key.slice(0, sep), clockRef);
}

function filterStringArray(
  list: readonly string[],
  predicate: (entry: string) => boolean,
): { readonly next: string[]; readonly changed: boolean } {
  const next = list.filter(predicate);
  return {
    next,
    changed: next.length !== list.length,
  };
}

function collectDeletedActorPatch(
  deleted: ActorRefSummary,
  actor: OrphanCleanupActorSnapshot,
): Record<string, unknown> | null {
  const sys = actor.system;
  const patch: Record<string, unknown> = {};

  if (deleted.type === "npc") {
    if (actor.type === "character" || actor.type === "crew") {
      const contacts = normalizeContactList(sys.contacts);
      const nextContacts = contacts.filter((c) => !matchesActorRef(c.actorUuid, deleted));
      if (nextContacts.length !== contacts.length) {
        patch["system.contacts"] = nextContacts;
      }
    }
    if (actor.type === "character") {
      const vp = readStringList(sys.vicePurveyors);
      const nextVp = filterStringArray(vp, (u) => !matchesActorRef(u, deleted));
      if (nextVp.changed) {
        patch["system.vicePurveyors"] = nextVp.next;
      }
      if (actor.selectedTutorUuid && matchesActorRef(actor.selectedTutorUuid, deleted)) {
        patch[`flags.${SYSTEM_ID}.selectedTutorUuid`] = "";
      }
    } else if (actor.type === "zone") {
      const rawNpcs = Array.isArray(sys.npcs) ? sys.npcs : [];
      const nextNpcs = removeZoneNpc(rawNpcs, deleted);
      if (nextNpcs.length !== rawNpcs.length) {
        patch["system.npcs"] = nextNpcs;
      }
      const rawTutors = Array.isArray(sys.tutors) ? sys.tutors : [];
      const nextTutors = removeZoneTutor(rawTutors, deleted);
      if (nextTutors.length !== rawTutors.length) {
        patch["system.tutors"] = nextTutors;
      }
      const rawMerchants = Array.isArray(sys.merchants) ? sys.merchants : [];
      const nextMerchants = removeZoneMerchant(rawMerchants, deleted);
      if (nextMerchants.length !== rawMerchants.length) {
        patch["system.merchants"] = nextMerchants;
      }
      const rawMedics = Array.isArray(sys.medics) ? sys.medics : [];
      const nextMedics = removeZoneMedic(rawMedics, deleted);
      if (nextMedics.length !== rawMedics.length) {
        patch["system.medics"] = nextMedics;
      }
      if (typeof sys.pointOfContactUuid === "string" && matchesActorRef(sys.pointOfContactUuid, deleted)) {
        patch["system.pointOfContactUuid"] = "";
      }
    } else if (actor.type === "clock") {
      const supplyNpcs = readStringList(sys.supplyNpcs);
      const nextSupplyNpcs = filterStringArray(supplyNpcs, (u) => !matchesActorRef(u, deleted));
      if (nextSupplyNpcs.changed) {
        patch["system.supplyNpcs"] = nextSupplyNpcs.next;
      }
    }
  } else if (deleted.type === "clock") {
    if (CLOCK_OWNER_TYPES.has(actor.type)) {
      const clocks = readStringList(sys.clocks);
      const nextClocks = filterStringArray(clocks, (u) => !matchesActorRef(u, deleted));
      if (nextClocks.changed) {
        patch["system.clocks"] = nextClocks.next;
      }
    }
    if (actor.type === "character" && typeof sys.load === "object" && sys.load !== null) {
      const carriedKeys = readStringList((sys.load as { carriedSupplyKeys?: unknown }).carriedSupplyKeys);
      const nextKeys = filterStringArray(carriedKeys, (k) => !doesSupplyCarryKeyMatchClock(k, deleted));
      if (nextKeys.changed) {
        patch["system.load.carriedSupplyKeys"] = nextKeys.next;
      }
    }
  } else if (deleted.type === "faction") {
    if (actor.type === "faction") {
      if (typeof sys.parentUuid === "string" && matchesActorRef(sys.parentUuid, deleted)) {
        patch["system.parentUuid"] = "";
      }
      const relRes = removeFactionRelation(sys.relations, deleted);
      if (relRes.changed) {
        patch["system.relations"] = relRes.relations;
      }
    } else if (actor.type === "npc") {
      if (typeof sys.factionUuid === "string" && matchesActorRef(sys.factionUuid, deleted)) {
        patch["system.factionUuid"] = "";
        patch["system.factionName"] = "";
        patch["system.factionRole"] = "";
      }
    } else if (actor.type === "zone") {
      const factions = readStringList(sys.factions);
      const nextFactions = filterStringArray(factions, (u) => !matchesActorRef(u, deleted));
      if (nextFactions.changed) {
        patch["system.factions"] = nextFactions.next;
      }
    } else if (actor.type === "crew") {
      const relRes = removeFactionRelation(sys.relations, deleted);
      if (relRes.changed) {
        patch["system.relations"] = relRes.relations;
      }
    }
  } else if (deleted.type === "zone") {
    if (actor.type === "crew") {
      const zones = readStringList(sys.zones);
      const nextZones = filterStringArray(zones, (u) => !matchesActorRef(u, deleted));
      if (nextZones.changed) {
        patch["system.zones"] = nextZones.next;
      }
      if (typeof sys.activeZoneUuid === "string" && matchesActorRef(sys.activeZoneUuid, deleted)) {
        patch["system.activeZoneUuid"] = "";
      }
    }
  } else if (deleted.type === "crew") {
    if (actor.type === "character") {
      if (typeof sys.crewUuid === "string" && matchesActorRef(sys.crewUuid, deleted)) {
        patch["system.crewUuid"] = "";
        const carriedArmoryIds =
          typeof sys.load === "object" && sys.load !== null
            ? readStringList((sys.load as { carriedArmoryIds?: unknown }).carriedArmoryIds)
            : [];
        if (carriedArmoryIds.length > 0) {
          patch["system.load.carriedArmoryIds"] = [];
        }
      }
    } else if (actor.type === "faction" || actor.type === "crew") {
      const relRes = removeFactionRelation(sys.relations, deleted);
      if (relRes.changed) {
        patch["system.relations"] = relRes.relations;
      }
    }
  }

  return Object.keys(patch).length > 0 ? patch : null;
}

/**
 * Plan consolidated single-update patches to remove every cross-actor reference
 * pointing at a deleted Actor (`npc`, `clock`, `faction`, `zone`, or `crew`).
 *
 * @param deletedRef - Deleted Actor `id`, `uuid`, and `type`.
 * @param remainingActors - World Actor snapshots to inspect for dangling links.
 * @returns One `ActorCleanupPatch` per affected Actor (empty when none reference `deletedRef`).
 */
export function planDeletedActorCleanup(
  deletedRef: ActorRefSummary,
  remainingActors: readonly OrphanCleanupActorSnapshot[],
): ActorCleanupPatch[] {
  const patches: ActorCleanupPatch[] = [];
  for (const actor of remainingActors) {
    if (actor.id === deletedRef.id || actor.uuid === deletedRef.uuid) continue;
    const update = collectDeletedActorPatch(deletedRef, actor);
    if (update) {
      patches.push({ actorId: actor.id, update });
    }
  }
  return patches;
}

function hasLiveActorRef(
  candidateRef: string,
  livePool: readonly OrphanCleanupActorSnapshot[],
): boolean {
  const trimmed = candidateRef.trim();
  if (!trimmed) return false;
  return livePool.some((live) => matchesActorRef(trimmed, live));
}

function collectWorldOrphanPatch(
  actor: OrphanCleanupActorSnapshot,
  liveByType: Readonly<Record<string, readonly OrphanCleanupActorSnapshot[]>>,
): Record<string, unknown> | null {
  const sys = actor.system;
  const patch: Record<string, unknown> = {};
  const liveNpcs = liveByType.npc ?? [];
  const liveClocks = liveByType.clock ?? [];
  const liveFactions = liveByType.faction ?? [];
  const liveZones = liveByType.zone ?? [];
  const liveCrews = liveByType.crew ?? [];
  const liveRelationTargets = [...liveFactions, ...liveCrews];

  if (CLOCK_OWNER_TYPES.has(actor.type)) {
    const clocks = readStringList(sys.clocks);
    const nextClocks = filterStringArray(clocks, (u) => hasLiveActorRef(u, liveClocks));
    if (nextClocks.changed) {
      patch["system.clocks"] = nextClocks.next;
    }
  }

  if (actor.type === "character" || actor.type === "crew") {
    const contacts = normalizeContactList(sys.contacts);
    const nextContacts = contacts.filter((c) => hasLiveActorRef(c.actorUuid, liveNpcs));
    if (nextContacts.length !== contacts.length) {
      patch["system.contacts"] = nextContacts;
    }
  }

  if (actor.type === "faction" || actor.type === "crew") {
    const rawRelations = Array.isArray(sys.relations) ? sys.relations : [];
    const nextRelations = rawRelations.filter((entry) => {
      if (typeof entry !== "object" || entry === null) return false;
      const uuid = (entry as { actorUuid?: unknown }).actorUuid;
      return typeof uuid === "string" && hasLiveActorRef(uuid, liveRelationTargets);
    });
    if (nextRelations.length !== rawRelations.length) {
      patch["system.relations"] = nextRelations;
    }
  }

  if (actor.type === "character") {
    const vp = readStringList(sys.vicePurveyors);
    const nextVp = filterStringArray(vp, (u) => hasLiveActorRef(u, liveNpcs));
    if (nextVp.changed) {
      patch["system.vicePurveyors"] = nextVp.next;
    }
    if (actor.selectedTutorUuid && !hasLiveActorRef(actor.selectedTutorUuid, liveNpcs)) {
      patch[`flags.${SYSTEM_ID}.selectedTutorUuid`] = "";
    }
    const crewUuid = typeof sys.crewUuid === "string" ? sys.crewUuid.trim() : "";
    const crewDead = crewUuid.length > 0 && !hasLiveActorRef(crewUuid, liveCrews);
    if (crewDead) {
      patch["system.crewUuid"] = "";
    }
    if (typeof sys.load === "object" && sys.load !== null) {
      const load = sys.load as { carriedSupplyKeys?: unknown; carriedArmoryIds?: unknown };
      const carriedKeys = readStringList(load.carriedSupplyKeys);
      const nextKeys = filterStringArray(carriedKeys, (k) => {
        const sep = k.indexOf("::");
        if (sep <= 0) return false;
        return hasLiveActorRef(k.slice(0, sep), liveClocks);
      });
      if (nextKeys.changed) {
        patch["system.load.carriedSupplyKeys"] = nextKeys.next;
      }
      if (crewDead && readStringList(load.carriedArmoryIds).length > 0) {
        patch["system.load.carriedArmoryIds"] = [];
      }
    }
  } else if (actor.type === "npc") {
    const factionUuid = typeof sys.factionUuid === "string" ? sys.factionUuid.trim() : "";
    if (factionUuid && !hasLiveActorRef(factionUuid, liveFactions)) {
      patch["system.factionUuid"] = "";
      patch["system.factionName"] = "";
      patch["system.factionRole"] = "";
    }
  } else if (actor.type === "faction") {
    const parentUuid = typeof sys.parentUuid === "string" ? sys.parentUuid.trim() : "";
    if (parentUuid && !hasLiveActorRef(parentUuid, liveFactions)) {
      patch["system.parentUuid"] = "";
    }
  } else if (actor.type === "zone") {
    const factions = readStringList(sys.factions);
    const nextFactions = filterStringArray(factions, (u) => hasLiveActorRef(u, liveFactions));
    if (nextFactions.changed) {
      patch["system.factions"] = nextFactions.next;
    }
    const poc = typeof sys.pointOfContactUuid === "string" ? sys.pointOfContactUuid.trim() : "";
    if (poc && !hasLiveActorRef(poc, liveNpcs)) {
      patch["system.pointOfContactUuid"] = "";
    }
    const filterZoneList = (key: "npcs" | "tutors" | "merchants" | "medics"): void => {
      const raw = Array.isArray(sys[key]) ? (sys[key] as unknown[]) : [];
      const next = raw.filter((entry) => {
        if (typeof entry !== "object" || entry === null) return false;
        const uuid = (entry as { actorUuid?: unknown }).actorUuid;
        return typeof uuid === "string" && hasLiveActorRef(uuid, liveNpcs);
      });
      if (next.length !== raw.length) {
        patch[`system.${key}`] = next;
      }
    };
    filterZoneList("npcs");
    filterZoneList("tutors");
    filterZoneList("merchants");
    filterZoneList("medics");
  } else if (actor.type === "crew") {
    const zones = readStringList(sys.zones);
    const nextZones = filterStringArray(zones, (u) => hasLiveActorRef(u, liveZones));
    if (nextZones.changed) {
      patch["system.zones"] = nextZones.next;
    }
    const activeZoneUuid =
      typeof sys.activeZoneUuid === "string" ? sys.activeZoneUuid.trim() : "";
    if (activeZoneUuid && !hasLiveActorRef(activeZoneUuid, liveZones)) {
      patch["system.activeZoneUuid"] = "";
    }
  } else if (actor.type === "clock") {
    const supplyNpcs = readStringList(sys.supplyNpcs);
    const nextSupplyNpcs = filterStringArray(supplyNpcs, (u) => hasLiveActorRef(u, liveNpcs));
    if (nextSupplyNpcs.changed) {
      patch["system.supplyNpcs"] = nextSupplyNpcs.next;
    }
  }

  return Object.keys(patch).length > 0 ? patch : null;
}

/**
 * Scan all world Actors and plan consolidated cleanup patches for any pre-existing
 * dangling cross-actor UUID references whose target Actor no longer exists.
 *
 * @param worldActors - Snapshots of all existing Actors in the world.
 * @returns One `ActorCleanupPatch` per Actor containing stale references.
 */
export function planWorldOrphanLinkPrune(
  worldActors: readonly OrphanCleanupActorSnapshot[],
): ActorCleanupPatch[] {
  const liveByType: Record<string, OrphanCleanupActorSnapshot[]> = {};
  for (const actor of worldActors) {
    (liveByType[actor.type] ??= []).push(actor);
  }

  const patches: ActorCleanupPatch[] = [];
  for (const actor of worldActors) {
    const update = collectWorldOrphanPatch(actor, liveByType);
    if (update) {
      patches.push({ actorId: actor.id, update });
    }
  }
  return patches;
}
