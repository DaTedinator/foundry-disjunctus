import { matchesActorRef } from "../data/constants.js";
import {
  removeFactionRelation,
  upsertFactionRelation,
  wouldCreateParentCycle,
} from "../logic/relations.js";
import {
  getCrewSystem,
  getFactionSystem,
} from "../types/system.js";
import {
  SYNC_FACTION_RELATION_QUERY,
  dispatchGmQuery,
  warnGmRequired,
} from "./gm-queries.js";

/**
 * Set or update a symmetric relation status (`-3..+3`) between two Actors
 * (`faction` or `crew`), persisting the matching status on both Actors directly
 * when owned or atomically via GM query when the target is not owned.
 *
 * @param source - Initiating `faction` or `crew` Actor.
 * @param target - Target `faction` or `crew` Actor.
 * @param status - Relation status (`-3..+3`).
 */
export async function setSymmetricFactionRelation(
  source: Actor,
  target: Actor,
  status: number,
): Promise<void> {
  if (source.uuid === target.uuid) return;
  if (!["faction", "crew"].includes(source.type) || !["faction", "crew"].includes(target.type)) {
    return;
  }

  if (source.isOwner && target.isOwner) {
    const sourceRes = upsertFactionRelation(source.system.relations, target, status);
    if (sourceRes.changed) {
      await source.update({ "system.relations": sourceRes.relations });
    }
    const targetRes = upsertFactionRelation(target.system.relations, source, status);
    if (targetRes.changed) {
      await target.update({ "system.relations": targetRes.relations });
    }
    return;
  }

  if (source.isOwner) {
    await dispatchGmQuery(SYNC_FACTION_RELATION_QUERY, {
      sourceUuid: source.uuid,
      targetUuid: target.uuid,
      status,
    });
    return;
  }

  warnGmRequired();
}

/**
 * Remove a symmetric relation between `source` and `targetUuid`, updating directly
 * when both Actors are owned or delegating atomically to the active GM otherwise.
 *
 * @param source - `faction` or `crew` Actor removing the link.
 * @param targetUuid - UUID of the partner `faction` or `crew` Actor.
 */
export async function removeSymmetricFactionRelation(
  source: Actor,
  targetUuid: string,
): Promise<void> {
  const targetRef = { uuid: targetUuid, id: targetUuid.split(".").pop() ?? targetUuid };
  const target = await fromUuid(targetUuid);
  const validTarget =
    target && "items" in target && (target.type === "faction" || target.type === "crew")
      ? target
      : null;

  if (validTarget && !validTarget.isOwner) {
    if (source.isOwner) {
      await dispatchGmQuery(SYNC_FACTION_RELATION_QUERY, {
        sourceUuid: source.uuid,
        targetUuid: validTarget.uuid,
        status: null,
      });
    } else {
      warnGmRequired();
    }
    return;
  }

  if (source.isOwner) {
    const sourceRes = removeFactionRelation(source.system.relations, targetRef);
    if (sourceRes.changed) {
      await source.update({ "system.relations": sourceRes.relations });
    }
  }
  if (validTarget && validTarget.isOwner) {
    const targetRes = removeFactionRelation(validTarget.system.relations, source);
    if (targetRes.changed) {
      await validTarget.update({ "system.relations": targetRes.relations });
    }
  }
}

/**
 * Set or clear a Faction's Parent Faction link (`system.parentUuid`), rejecting
 * self-links and hierarchy cycles cleanly.
 *
 * @param child - Child `faction` Actor being updated.
 * @param parent - Parent `faction` Actor, or `null` to clear.
 * @returns `true` if updated, `false` if blocked due to a cycle or invalid type.
 */
export async function setFactionParent(child: Actor, parent: Actor | null): Promise<boolean> {
  if (child.type !== "faction") return false;
  if (!parent) {
    await child.update({ "system.parentUuid": "" });
    return true;
  }
  if (parent.type !== "faction") return false;

  const parentLookup = new Map<string, string>();
  for (const faction of game.actors.filter((a) => a.type === "faction")) {
    const pUuid = getFactionSystem(faction).parentUuid.trim();
    if (pUuid) parentLookup.set(faction.uuid, pUuid);
  }

  if (wouldCreateParentCycle(child.uuid, parent.uuid, parentLookup)) {
    ui.notifications.warn("Cannot set parent Faction: that would create a hierarchy cycle.");
    return false;
  }

  await child.update({ "system.parentUuid": parent.uuid });
  return true;
}

/**
 * Link an `npc` Actor to a `faction` Actor by updating its `factionUuid` and `factionName`.
 *
 * @param npc - Member `npc` Actor.
 * @param faction - Target `faction` Actor.
 */
export async function linkNpcToFaction(npc: Actor, faction: Actor): Promise<void> {
  if (npc.type !== "npc" || faction.type !== "faction") return;
  await npc.update({
    "system.factionUuid": faction.uuid,
    "system.factionName": faction.name,
  });
}

/**
 * Unlink an `npc` Actor from its Faction, clearing `factionUuid`, `factionName`, and `factionRole`.
 *
 * @param npc - Member `npc` Actor to unlink.
 */
export async function unlinkNpcFromFaction(npc: Actor): Promise<void> {
  if (npc.type !== "npc") return;
  await npc.update({
    "system.factionUuid": "",
    "system.factionName": "",
    "system.factionRole": "",
  });
}

/**
 * Associate a `zone` Actor UUID with a `crew` Actor's `system.zones` list (idempotent).
 *
 * @param crew - Receiving `crew` Actor.
 * @param zoneUuid - Target `zone` Actor UUID.
 */
export async function linkZoneToCrew(crew: Actor, zoneUuid: string): Promise<void> {
  if (crew.type !== "crew") return;
  const targetRef = { uuid: zoneUuid, id: zoneUuid.split(".").pop() ?? zoneUuid };
  const existing = getCrewSystem(crew).zones;
  if (existing.some((u) => matchesActorRef(u, targetRef))) return;
  await crew.update({ "system.zones": [...existing, zoneUuid] });
}

/**
 * Remove a `zone` Actor UUID from a `crew` Actor's `system.zones` list.
 *
 * @param crew - `crew` Actor to update.
 * @param zoneUuid - Target `zone` Actor UUID to unlink.
 */
export async function unlinkZoneFromCrew(crew: Actor, zoneUuid: string): Promise<void> {
  if (crew.type !== "crew") return;
  const targetRef = { uuid: zoneUuid, id: zoneUuid.split(".").pop() ?? zoneUuid };
  const crewSys = getCrewSystem(crew);
  const existing = crewSys.zones;
  const next = existing.filter((u) => !matchesActorRef(u, targetRef));
  const clearActive = matchesActorRef(crewSys.activeZoneUuid, targetRef);
  if (next.length !== existing.length || clearActive) {
    await crew.update({
      "system.zones": next,
      ...(clearActive ? { "system.activeZoneUuid": "" } : {}),
    });
  }
}
