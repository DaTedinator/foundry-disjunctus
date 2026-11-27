import { matchesActorRef } from "../data/constants.js";
import {
  removeFactionRelation,
  upsertFactionRelation,
  wouldCreateParentCycle,
} from "../logic/relations.js";

/**
 * Set or update a symmetric relation status (`-3..+3`) between two Actors
 * (`faction` or `crew`), persisting the matching status on both Actors when owned.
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

  const sourceRes = upsertFactionRelation(source.system.relations, target, status);
  if (sourceRes.changed) {
    await source.update({ "system.relations": sourceRes.relations });
  }

  if (target.isOwner) {
    const targetRes = upsertFactionRelation(target.system.relations, source, status);
    if (targetRes.changed) {
      await target.update({ "system.relations": targetRes.relations });
    }
  }
}

/**
 * Remove a symmetric relation between `source` and `targetUuid`, removing the
 * reciprocal link from `target` as well when resolvable and owned.
 *
 * @param source - `faction` or `crew` Actor removing the link.
 * @param targetUuid - UUID of the partner `faction` or `crew` Actor.
 */
export async function removeSymmetricFactionRelation(
  source: Actor,
  targetUuid: string,
): Promise<void> {
  const targetRef = { uuid: targetUuid, id: targetUuid.split(".").pop() ?? targetUuid };
  const sourceRes = removeFactionRelation(source.system.relations, targetRef);
  if (sourceRes.changed) {
    await source.update({ "system.relations": sourceRes.relations });
  }

  const target = await fromUuid(targetUuid);
  if (
    target &&
    "items" in target &&
    (target.type === "faction" || target.type === "crew") &&
    target.isOwner
  ) {
    const targetRes = removeFactionRelation(target.system.relations, source);
    if (targetRes.changed) {
      await target.update({ "system.relations": targetRes.relations });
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
    const pUuid =
      typeof faction.system.parentUuid === "string" ? faction.system.parentUuid.trim() : "";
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
  const existing = Array.isArray(crew.system.zones)
    ? crew.system.zones.filter((u): u is string => typeof u === "string")
    : [];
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
  const existing = Array.isArray(crew.system.zones)
    ? crew.system.zones.filter((u): u is string => typeof u === "string")
    : [];
  const next = existing.filter((u) => !matchesActorRef(u, targetRef));
  if (next.length !== existing.length) {
    await crew.update({ "system.zones": next });
  }
}
