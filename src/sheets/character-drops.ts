import {
  ATTRIBUTE_ACTIONS,
  ATTRIBUTE_KEYS,
  isForceUnlockingItem,
  type AttributeKey,
} from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import { pickRandomContactsByTags } from "../logic/downtime.js";
import {
  getAbilitySystem,
  getCharacterSystem,
  getClassSystem,
  getGearSystem,
  getHeritageSystem,
  getNpcSystem,
  type StartingItemEntry,
} from "../types/system.js";
import { openChooseClassSetupDialog, openChooseHeritagePowerDialog } from "./playbook-dialogs.js";
import { resolveWorldItem } from "./sheet-helpers.js";

function findAttributeForAction(actionLower: string): AttributeKey | null {
  for (const attrKey of ATTRIBUTE_KEYS) {
    if ((ATTRIBUTE_ACTIONS[attrKey] as readonly string[]).includes(actionLower)) {
      return attrKey;
    }
  }
  return null;
}

/**
 * Recursively collect an Item and any missing `gear.system.dependsOn` prerequisites
 * onto `pendingPayloads` without duplicating items already owned by `actor`.
 *
 * @param actor - Receiving Character Actor.
 * @param doc - Candidate Item document to embed.
 * @param fineOverride - Whether to apply the `Fine ` name prefix and `system.fine = true`.
 * @param pendingPayloads - Accumulator array of serialized Item payloads to embed.
 * @param visitedKeys - Recursion cycle guard keyed by `type:lowercaseName`.
 */
async function collectItemWithDependencies(
  actor: DisjunctusActor,
  doc: Item,
  fineOverride: boolean,
  pendingPayloads: Record<string, unknown>[],
  visitedKeys: Set<string>,
): Promise<void> {
  const baseName = doc.name;
  const wantsFinePrefix = fineOverride && !baseName.toLowerCase().startsWith("fine ");
  const targetName = wantsFinePrefix ? `Fine ${baseName}` : baseName;
  const key = `${doc.type}:${targetName.toLowerCase()}`;
  if (visitedKeys.has(key)) return;
  visitedKeys.add(key);

  if (doc.type === "gear") {
    const depRef = getGearSystem(doc).dependsOn.trim();
    if (depRef) {
      const depDoc = await resolveWorldItem(depRef, ["gear", "skill"]);
      if (depDoc) {
        await collectItemWithDependencies(actor, depDoc, false, pendingPayloads, visitedKeys);
      }
    }
  }

  const alreadyOwned = actor.items.contents.some(
    (i) => i.type === doc.type && i.name.toLowerCase() === targetName.toLowerCase(),
  );
  if (alreadyOwned) return;

  const obj = doc.toObject();
  if (fineOverride) {
    obj.name = targetName;
    if (typeof obj.system === "object" && obj.system !== null) {
      (obj.system as Record<string, unknown>).fine = true;
    }
  }
  pendingPayloads.push(obj);
}

async function collectLinkedItems(
  actor: DisjunctusActor,
  rawList: ReadonlyArray<string | StartingItemEntry>,
  allowedTypes: readonly string[],
  pendingPayloads: Record<string, unknown>[],
  visitedKeys: Set<string>,
): Promise<void> {
  for (const entry of rawList) {
    const rawRef = typeof entry === "string" ? entry : entry.item;
    const fineOverride = typeof entry !== "string" && entry.fine;
    if (!rawRef.trim()) continue;
    const doc = await resolveWorldItem(rawRef, allowedTypes);
    if (doc) {
      await collectItemWithDependencies(actor, doc, fineOverride, pendingPayloads, visitedKeys);
    }
  }
}

async function handleHeritageDrop(
  actor: DisjunctusActor,
  heritageItem: Item,
  pendingEmbeds: Record<string, unknown>[],
  visited: Set<string>,
): Promise<boolean> {
  const selection = await openChooseHeritagePowerDialog(heritageItem);
  if (selection.cancelled) return false;

  if (!getCharacterSystem(actor).forceSensitive) {
    await actor.update({ "system.forceSensitive": true });
  }

  const heritageSys = getHeritageSystem(heritageItem);
  await actor.applyHeritageAlignment(heritageSys.alignment);
  if (selection.powerRef) {
    await collectLinkedItems(actor, [selection.powerRef], ["ability"], pendingEmbeds, visited);
  }
  await collectLinkedItems(
    actor,
    heritageSys.startingItems,
    ["gear", "skill"],
    pendingEmbeds,
    visited,
  );
  pendingEmbeds.push(heritageItem.toObject());
  await actor.createEmbeddedDocuments("Item", pendingEmbeds);
  return true;
}

