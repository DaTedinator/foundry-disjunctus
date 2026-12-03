import {
  ATTRIBUTE_ACTIONS,
  ATTRIBUTE_KEYS,
  isForceUnlockingItem,
  type AttributeKey,
} from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import { queueBlueprintEventToActor } from "../documents/events.js";
import { resolveAutoContactFolder } from "../documents/folders.js";
import { requestGenerateContact } from "../documents/gm-queries.js";
import { generateAndCreateNpcActor } from "../documents/npc-generator.js";
import {
  buildClassSetupEventBlueprint,
  buildHeritageSetupEventBlueprint,
} from "../logic/event-builders.js";
import {
  getAbilitySystem,
  getCharacterSystem,
  getClassSystem,
  getGearSystem,
  getHeritageSystem,
  type StartingItemEntry,
} from "../types/system.js";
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
 * @param fineOverride - Whether to mark `system.fine = true` cleanly (bolded on sheets without prefixing the name).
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
  const targetName = doc.name;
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
  if (fineOverride && typeof obj.system === "object" && obj.system !== null) {
    (obj.system as Record<string, unknown>).fine = true;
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

/**
 * Apply a Heritage Item's alignment, chosen starting Force Power, starting items,
 * and embedded Heritage Item onto `actor`.
 *
 * @param actor - Receiving Character Actor.
 * @param heritageItem - Heritage Item document.
 * @param powerRef - Selected starting Force Power ref (`string`), or `null` for none.
 */
export async function completeHeritageDropSetup(
  actor: DisjunctusActor,
  heritageItem: Item,
  powerRef: string | null,
): Promise<void> {
  const pendingEmbeds: Record<string, unknown>[] = [];
  const visited = new Set<string>();

  if (!getCharacterSystem(actor).forceSensitive) {
    await actor.update({ "system.forceSensitive": true });
  }

  const heritageSys = getHeritageSystem(heritageItem);
  await actor.applyHeritageAlignment(heritageSys.alignment);
  if (powerRef) {
    await collectLinkedItems(actor, [powerRef], ["ability"], pendingEmbeds, visited);
  }
  await collectLinkedItems(
    actor,
    heritageSys.startingItems,
    ["gear", "skill"],
    pendingEmbeds,
    visited,
  );
  if (!actor.items.contents.some((i) => i.type === "heritage" && i.name === heritageItem.name)) {
    pendingEmbeds.push(heritageItem.toObject());
  }
  if (pendingEmbeds.length > 0) {
    await actor.createEmbeddedDocuments("Item", pendingEmbeds);
  }
}

async function handleHeritageDrop(
  actor: DisjunctusActor,
  heritageItem: Item,
): Promise<boolean> {
  const heritageSys = getHeritageSystem(heritageItem);
  if (heritageSys.startingPowers.length < 2) {
    await completeHeritageDropSetup(actor, heritageItem, heritageSys.startingPowers[0] ?? null);
    return true;
  }

  const powerChoices = await Promise.all(
    heritageSys.startingPowers.map(async (rawRef) => {
      const trimmed = rawRef.trim();
      const doc = await resolveWorldItem(trimmed, ["ability"]);
      return {
        ref: trimmed,
        name: doc?.name ?? (trimmed.includes(".") ? (trimmed.split(".").pop() ?? trimmed) : trimmed),
        summary: doc ? getAbilitySystem(doc).summary : "",
      };
    }),
  );

  const blueprint = buildHeritageSetupEventBlueprint({
    heritageItemUuid: heritageItem.uuid,
    heritageItemName: heritageItem.name,
    alignment: heritageSys.alignment,
    powerChoices,
  });
  await queueBlueprintEventToActor(actor, blueprint, "ad-hoc", {
    idPrefix: "her",
    openWindow: true,
  });
  return true;
}

/**
 * Apply a Class Item's actions, chosen starting Kit, chosen starting Ability, starting
 * items, random contacts, and Force sensitivity unlock onto `actor`.
 *
 * @param actor - Receiving Character Actor.
 * @param classItem - Class Item document.
 * @param kitIndex - Selected kit index (`null` if no kits exist).
 * @param abilityRef - Selected starting Ability ref (`null` for none).
 */
export async function completeClassDropSetup(
  actor: DisjunctusActor,
  classItem: Item,
  kitIndex: number | null,
  abilityRef: string | null,
): Promise<void> {
  const pendingEmbeds: Record<string, unknown>[] = [];
  const visited = new Set<string>();
  const classSys = getClassSystem(classItem);
  const kits = classSys.kits;
  const chosenKit = kitIndex !== null ? kits[kitIndex] : undefined;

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

  if (abilityRef) {
    await collectLinkedItems(actor, [abilityRef], ["ability"], pendingEmbeds, visited);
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
  if (!actor.items.contents.some((i) => i.type === "class" && i.name === classItem.name)) {
    pendingEmbeds.push(classItem.toObject());
  }

  const unlocksForce = pendingEmbeds.some((obj) =>
    isForceUnlockingItem(obj as { type?: string; system?: Record<string, unknown> }),
  );
  if (unlocksForce && !charSys.forceSensitive) {
    updates["system.forceSensitive"] = true;
  }
  if (Object.keys(updates).length > 0) {
    await actor.update(updates);
  }
  if (pendingEmbeds.length > 0) {
    await actor.createEmbeddedDocuments("Item", pendingEmbeds);
  }

  const classContactTags = classSys.contactTags;
  if (classContactTags.length > 0) {
    const canCreateActor =
      game.user?.isGM === true || game.user?.hasPermission?.("ACTOR_CREATE") === true;
    const folderId = await resolveAutoContactFolder(actor);
    for (const tag of classContactTags) {
      let createdUuid: string | null = null;
      if (canCreateActor) {
        const created = await generateAndCreateNpcActor({
          contactTags: [tag],
          isContact: true,
          folderId,
          grantObserver: true,
        });
        createdUuid = created?.uuid ?? null;
      } else {
        createdUuid = await requestGenerateContact(actor.uuid, [tag], folderId);
      }
      if (createdUuid) {
        await actor.linkContact(createdUuid);
      }
    }
  }
}

async function handleClassDrop(
  actor: DisjunctusActor,
  classItem: Item,
): Promise<boolean> {
  const classSys = getClassSystem(classItem);
  if (classSys.kits.length === 0 && classSys.startingAbilities.length <= 1) {
    await completeClassDropSetup(
      actor,
      classItem,
      null,
      classSys.startingAbilities[0] ?? null,
    );
    return true;
  }

  const abilityChoices = await Promise.all(
    classSys.startingAbilities.map(async (rawRef) => {
      const trimmed = rawRef.trim();
      const doc = await resolveWorldItem(trimmed, ["ability"]);
      return {
        ref: trimmed,
        name: doc?.name ?? (trimmed.includes(".") ? (trimmed.split(".").pop() ?? trimmed) : trimmed),
        summary: doc ? getAbilitySystem(doc).summary : "",
      };
    }),
  );

  const kitItemRefs = Array.from(
    new Set(classSys.kits.flatMap((k) => k.startingItems.map((s) => s.item.trim())).filter(Boolean)),
  );
  const itemNamesByRef: Record<string, string> = {};
  await Promise.all(
    kitItemRefs.map(async (ref) => {
      const doc = await resolveWorldItem(ref, ["gear", "skill"]);
      if (doc?.name) {
        itemNamesByRef[ref] = doc.name;
      } else if (ref.includes(".")) {
        itemNamesByRef[ref] = ref.split(".").pop() ?? ref;
      } else {
        itemNamesByRef[ref] = ref;
      }
    }),
  );

  const blueprint = buildClassSetupEventBlueprint({
    classItemUuid: classItem.uuid,
    classItemName: classItem.name,
    kits: classSys.kits,
    itemNamesByRef,
    abilityChoices,
  });
  await queueBlueprintEventToActor(actor, blueprint, "ad-hoc", {
    idPrefix: "cls",
    openWindow: true,
  });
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
    const applied = await handleHeritageDrop(actor, droppedItem);
    return applied ? droppedItem : null;
  }

  if (droppedItem.type === "class") {
    const applied = await handleClassDrop(actor, droppedItem);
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