async function handleClassDrop(
  actor: DisjunctusActor,
  classItem: Item,
  pendingEmbeds: Record<string, unknown>[],
  visited: Set<string>,
): Promise<boolean> {
  const classSys = getClassSystem(classItem);
  const kits = classSys.kits;
  const selection = await openChooseClassSetupDialog(classItem);
  if (selection.cancelled) return false;
  const chosenKit = selection.kitIndex !== null ? kits[selection.kitIndex] : undefined;

  const updates: Record<string, unknown> = {};
  const charSys = getCharacterSystem(actor);

  for (const attrKey of ATTRIBUTE_KEYS) {
    for (const entry of classSys[attrKey]) {
      const aKey = entry.action.trim().toLowerCase();
      if (!aKey) continue;
      updates[`system.attributes.${attrKey}.actions.${aKey}.visible`] = true;
    }
  }

  if (chosenKit) {
    for (const entry of chosenKit.actions) {
      const aKey = entry.action.trim().toLowerCase();
      if (!aKey) continue;
      const attrKey = findAttributeForAction(aKey);
      if (!attrKey) continue;
      const currentPips = charSys.attributes[attrKey].actions[aKey]?.pips ?? 0;
      const nextPips = Math.max(currentPips, entry.pips);
      updates[`system.attributes.${attrKey}.actions.${aKey}.visible`] = true;
      updates[`system.attributes.${attrKey}.actions.${aKey}.pips`] = nextPips;
    }
  }

  if (selection.abilityRef) {
    await collectLinkedItems(actor, [selection.abilityRef], ["ability"], pendingEmbeds, visited);
  }
  await collectLinkedItems(
    actor,
    classSys.startingItems,
    ["gear", "skill"],
    pendingEmbeds,
    visited,
  );
  if (chosenKit) {
    await collectLinkedItems(actor, chosenKit.startingItems, ["gear", "skill"], pendingEmbeds, visited);
  }
  pendingEmbeds.push(classItem.toObject());

  const unlocksForce = pendingEmbeds.some((obj) =>
    isForceUnlockingItem(obj as { type?: string; system?: Record<string, unknown> }),
  );
  if (unlocksForce && !charSys.forceSensitive) {
    updates["system.forceSensitive"] = true;
  }
  if (Object.keys(updates).length > 0) {
    await actor.update(updates);
  }
  await actor.createEmbeddedDocuments("Item", pendingEmbeds);

  const classContactTags = classSys.contactTags;
  if (classContactTags.length > 0) {
    const alreadyLinked = new Set(charSys.contacts.map((c) => c.actorUuid));
    const worldNpcs = game.actors
      .filter((a) => a.type === "npc")
      .map((npc) => ({
        uuid: npc.uuid,
        contactTags: [...getNpcSystem(npc).contactTags],
      }));
    const pickedUuids = pickRandomContactsByTags(classContactTags, worldNpcs, alreadyLinked);
    for (const npcUuid of pickedUuids) {
      await actor.linkContact(npcUuid);
    }
  }
  return true;
}

/**
 * Handle an `Actor` dropped onto a Player Character sheet (`clock` or `npc` contact).
 *
 * @param actor - Receiving Character Actor.
 * @param dropped - Dropped Actor document resolved by `ActorSheetV2`.
 * @returns The linked Actor document, or `null` if the Actor type is unsupported.
 */
export async function handleCharacterActorDrop(
  actor: DisjunctusActor,
  dropped: Actor,
): Promise<Actor | null> {
  if (dropped.type === "clock") {
    await actor.linkClock(dropped.uuid);
    return dropped;
  }
  if (dropped.type === "npc") {
    await actor.linkContact(dropped.uuid);
    return dropped;
  }
  if (dropped.type === "crew") {
    await actor.update({ "system.crewUuid": dropped.uuid });
    return dropped;
  }
  return null;
}

/**
 * Handle a non-embedded `Item` dropped onto a Player Character sheet (`heritage`, `class`,
 * or `gear` / `skill` / `ability`), resolving dependencies, Kit setup, random contacts,
 * and automatic Force-Sensitivity unlocking.
 *
 * @param actor - Receiving Character Actor.
 * @param droppedItem - Dropped Item document resolved by `ActorSheetV2`.
 * @returns The dropped Item if applied, or `null` if cancelled/no-op.
 */
export async function handleCharacterItemDrop(
  actor: DisjunctusActor,
  droppedItem: Item,
): Promise<Item | null> {
  if (droppedItem.type === "upgrade") {
    ui.notifications.warn("Upgrades belong on a Crew or Zone sheet, not on a Character sheet.");
    return null;
  }
  if (droppedItem.type === "ability" && getAbilitySystem(droppedItem).crewAbility) {
    ui.notifications.warn("Crew Abilities belong on a Crew sheet, not on a Character sheet.");
    return null;
  }

  const pendingEmbeds: Record<string, unknown>[] = [];
  const visited = new Set<string>();

  if (droppedItem.type === "heritage") {
    const applied = await handleHeritageDrop(actor, droppedItem, pendingEmbeds, visited);
    return applied ? droppedItem : null;
  }

  if (droppedItem.type === "class") {
    const applied = await handleClassDrop(actor, droppedItem, pendingEmbeds, visited);
    return applied ? droppedItem : null;
  }

  await collectItemWithDependencies(actor, droppedItem, false, pendingEmbeds, visited);
  const unlocksForce =
    isForceUnlockingItem(droppedItem) ||
    pendingEmbeds.some((obj) =>
      isForceUnlockingItem(obj as { type?: string; system?: Record<string, unknown> }),
    );
  if (unlocksForce && !getCharacterSystem(actor).forceSensitive) {
    await actor.update({ "system.forceSensitive": true });
  }
  if (pendingEmbeds.length > 0) {
    await actor.createEmbeddedDocuments("Item", pendingEmbeds);
    return droppedItem;
  }
  return null;
}
