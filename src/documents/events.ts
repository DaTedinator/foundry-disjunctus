import {
  ACTUALIZED_STRESS_BONUS,
  ATTRIBUTE_ACTIONS,
  ATTRIBUTE_KEYS,
  SYSTEM_ID,
  ZONE_MAX_HEAT,
  matchesActorRef,
  type AttributeKey,
} from "../data/constants.js";
import {
  postPublicDisplayLog,
  recordCompoundSheetChange,
  recordLogNote,
  recordSheetChange,
} from "../logging/change-log.js";
import { getGmPendingEvents, setGmPendingEvents, type LogCategory } from "../logging/settings.js";
import { getActionCaps, getAttributeDisplayName } from "../logic/attributes.js";
import { type ChangeLogPatchOp } from "../logic/change-log.js";
import { getTotalClockCapacity } from "../logic/clocks.js";
import {
  DEEP_CUTS_OVERINDULGE_CHOICES,
  buildBreakTemptationEventBlueprint,
  buildEnterTemptationEventBlueprint,
  buildFinalActualizationEventBlueprint,
  buildOverindulgeEventBlueprint,
  buildTraumaEventBlueprint,
  buildUpgradeOptionsEventBlueprint,
  getTraditionActionVerb,
  isForcePipActionValidForReclaim,
} from "../logic/event-builders.js";
import {
  appendPendingEvent,
  describeEventReward,
  normalizeEventBlueprint,
  normalizePendingEvent,
  pickRandomCrewDecider,
  prependPendingEvent,
  removePendingEvent,
  resolveClockCompletionRecipient,
  setEventDecider,
  shouldAutoOpenActorEvent,
  type DynamicCategoryDrawSpec,
  type EventBlueprint,
  type EventOption,
  type EventReward,
  type PendingEvent,
  type PendingEventKind,
} from "../logic/events.js";
import { upsertFactionRelation } from "../logic/relations.js";
import type { PublicLogCardChoice, PublicLogPayload } from "../logic/public-logs.js";
import { capitalizeLabel, escapeHtml } from "../logic/text.js";
import {
  generateCategoryDrawEvent,
  generateCrewLevelUpEvent,
  generateLevelUpEvent,
  type CrewLevelUpEngineInput,
  type CrewUpgradeCandidate,
  type LevelUpAbilitySnapshot,
  type LevelUpEngineInput,
  type LevelUpOwnedItemSnapshot,
  type LevelUpSkillSnapshot,
} from "../logic/level-up.js";
import {
  completeClassDropSetup,
  completeHeritageDropSetup,
} from "../sheets/character-drops.js";
import { openEntanglementsForCrewZone } from "../sheets/entanglements-dialog.js";
import { EventWindow } from "../sheets/event-window.js";
import {
  getAbilitySystem,
  getAdvancementSystem,
  getCharacterSystem,
  getClockSystem,
  getCrewSystem,
  getFactionSystem,
  getHeritageSystem,
  getNpcSystem,
  getSkillSystem,
  getUpgradeSystem,
  getZoneSystem,
} from "../types/system.js";
import type { DisjunctusActor } from "./actor.js";
import { createCategorizedClock } from "./clock.js";
import {
  callerOwnsActor,
  dispatchGmQuery,
  getClientCrossActorEditState,
  requestAdvanceClock,
  requestGrantCrewAbility,
  requestGrantCrewMembersResource,
  requestZoneStateUpdate,
  requestZoneUpgradeEventUpdate,
} from "./gm-queries.js";
import { setSymmetricFactionRelation } from "./relationships.js";

export const DISPATCH_CLOCK_EVENT_QUERY = `${SYSTEM_ID}.dispatchClockEvent` as const;
export const DELETE_TRIGGERING_CLOCK_QUERY = `${SYSTEM_ID}.deleteTriggeringClock` as const;

function makeEventId(prefix: string): string {
  const rand =
    typeof foundry !== "undefined" && typeof foundry.utils?.randomID === "function"
      ? foundry.utils.randomID()
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${rand}`;
}

function toAbilitySnapshot(item: Item): LevelUpAbilitySnapshot {
  const sys = getAbilitySystem(item);
  return {
    id: item.id,
    uuid: item.uuid,
    name: item.name,
    category: sys.category,
    rarity: sys.rarity,
    forcePower: sys.forcePower,
    crewAbility: sys.crewAbility,
    summary: sys.summary,
    enhancements: sys.enhancements,
  };
}

function toOwnedItemSnapshot(item: Item): LevelUpOwnedItemSnapshot {
  if (item.type === "ability") {
    const ab = getAbilitySystem(item);
    return {
      id: item.id,
      uuid: item.uuid,
      type: item.type,
      name: item.name,
      category: ab.category,
      rarity: ab.rarity,
      forcePower: ab.forcePower,
      crewAbility: ab.crewAbility,
      forceSkill: false,
      enhancements: ab.enhancements,
    };
  }
  const sk = item.type === "skill" ? getSkillSystem(item) : null;
  return {
    id: item.id,
    uuid: item.uuid,
    type: item.type,
    name: item.name,
    category: "",
    rarity: "common",
    forcePower: false,
    crewAbility: false,
    forceSkill: sk?.forceSkill === true,
    enhancements: [],
  };
}

function toSkillSnapshot(item: Item): LevelUpSkillSnapshot {
  const sys = getSkillSystem(item);
  return {
    id: item.id,
    uuid: item.uuid,
    name: item.name,
    forceSkill: sys.forceSkill,
    summary: sys.summary,
  };
}

/**
 * Assemble the pure `LevelUpEngineInput` snapshot from a Character Actor, world compendium
 * items (`game.items.contents`), linked contacts, and an optional Tutor Actor.
 *
 * @param actor - Character Actor leveling up or completing a study clock.
 * @param tutorActor - Optional Tutor NPC Actor selected during Train.
 * @returns Pure immutable `LevelUpEngineInput`.
 */
export function collectLevelUpEngineInput(
  actor: DisjunctusActor,
  tutorActor?: Actor | null,
): LevelUpEngineInput {
  const charSys = getCharacterSystem(actor);
  const ownedItems: LevelUpOwnedItemSnapshot[] = actor.items.contents
    .filter((i) => i.type === "ability" || i.type === "skill")
    .map(toOwnedItemSnapshot);

  const catalogAbilities: LevelUpAbilitySnapshot[] = game.items.contents
    .filter((i) => i.type === "ability")
    .map(toAbilitySnapshot);

  const catalogSkills: LevelUpSkillSnapshot[] = game.items.contents
    .filter((i) => i.type === "skill")
    .map(toSkillSnapshot);

  const contacts = charSys.contacts.map((c) => {
    const npc = game.actors.contents.find((a) => matchesActorRef(c.actorUuid, a));
    return {
      actorUuid: c.actorUuid,
      name: npc?.name ?? "Contact",
      standing: c.standing,
    };
  });

  const tutorSys = tutorActor ? getNpcSystem(tutorActor) : null;
  const tutor =
    tutorActor && tutorSys?.isTutor
      ? {
          name: tutorActor.name,
          abilityRefs: tutorSys.tutorAbilities,
          actions: tutorSys.tutorActions,
        }
      : null;

  // Treat active incomplete Project clocks as if completed so duplicate draws are invalidated.
  const pendingProjectRewards: EventReward[] = [];
  const pendingCategoryDraws: DynamicCategoryDrawSpec[] = [];
  for (const ref of charSys.clocks) {
    const clock = game.actors.contents.find((a) => a.type === "clock" && matchesActorRef(ref, a));
    if (!clock) continue;
    const clkSys = getClockSystem(clock);
    const totalMax = getTotalClockCapacity(clkSys.max, clkSys.count);
    if (clkSys.value >= totalMax || clkSys.completionTriggered || !clkSys.completionEvent) {
      continue;
    }
    if (clkSys.completionEvent.bonusGrants) {
      pendingProjectRewards.push(...clkSys.completionEvent.bonusGrants);
    }
    if (clkSys.completionEvent.options.length === 1) {
      pendingProjectRewards.push(...(clkSys.completionEvent.options[0]?.rewards ?? []));
    }
    if (clkSys.completionEvent.dynamicCategoryDraw) {
      pendingCategoryDraws.push(clkSys.completionEvent.dynamicCategoryDraw);
    }
  }

  return {
    actorName: actor.name,
    forceSensitive: charSys.forceSensitive,
    attributes: charSys.attributes,
    ownedItems,
    contacts,
    catalogAbilities,
    catalogSkills,
    tutor,
    ...(pendingProjectRewards.length > 0 ? { pendingProjectRewards } : {}),
    ...(pendingCategoryDraws.length > 0 ? { pendingCategoryDraws } : {}),
  };
}

function getActorPendingEvents(actor: Actor): PendingEvent[] {
  if (actor.type === "character") return [...getCharacterSystem(actor).pendingEvents];
  if (actor.type === "crew") return [...getCrewSystem(actor).pendingEvents];
  return [];
}

/**
 * Queue a `PendingEvent` onto a Character or Crew Actor's `system.pendingEvents`.
 *
 * @param actor - Recipient `character` or `crew` Actor.
 * @param event - Pending event to append or prepend.
 * @param prepend - When `true`, inserts at index `0` so the open `EventWindow` shows it next.
 */
export async function pushPendingEventToActor(
  actor: DisjunctusActor,
  event: PendingEvent,
  prepend = false,
): Promise<void> {
  if (actor.type !== "character" && actor.type !== "crew") return;
  const current = getActorPendingEvents(actor);
  const stamped = { ...event, targetActorUuid: actor.uuid };
  const next = prepend
    ? prependPendingEvent(current, stamped)
    : appendPendingEvent(current, stamped);
  await actor.update({ "system.pendingEvents": next });
}

/**
 * Instantiate an `EventBlueprint` into a `PendingEvent` and queue it onto `actor`.
 *
 * @param actor - Recipient `character` or `crew` Actor.
 * @param blueprint - Normalized Event definition.
 * @param kind - Event kind (`"ad-hoc"`, `"clock-complete"`, or `"level-up"`).
 * @param options - Optional prefix / prepend / sourceClockUuid metadata.
 * @returns Newly created `PendingEvent`, or `null` if invalid.
 */
export async function queueBlueprintEventToActor(
  actor: DisjunctusActor,
  blueprint: EventBlueprint,
  kind: PendingEventKind = "ad-hoc",
  options?: {
    readonly idPrefix?: string;
    readonly sourceClockUuid?: string;
    readonly prepend?: boolean;
    readonly openWindow?: boolean;
  },
): Promise<PendingEvent | null> {
  const event = normalizePendingEvent({
    ...blueprint,
    id: makeEventId(options?.idPrefix ?? "evt"),
    kind,
    createdAt: Date.now(),
    ...(options?.sourceClockUuid ? { sourceClockUuid: options.sourceClockUuid } : {}),
  });
  if (!event) return null;
  await pushPendingEventToActor(actor, event, options?.prepend === true);
  if (
    options?.openWindow &&
    shouldAutoOpenActorEvent(game.user?.isGM === true, actor.isOwner, event)
  ) {
    await EventWindow.openForActor(actor, event.id);
  }
  return event;
}

/**
 * Queue a mandatory **Suffer Trauma** Event onto a Character Actor when Stress overflows or maxes.
 *
 * @param actor - Character Actor taking Trauma.
 * @param reason - Short trigger reason shown in the header pill.
 * @param exitTemptation - Whether confirming should also clear Temptation & Stress.
 */
export async function queueTraumaEvent(
  actor: DisjunctusActor,
  reason: string,
  exitTemptation = false,
): Promise<PendingEvent | null> {
  if (actor.type !== "character") return null;
  const existing = getCharacterSystem(actor).trauma.conditions;
  const blueprint = buildTraumaEventBlueprint({
    actorName: actor.name,
    existingConditions: existing,
    reason,
    exitTemptation,
  });
  return queueBlueprintEventToActor(actor, blueprint, "ad-hoc", {
    idPrefix: "trauma",
    openWindow: true,
  });
}

/**
 * Queue an **Entered Temptation** notice event when a Force-sensitive Character hits max Stress.
 *
 * @param actor - Character Actor entering Temptation.
 */
export async function queueEnterTemptationEvent(
  actor: DisjunctusActor,
): Promise<PendingEvent | null> {
  if (actor.type !== "character") return null;
  const heritage = actor.items.contents.find((i) => i.type === "heritage") ?? null;
  const alignment = heritage ? getHeritageSystem(heritage).alignment : null;
  const blueprint = buildEnterTemptationEventBlueprint(actor.name, alignment);
  return queueBlueprintEventToActor(actor, blueprint, "ad-hoc", {
    idPrefix: "tempt",
    openWindow: true,
  });
}

function collectBreakTemptationInputs(actor: DisjunctusActor): {
  readonly heritageItem: Item | null;
  readonly alignment: "light" | "dark" | "gray";
  readonly tenets: ReturnType<typeof getHeritageSystem>["tenets"];
  readonly unreclaimedAttributes: Array<{ readonly key: AttributeKey; readonly displayName: string }>;
  readonly forcePipActions: Array<{ readonly value: string; readonly label: string }>;
} | null {
  const heritage = actor.items.contents.find((i) => i.type === "heritage") ?? null;
  if (!heritage) return null;
  const heritageSys = getHeritageSystem(heritage);
  const charSys = getCharacterSystem(actor);
  const maxForcePips = actor.derived?.actionCaps.maxForcePips ?? (charSys.actualized ? 2 : 1);

  const unreclaimedAttributes = ATTRIBUTE_KEYS.filter((k) => !charSys.attributes[k].reclaimed).map(
    (k) => ({
      key: k,
      displayName: actor.derived?.attributes[k]?.displayName ?? capitalizeLabel(k),
    }),
  );

  const forcePipActions: Array<{ readonly value: string; readonly label: string }> = [];
  for (const attrKey of ATTRIBUTE_KEYS) {
    const attrLabel = actor.derived?.attributes[attrKey]?.displayName ?? capitalizeLabel(attrKey);
    for (const actKey of ATTRIBUTE_ACTIONS[attrKey]) {
      const act = charSys.attributes[attrKey].actions[actKey];
      if (!act?.visible) continue;
      if (act.forcePips < maxForcePips) {
        forcePipActions.push({
          value: `${attrKey}::${actKey}`,
          label: `${capitalizeLabel(actKey)} (${attrLabel}, ${act.forcePips}/${maxForcePips})`,
        });
      }
    }
  }

  return {
    heritageItem: heritage,
    alignment: heritageSys.alignment,
    tenets: heritageSys.tenets,
    unreclaimedAttributes,
    forcePipActions,
  };
}

/**
 * Trigger either a single-Tenet ReX Event (`singleTenetIndex` provided) or a unified
 * **Break Temptation** Event offering intact Tenets + "Take a Trauma Instead".
 * Falls back directly to `queueTraumaEvent` if no intact Tenets remain.
 *
 * @param actor - Character Actor ReXing a Tenet or exiting Temptation.
 * @param singleTenetIndex - Optional specific Tenet index (`0..2`) clicked on the Details tab.
 */
export async function triggerBreakTemptationEvent(
  actor: DisjunctusActor,
  singleTenetIndex?: number,
): Promise<PendingEvent | null> {
  if (actor.type !== "character") return null;
  const charSys = getCharacterSystem(actor);
  const ctx = collectBreakTemptationInputs(actor);

  if (
    !ctx ||
    (singleTenetIndex === undefined && !ctx.tenets.some((t) => t.status === "intact")) ||
    (singleTenetIndex !== undefined && !ctx.tenets[singleTenetIndex])
  ) {
    return queueTraumaEvent(actor, "Break Temptation", true);
  }

  const blueprint = buildBreakTemptationEventBlueprint({
    actorName: actor.name,
    heritageItemId: ctx.heritageItem!.id,
    alignment: ctx.alignment,
    tenets: ctx.tenets,
    unreclaimedAttributes: ctx.unreclaimedAttributes,
    forcePipActions: ctx.forcePipActions,
    existingTraumas: charSys.trauma.conditions,
    ...(singleTenetIndex !== undefined ? { singleTenetIndex } : {}),
  });

  return queueBlueprintEventToActor(actor, blueprint, "ad-hoc", {
    idPrefix: "rex",
    openWindow: true,
  });
}

/**
 * Queue an **Overindulged!** Event onto `actor` when Indulge Vice triggers Overindulgence.
 *
 * @param actor - Character Actor who overindulged.
 * @param currentStress - Character's Stress immediately before Indulge Vice.
 * @param wasTempted - Whether the Character was Tempted before Indulge Vice.
 */
export async function triggerOverindulgeEvent(
  actor: DisjunctusActor,
  currentStress: number,
  wasTempted: boolean,
): Promise<PendingEvent | null> {
  if (actor.type !== "character") return null;
  const factions = game.actors.contents
    .filter((a) => a.type === "faction")
    .map((a) => ({ uuid: a.uuid, name: a.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const blueprint = buildOverindulgeEventBlueprint({
    actorName: actor.name,
    currentStress,
    wasTempted,
    factions,
  });
  return queueBlueprintEventToActor(actor, blueprint, "ad-hoc", {
    idPrefix: "over",
    openWindow: true,
  });
}

/**
 * Trigger an Upgrade Options selection event if a newly unlocked Ship/Zone Upgrade
 * (or multi-option Improvement tier) has 2+ options and none selected yet.
 * Queues on the owning Crew Actor when owned by Crew/Zone-linked Crew, else GM inbox.
 *
 * @param ownerActor - Actor owning the embedded `upgrade` Item (`crew` or `zone`).
 * @param upgradeItem - Embedded `upgrade` Item document.
 * @param tierIndex - Optional Improvement tier index (`undefined` checks base options).
 */
export async function triggerUpgradeOptionsIfNeeded(
  ownerActor: Actor,
  upgradeItem: Item,
  tierIndex?: number,
): Promise<void> {
  if (upgradeItem.type !== "upgrade") return;
  const upgSys = getUpgradeSystem(upgradeItem);

  const options =
    tierIndex !== undefined
      ? (upgSys.improvements[tierIndex]?.options ?? [])
      : upgSys.selectedOption < 0
        ? upgSys.options
        : [];
  if (options.length < 2) return;

  const blueprint = buildUpgradeOptionsEventBlueprint({
    targetActorUuid: ownerActor.uuid,
    upgradeItemId: upgradeItem.id,
    upgradeName: upgradeItem.name,
    options,
    ...(tierIndex !== undefined ? { tierIndex } : {}),
  });

  if (ownerActor.type === "crew") {
    await queueBlueprintEventToActor(ownerActor as DisjunctusActor, blueprint, "ad-hoc", {
      idPrefix: "upg",
      openWindow: true,
    });
    return;
  }

  if (ownerActor.type === "zone") {
    const linkedCrews = game.actors.contents.filter(
      (a) =>
        a.type === "crew" &&
        getCrewSystem(a).zones.some((zRef) => matchesActorRef(zRef, ownerActor)),
    );
    if (linkedCrews.length === 1 && (linkedCrews[0]!.isOwner || game.user?.isGM === true)) {
      await queueBlueprintEventToActor(linkedCrews[0] as DisjunctusActor, blueprint, "ad-hoc", {
        idPrefix: "upg",
        openWindow: true,
      });
      return;
    }
  }

  if (game.user?.isGM === true) {
    const ev = normalizePendingEvent({
      ...blueprint,
      id: makeEventId("upg"),
      kind: "ad-hoc",
      createdAt: Date.now(),
    });
    if (ev) {
      await pushPendingEventToGm(ev);
      await EventWindow.openForGm(ev.id);
    }
  }
}

/**
 * Queue a `PendingEvent` into the GM's hidden `gmPendingEvents` world setting inbox.
 *
 * @param event - Pending event for GM review.
 */
export async function pushPendingEventToGm(event: PendingEvent): Promise<void> {
  const current = getGmPendingEvents();
  const next = appendPendingEvent(current, event);
  await setGmPendingEvents(next);
}

/**
 * Draw and queue a new Character Level-Up Event when a Character clicks Train.
 *
 * @param actor - Character Actor (`type === "character"`).
 * @param tutorActor - Optional Tutor NPC selected for Training.
 * @returns Newly queued `PendingEvent`.
 */
export async function triggerCharacterLevelUp(
  actor: DisjunctusActor,
  tutorActor?: Actor | null,
): Promise<PendingEvent> {
  const input = collectLevelUpEngineInput(actor, tutorActor);
  const event = generateLevelUpEvent(input, { id: makeEventId("lvl") });
  await pushPendingEventToActor(actor, event);
  return event;
}

/**
 * Collect the pure `CrewLevelUpEngineInput` snapshot from a Crew Actor, its linked
 * Zones' locked Upgrades, and the world Crew Ability catalog.
 *
 * @param crewActor - Crew Actor (`type === "crew"`).
 * @returns Immutable `CrewLevelUpEngineInput`.
 */
export function collectCrewLevelUpEngineInput(crewActor: Actor): CrewLevelUpEngineInput {
  const worldCrewAbilities = game.items.contents
    .filter((i) => i.type === "ability" && getAbilitySystem(i).crewAbility)
    .map(toAbilitySnapshot);

  const ownedCrewAbilityNames = crewActor.items.contents
    .filter((i) => i.type === "ability")
    .map((i) => i.name);

  const lockedZoneUpgrades: CrewUpgradeCandidate[] = [];
  const zoneRefs = getCrewSystem(crewActor).zones;
  for (const ref of zoneRefs) {
    const zoneDoc = game.actors.contents.find((a) => a.type === "zone" && matchesActorRef(ref, a));
    if (!zoneDoc) continue;
    for (const item of zoneDoc.items.contents) {
      if (item.type !== "upgrade") continue;
      const uSys = getUpgradeSystem(item);
      if (!uSys.unlocked) {
        lockedZoneUpgrades.push({
          zoneUuid: zoneDoc.uuid,
          zoneName: zoneDoc.name,
          itemId: item.id,
          itemName: item.name,
          summary: uSys.summary,
        });
      }
    }
  }

  return {
    crewUuid: crewActor.uuid,
    crewName: crewActor.name,
    ownedCrewAbilityNames,
    catalogCrewAbilities: worldCrewAbilities,
    lockedZoneUpgrades,
  };
}

/**
 * Draw and queue a new Crew Level-Up Event when a Crew levels up.
 *
 * @param crewActor - Crew Actor (`type === "crew"`).
 * @returns Newly queued `PendingEvent`.
 */
export async function triggerCrewLevelUp(crewActor: DisjunctusActor): Promise<PendingEvent> {
  const input = collectCrewLevelUpEngineInput(crewActor);
  const event = generateCrewLevelUpEvent(input, { id: makeEventId("crew-lvl") });
  await pushPendingEventToActor(crewActor, event);
  return event;
}

/**
 * Manually assign a specific Crewmember PC to decide a Crew `PendingEvent` (GM action),
 * saving the decider on the Crew Actor and recording a Change Log note.
 *
 * @param crewActor - Crew Actor holding the event.
 * @param eventId - Event ID inside `crewActor.system.pendingEvents`.
 * @param decider - Chosen member `{ actorUuid, name }`.
 */
export async function assignCrewEventDecider(
  crewActor: DisjunctusActor,
  eventId: string,
  decider: { readonly actorUuid: string; readonly name: string },
): Promise<void> {
  if (crewActor.type !== "crew") return;
  const next = setEventDecider(getCrewSystem(crewActor).pendingEvents, eventId, decider);
  await crewActor.update({ "system.pendingEvents": next });
  await recordLogNote("crew", crewActor, `Crew Event Decider chosen by GM: ${decider.name}`);
}

/**
 * Roll randomly among Crew PCs to select who decides a Crew `PendingEvent`,
 * saving the winner on the Crew Actor and posting a chat notice.
 *
 * @param crewActor - Crew Actor holding the event.
 * @param eventId - Event ID inside `crewActor.system.pendingEvents`.
 * @returns Selected member descriptor, or `null` if no Crew members exist.
 */
export async function rollCrewEventDecider(
  crewActor: DisjunctusActor,
  eventId: string,
): Promise<{ readonly actorUuid: string; readonly name: string } | null> {
  if (crewActor.type !== "crew") return null;
  const members = game.actors.contents
    .filter((a) => a.type === "character" && matchesActorRef(getCharacterSystem(a).crewUuid, crewActor))
    .map((a) => ({ actorUuid: a.uuid, name: a.name }));

  const picked = pickRandomCrewDecider(members);
  if (!picked) {
    ui.notifications.warn("No Crew member characters are linked to this Crew.");
    return null;
  }

  const next = setEventDecider(getCrewSystem(crewActor).pendingEvents, eventId, picked);
  await crewActor.update({ "system.pendingEvents": next });
  await ChatMessage.create({
    content: `<p><strong>${crewActor.name}</strong>: <strong>${picked.name}</strong> was rolled to decide the Crew Event.</p>`,
  });
  return picked;
}

async function resolveWorldItemByUuidOrName(
  itemUuid: string,
  itemName: string,
  expectedType: "ability" | "skill" | "gear",
): Promise<Item | null> {
  if (itemUuid) {
    const byUuid = await fromUuid(itemUuid);
    if (byUuid && "toObject" in byUuid && byUuid.type === expectedType) {
      return byUuid;
    }
  }
  const needle = itemName.trim().toLowerCase();
  if (!needle) return null;
  return (
    game.items.contents.find(
      (i) => i.type === expectedType && i.name.trim().toLowerCase() === needle,
    ) ?? null
  );
}

async function resolveTargetActorDoc(
  fallbackActor: DisjunctusActor,
  targetActorUuid?: string,
  allowGmDelegatedZone = false,
): Promise<Actor> {
  const trimmed = targetActorUuid?.trim() ?? "";
  if (!trimmed || trimmed === fallbackActor.uuid) return fallbackActor;
  const found =
    game.actors.contents.find((a) => matchesActorRef(trimmed, a)) ??
    (await fromUuid(trimmed));
  if (!found || !("items" in found)) {
    throw new Error(`Could not find target actor (${trimmed}) for Event reward.`);
  }
  const canDelegateZone =
    allowGmDelegatedZone &&
    found.type === "zone" &&
    getClientCrossActorEditState(found) === "gm-query";
  if (!found.isOwner && game.user?.isGM !== true && !canDelegateZone) {
    throw new Error(`Permission required on "${found.name}" to apply Event reward.`);
  }
  return found;
}

function resolveCrewOwnerForZone(actor: DisjunctusActor, zone: Actor): Actor | undefined {
  if (actor.type === "crew") {
    return getCrewSystem(actor).zones.some((z) => matchesActorRef(z, zone)) ? actor : undefined;
  }
  const { crewDoc } = resolveLinkedCrewAndZone(actor);
  if (crewDoc && getCrewSystem(crewDoc).zones.some((z) => matchesActorRef(z, zone))) {
    return crewDoc;
  }
  return game.actors.contents.find(
    (a) =>
      a.type === "crew" &&
      a.isOwner &&
      getCrewSystem(a).zones.some((z) => matchesActorRef(z, zone)),
  );
}

async function resolveWorldAnyItem(ref: string, expectedType?: string): Promise<Item | null> {
  const trimmed = ref.trim();
  if (!trimmed) return null;
  if (trimmed.includes(".")) {
    const byUuid = await fromUuid(trimmed);
    if (byUuid && "toObject" in byUuid && (!expectedType || byUuid.type === expectedType)) {
      return byUuid;
    }
  }
  const needle = trimmed.toLowerCase();
  return (
    game.items.contents.find(
      (i) =>
        (!expectedType || i.type === expectedType) &&
        (i.uuid === trimmed || i.id === trimmed || i.name.trim().toLowerCase() === needle),
    ) ?? null
  );
}

function resolveLinkedCrewAndZone(actor: DisjunctusActor): {
  readonly crewDoc: Actor | undefined;
  readonly zoneDoc: Actor | undefined;
} {
  const crewDoc =
    actor.type === "crew"
      ? actor
      : actor.type === "character"
        ? game.actors.contents.find(
            (a) => a.type === "crew" && matchesActorRef(getCharacterSystem(actor).crewUuid, a),
          )
        : undefined;
  const activeZoneUuid = crewDoc ? getCrewSystem(crewDoc).activeZoneUuid.trim() : "";
  const zoneDoc = activeZoneUuid
    ? game.actors.contents.find((a) => a.type === "zone" && matchesActorRef(activeZoneUuid, a))
    : undefined;
  return { crewDoc, zoneDoc };
}

interface RewardExecutionResult {
  readonly summary: string;
  readonly ops: readonly ChangeLogPatchOp[];
  readonly reversible: boolean;
  readonly breakTemptation?: Omit<Extract<PublicLogPayload, { kind: "breakTemptation" }>, "kind">;
  readonly trauma?: Omit<Extract<PublicLogPayload, { kind: "trauma" }>, "kind">;
  readonly actualize?: Omit<Extract<PublicLogPayload, { kind: "actualize" }>, "kind">;
}

function simpleResult(
  summary: string,
  ops: readonly ChangeLogPatchOp[] = [],
  reversible = true,
): RewardExecutionResult {
  return { summary, ops, reversible };
}

async function executeSingleReward(
  actor: DisjunctusActor,
  reward: EventReward,
  inputValues: Readonly<Record<string, string>>,
  followUpsOut: EventBlueprint[],
): Promise<RewardExecutionResult> {
  const chosenActionKey = inputValues.actionKey || undefined;
  switch (reward.kind) {
    case "addAbility": {
      const worldDoc = await resolveWorldItemByUuidOrName(reward.itemUuid, reward.itemName, "ability");
      const isCrewAbility =
        reward.crewAbility === true || (worldDoc ? getAbilitySystem(worldDoc).crewAbility : false);
      const data: Record<string, unknown> = worldDoc
        ? worldDoc.toObject()
        : {
            name: reward.itemName,
            type: "ability",
            system: {
              category: reward.category || "General",
              rarity: reward.rarity,
              forcePower: reward.forcePower,
              crewAbility: isCrewAbility,
              summary: reward.summary ?? "",
            },
          };

      if (isCrewAbility && actor.type === "character") {
        const crewUuid = getCharacterSystem(actor).crewUuid;
        const crew = crewUuid
          ? game.actors.contents.find((a) => a.type === "crew" && matchesActorRef(crewUuid, a))
          : undefined;
        if (!crew) {
          throw new Error(
            `Cannot grant Crew Ability "${reward.itemName}" to ${actor.name}: no Crew is linked.`,
          );
        }
        if (crew.isOwner || game.user?.isGM === true) {
          const created = await crew.createEmbeddedDocuments("Item", [data]);
          const createdId = created?.[0]?.id;
          return simpleResult(
            `Gained Crew Ability for ${crew.name}: ${reward.itemName}`,
            createdId
              ? [{ kind: "createEmbeddedItem", actorUuid: crew.uuid, itemId: createdId, itemData: data }]
              : [],
            Boolean(createdId),
          );
        }
        const ok = await requestGrantCrewAbility(actor, crew, {
          itemUuid: reward.itemUuid,
          itemName: reward.itemName,
          category: reward.category || "Crew",
          rarity: reward.rarity,
          ...(reward.summary ? { summary: reward.summary } : {}),
        });
        if (!ok) {
          throw new Error(
            `Cannot add Crew Ability "${reward.itemName}" to ${crew.name}: active GM required.`,
          );
        }
        return simpleResult(`Gained Crew Ability for ${crew.name}: ${reward.itemName}`, [], false);
      }

      const created = await actor.createEmbeddedDocuments("Item", [data]);
      const createdId = created?.[0]?.id;
      return simpleResult(
        `Gained ${isCrewAbility ? "Crew Ability" : reward.forcePower ? "Force Power" : "Ability"}: ${reward.itemName}`,
        createdId
          ? [{ kind: "createEmbeddedItem", actorUuid: actor.uuid, itemId: createdId, itemData: data }]
          : [],
        Boolean(createdId),
      );
    }

    case "addSkill": {
      const worldDoc = await resolveWorldItemByUuidOrName(reward.itemUuid, reward.itemName, "skill");
      const data: Record<string, unknown> = worldDoc
        ? worldDoc.toObject()
        : {
            name: reward.itemName,
            type: "skill",
            system: {
              forceSkill: reward.forceSkill,
              summary: reward.summary ?? "",
            },
          };
      const created = await actor.createEmbeddedDocuments("Item", [data]);
      const createdId = created?.[0]?.id;
      return simpleResult(
        `Gained ${reward.forceSkill ? "Force Talent" : "Skill"}: ${reward.itemName}`,
        createdId
          ? [{ kind: "createEmbeddedItem", actorUuid: actor.uuid, itemId: createdId, itemData: data }]
          : [],
        Boolean(createdId),
      );
    }

    case "addGear": {
      const worldDoc = await resolveWorldItemByUuidOrName(reward.itemUuid, reward.itemName, "gear");
      const data: Record<string, unknown> = worldDoc
        ? worldDoc.toObject()
        : {
            name: reward.itemName,
            type: "gear",
            system: {
              summary: reward.summary ?? "",
              fine: reward.fine === true,
            },
          };
      if (reward.fine === true) {
        const sysObj =
          typeof data.system === "object" && data.system !== null
            ? { ...(data.system as Record<string, unknown>), fine: true }
            : { fine: true };
        data.system = sysObj;
      }
      const created = await actor.createEmbeddedDocuments("Item", [data]);
      const createdId = created?.[0]?.id;
      return simpleResult(
        `Gained Gear: ${reward.itemName}${reward.fine ? " (Fine)" : ""}`,
        createdId
          ? [{ kind: "createEmbeddedItem", actorUuid: actor.uuid, itemId: createdId, itemData: data }]
          : [],
        Boolean(createdId),
      );
    }

    case "unlockEnhancement": {
      const targetDoc = await resolveTargetActorDoc(actor, reward.targetActorUuid, true);
      const targetItem =
        (reward.itemId ? targetDoc.items.get(reward.itemId) : undefined) ??
        targetDoc.items.contents.find(
          (i) => i.name.trim().toLowerCase() === reward.itemName.trim().toLowerCase(),
        );
      if (targetItem) {
        const enhs =
          targetItem.type === "upgrade"
            ? getUpgradeSystem(targetItem).enhancements
            : getAbilitySystem(targetItem).enhancements;
        const idx =
          enhs[reward.enhancementIndex] !== undefined
            ? reward.enhancementIndex
            : enhs.findIndex(
                (e) =>
                  e.label.trim().toLowerCase() === reward.enhancementLabel.trim().toLowerCase(),
              );
        if (idx >= 0 && enhs[idx]) {
          if (targetDoc.isOwner || game.user?.isGM === true) {
            const updated = enhs.map((e, i) => (i === idx ? { ...e, unlocked: true } : e));
            await targetItem.update({ "system.enhancements": updated });
            return simpleResult(
              `Unlocked enhancement on ${reward.itemName}: ${reward.enhancementLabel}`,
              [
                {
                  kind: "updateField",
                  actorUuid: targetDoc.uuid,
                  itemId: targetItem.id,
                  path: "system.enhancements",
                  before: enhs,
                  after: updated,
                },
              ],
            );
          }
          if (targetDoc.type === "zone") {
            const crewOwner = resolveCrewOwnerForZone(actor, targetDoc);
            if (
              !crewOwner ||
              !(await requestZoneUpgradeEventUpdate(crewOwner, targetDoc, {
                mode: "unlockEnhancement",
                itemId: targetItem.id,
                itemName: targetItem.name,
                enhancementIndex: reward.enhancementIndex,
                enhancementLabel: reward.enhancementLabel,
              }))
            ) {
              throw new Error(`Active GM required to unlock enhancement on ${targetDoc.name}.`);
            }
            return simpleResult(
              `Unlocked enhancement on ${reward.itemName}: ${reward.enhancementLabel}`,
              [],
              false,
            );
          }
        }
      }
      return simpleResult(`Unlocked enhancement on ${reward.itemName}: ${reward.enhancementLabel}`);
    }

    case "chooseAbilityEnhancement": {
      const rawChoice = (inputValues[reward.inputName] ?? "").trim();
      const targetItem =
        (reward.itemId ? actor.items?.get?.(reward.itemId) : undefined) ??
        actor.items?.contents?.find(
          (i) => i.name.trim().toLowerCase() === reward.itemName.trim().toLowerCase(),
        );

      if (rawChoice === "__new__" || (reward.candidates.length === 0 && !rawChoice)) {
        const ops: ChangeLogPatchOp[] = [];
        if (targetItem && targetItem.type === "ability") {
          const enhs = getAbilitySystem(targetItem).enhancements;
          const placeholder = {
            label: "New Enhancement",
            effect: "<p>Effect TBD</p>",
            unlocked: true,
          };
          const nextEnhs = [...enhs, placeholder];
          await targetItem.update({ "system.enhancements": nextEnhs });
          ops.push({
            kind: "updateField",
            actorUuid: actor.uuid,
            itemId: targetItem.id,
            path: "system.enhancements",
            before: enhs,
            after: nextEnhs,
          });
        }
        await ChatMessage.create({
          content: `<div class="disjunctus-chat-card"><strong>Custom Enhancement Requested:</strong> <strong>${escapeHtml(actor.name)}</strong> added a placeholder <em>New Enhancement (Effect TBD)</em> on <strong>${escapeHtml(reward.itemName)}</strong> — player &amp; GM should work together to define its final effect.</div>`,
        });
        ui.notifications.info(
          `Added "New Enhancement" placeholder on ${reward.itemName} — work out details with the GM.`,
        );
        return simpleResult(
          `Added "New Enhancement" placeholder on ${reward.itemName} (GM follow-up)`,
          ops,
        );
      }

      const chosenIdx = Number.parseInt(rawChoice, 10);
      const cand =
        reward.candidates.find((c) => c.enhancementIndex === chosenIdx) ?? reward.candidates[0];
      const idx = cand ? cand.enhancementIndex : Math.max(0, chosenIdx);
      const label = cand?.label || `Enhancement ${idx + 1}`;
      const ops: ChangeLogPatchOp[] = [];
      if (targetItem && targetItem.type === "ability") {
        const enhs = getAbilitySystem(targetItem).enhancements;
        if (enhs[idx]) {
          const updated = enhs.map((e, i) => (i === idx ? { ...e, unlocked: true } : e));
          await targetItem.update({ "system.enhancements": updated });
          ops.push({
            kind: "updateField",
            actorUuid: actor.uuid,
            itemId: targetItem.id,
            path: "system.enhancements",
            before: enhs,
            after: updated,
          });
        }
      }
      return simpleResult(`Unlocked enhancement on ${reward.itemName}: ${label}`, ops);
    }

    case "addActionPip": {
      if (actor.type !== "character") return simpleResult(describeEventReward(reward));
      const sys = getCharacterSystem(actor);
      const { maxNormalPips } = getActionCaps(sys.forceSensitive, sys.actualized);
      const currentAction = sys.attributes[reward.attribute].actions[reward.action];
      const prevPips = currentAction?.pips ?? 0;
      const prevVisible = currentAction?.visible === true;
      const nextPips = Math.min(maxNormalPips, prevPips + 1);
      const payload: Record<string, unknown> = {
        [`system.attributes.${reward.attribute}.actions.${reward.action}.pips`]: nextPips,
      };
      const ops: ChangeLogPatchOp[] = [
        {
          kind: "updateField",
          actorUuid: actor.uuid,
          path: `system.attributes.${reward.attribute}.actions.${reward.action}.pips`,
          before: prevPips,
          after: nextPips,
        },
      ];
      if (reward.setVisible !== false) {
        payload[`system.attributes.${reward.attribute}.actions.${reward.action}.visible`] = true;
        ops.push({
          kind: "updateField",
          actorUuid: actor.uuid,
          path: `system.attributes.${reward.attribute}.actions.${reward.action}.visible`,
          before: prevVisible,
          after: true,
        });
      }
      await actor.update(payload);
      return simpleResult(`+1 pip in ${reward.actionLabel} (now ${nextPips})`, ops);
    }

    case "chooseFirstActionPip": {
      if (actor.type !== "character") return simpleResult(describeEventReward(reward));
      const pickedAction =
        (chosenActionKey && reward.candidates.find((c) => c.action === chosenActionKey)) ??
        reward.candidates[0];
      if (!pickedAction) return simpleResult(describeEventReward(reward));
      const sys = getCharacterSystem(actor);
      const { maxNormalPips } = getActionCaps(sys.forceSensitive, sys.actualized);
      const current = sys.attributes[reward.attribute].actions[pickedAction.action];
      const prevPips = current?.pips ?? 0;
      const prevVisible = current?.visible === true;
      const nextPips = Math.min(maxNormalPips, prevPips + 1);
      await actor.update({
        [`system.attributes.${reward.attribute}.actions.${pickedAction.action}.pips`]: nextPips,
        [`system.attributes.${reward.attribute}.actions.${pickedAction.action}.visible`]: true,
      });
      return simpleResult(`+1 pip in ${pickedAction.label} (${reward.attributeLabel})`, [
        {
          kind: "updateField",
          actorUuid: actor.uuid,
          path: `system.attributes.${reward.attribute}.actions.${pickedAction.action}.pips`,
          before: prevPips,
          after: nextPips,
        },
        {
          kind: "updateField",
          actorUuid: actor.uuid,
          path: `system.attributes.${reward.attribute}.actions.${pickedAction.action}.visible`,
          before: prevVisible,
          after: true,
        },
      ]);
    }

    case "addAttributeBonus": {
      if (actor.type !== "character") return simpleResult(describeEventReward(reward));
      const current = getCharacterSystem(actor).attributes[reward.attribute].bonus ?? 0;
      const nextBonus = Math.min(2, current + reward.amount);
      await actor.update({
        [`system.attributes.${reward.attribute}.bonus`]: nextBonus,
      });
      return simpleResult(`+${reward.amount} bonus to ${reward.attributeLabel} rolls`, [
        {
          kind: "updateField",
          actorUuid: actor.uuid,
          path: `system.attributes.${reward.attribute}.bonus`,
          before: current,
          after: nextBonus,
        },
      ]);
    }

    case "replaceAttributeBonus": {
      if (actor.type !== "character") return simpleResult(describeEventReward(reward));
      const sys = getCharacterSystem(actor);
      const { maxNormalPips } = getActionCaps(sys.forceSensitive, sys.actualized);
      const attr = sys.attributes[reward.attribute];
      const prevBonus = attr.bonus ?? 0;
      const nextBonus = Math.max(0, prevBonus - 1);
      const currentPips = attr.actions[reward.action]?.pips ?? 0;
      const prevVisible = attr.actions[reward.action]?.visible === true;
      const nextPips = Math.min(maxNormalPips, currentPips + 1);
      await actor.update({
        [`system.attributes.${reward.attribute}.bonus`]: nextBonus,
        [`system.attributes.${reward.attribute}.actions.${reward.action}.pips`]: nextPips,
        [`system.attributes.${reward.attribute}.actions.${reward.action}.visible`]: true,
      });
      return simpleResult(
        `Replaced +1 ${reward.attributeLabel} bonus with 1 pip in ${reward.actionLabel}`,
        [
          {
            kind: "updateField",
            actorUuid: actor.uuid,
            path: `system.attributes.${reward.attribute}.bonus`,
            before: prevBonus,
            after: nextBonus,
          },
          {
            kind: "updateField",
            actorUuid: actor.uuid,
            path: `system.attributes.${reward.attribute}.actions.${reward.action}.pips`,
            before: currentPips,
            after: nextPips,
          },
          {
            kind: "updateField",
            actorUuid: actor.uuid,
            path: `system.attributes.${reward.attribute}.actions.${reward.action}.visible`,
            before: prevVisible,
            after: true,
          },
        ],
      );
    }

    case "revealAction": {
      if (actor.type !== "character") return simpleResult(describeEventReward(reward));
      const prevVisible =
        getCharacterSystem(actor).attributes[reward.attribute].actions[reward.action]?.visible === true;
      await actor.update({
        [`system.attributes.${reward.attribute}.actions.${reward.action}.visible`]: true,
      });
      return simpleResult(
        `Unlocked action ${reward.actionLabel} (${reward.attributeLabel}) at 0 pips`,
        [
          {
            kind: "updateField",
            actorUuid: actor.uuid,
            path: `system.attributes.${reward.attribute}.actions.${reward.action}.visible`,
            before: prevVisible,
            after: true,
          },
        ],
      );
    }

    case "contactStanding": {
      if (actor.type !== "character" && actor.type !== "crew") {
        return simpleResult(describeEventReward(reward));
      }
      const contacts =
        actor.type === "character"
          ? getCharacterSystem(actor).contacts
          : getCrewSystem(actor).contacts;
      const updated = contacts.map((c) => {
        if (c.actorUuid !== reward.actorUuid) return c;
        const next = Math.max(-1, Math.min(1, c.standing + reward.delta)) as -1 | 0 | 1;
        return { ...c, standing: next };
      });
      await actor.update({ "system.contacts": updated });
      return simpleResult(`Contact standing with ${reward.actorName}: +${reward.delta}`, [
        {
          kind: "updateField",
          actorUuid: actor.uuid,
          path: "system.contacts",
          before: contacts,
          after: updated,
        },
      ]);
    }

    case "addXp": {
      const adv = getAdvancementSystem(actor);
      const nextXp = adv.xp + reward.amount;
      await actor.update({ "system.levelUp.xp": nextXp });
      return simpleResult(`+${reward.amount} XP`, [
        {
          kind: "updateField",
          actorUuid: actor.uuid,
          path: "system.levelUp.xp",
          before: adv.xp,
          after: nextXp,
        },
      ]);
    }

    case "addStash": {
      if (actor.type !== "character") return simpleResult(describeEventReward(reward));
      const stash = getCharacterSystem(actor).stash;
      const nextStash = stash + reward.amount;
      await actor.update({ "system.stash": nextStash });
      return simpleResult(`+${reward.amount} Stash`, [
        {
          kind: "updateField",
          actorUuid: actor.uuid,
          path: "system.stash",
          before: stash,
          after: nextStash,
        },
      ]);
    }

    case "addCoin": {
      if (actor.type === "character") {
        const coin = getCharacterSystem(actor).coin;
        const nextCoin = coin + reward.amount;
        await actor.update({ "system.coin": nextCoin });
        return simpleResult(`+${reward.amount} Coin`, [
          {
            kind: "updateField",
            actorUuid: actor.uuid,
            path: "system.coin",
            before: coin,
            after: nextCoin,
          },
        ]);
      }
      if (actor.type === "crew") {
        const coin = getCrewSystem(actor).coin;
        const nextCoin = Math.min(4, coin + reward.amount);
        await actor.update({ "system.coin": nextCoin });
        return simpleResult(`+${reward.amount} Coin`, [
          {
            kind: "updateField",
            actorUuid: actor.uuid,
            path: "system.coin",
            before: coin,
            after: nextCoin,
          },
        ]);
      }
      return simpleResult(`+${reward.amount} Coin`);
    }

    case "addCrewMembersStash": {
      if (actor.type !== "crew") return simpleResult(describeEventReward(reward), [], false);
      const members = game.actors.contents.filter(
        (a) => a.type === "character" && matchesActorRef(getCharacterSystem(a).crewUuid, actor),
      );
      if (members.length === 0) return simpleResult("No crewmembers linked (+0 Stash)", [], false);
      if (game.user?.isGM !== true && members.some((pc) => !pc.isOwner)) {
        const updatedCount = await requestGrantCrewMembersResource(actor, "stash", reward.amount);
        if (updatedCount <= 0) {
          throw new Error("Active GM required to grant Stash to all crewmembers.");
        }
        return simpleResult(`+${reward.amount} Stash for ${updatedCount} crewmember(s)`, [], false);
      }
      for (const pc of members) {
        const prev = getCharacterSystem(pc).stash;
        const next = Math.max(0, Math.min(40, prev + reward.amount));
        await pc.update({ "system.stash": next });
        await recordSheetChange("coinStash", pc, `Stash: ${prev} → ${next}`, "system.stash", prev, next);
      }
      return simpleResult(`+${reward.amount} Stash for ${members.length} crewmember(s)`, [], false);
    }

    case "addCrewMembersXp": {
      if (actor.type !== "crew") return simpleResult(describeEventReward(reward), [], false);
      const members = game.actors.contents.filter(
        (a) => a.type === "character" && matchesActorRef(getCharacterSystem(a).crewUuid, actor),
      );
      if (members.length === 0) return simpleResult("No crewmembers linked (+0 XP)", [], false);
      if (game.user?.isGM !== true && members.some((pc) => !pc.isOwner)) {
        const updatedCount = await requestGrantCrewMembersResource(actor, "xp", reward.amount);
        if (updatedCount <= 0) {
          throw new Error("Active GM required to grant XP to all crewmembers.");
        }
        return simpleResult(`+${reward.amount} XP for ${updatedCount} crewmember(s)`, [], false);
      }
      for (const pc of members) {
        const prev = getAdvancementSystem(pc).xp;
        const next = prev + reward.amount;
        await pc.update({ "system.levelUp.xp": next });
        await recordSheetChange("xp", pc, `XP: ${prev} → ${next}`, "system.levelUp.xp", prev, next);
      }
      return simpleResult(`+${reward.amount} XP for ${members.length} crewmember(s)`, [], false);
    }

    case "clearTempted": {
      if (actor.type !== "character") return simpleResult(describeEventReward(reward));
      const prev = getCharacterSystem(actor).tempted;
      if (prev) {
        await actor.update({ "system.tempted": false });
        return simpleResult("Cleared Tempted", [
          {
            kind: "updateField",
            actorUuid: actor.uuid,
            path: "system.tempted",
            before: true,
            after: false,
          },
        ]);
      }
      return simpleResult("Tempted already clear");
    }

    case "startProject": {
      const created = await createCategorizedClock("project", actor, reward.clockName, {
        max: reward.max,
        completionEvent: reward.completionEvent,
        bypassPlayerRestriction: true,
      });
      return simpleResult(
        `Started ${reward.max}-clock project: ${reward.clockName}`,
        created?.uuid
          ? [{ kind: "createClock", actorUuid: actor.uuid, clockUuid: created.uuid }]
          : [],
        Boolean(created?.uuid),
      );
    }

    case "customText":
      return simpleResult(reward.text);

    case "noop": {
      const note = reward.noteInputName ? inputValues[reward.noteInputName]?.trim() : "";
      const base = reward.logMessage ?? "Confirmed";
      return simpleResult(note ? `${base}: ${note}` : base);
    }

    case "takeTrauma": {
      if (actor.type !== "character") return simpleResult(describeEventReward(reward));
      const condition =
        (reward.inputName ? inputValues[reward.inputName] : undefined)?.trim() ||
        reward.condition?.trim() ||
        "";
      if (!condition) {
        throw new Error("Please select or enter a Trauma condition.");
      }
      const charSys = getCharacterSystem(actor);
      const current = charSys.trauma.conditions;
      const prevStress = charSys.stress.value;
      const prevTempted = charSys.tempted;
      const alreadyHas = current.some((c) => c.toLowerCase() === condition.toLowerCase());
      const nextConditions = alreadyHas ? [...current] : [...current, condition];
      const updates: Record<string, unknown> = {
        "system.trauma.conditions": nextConditions,
        "system.stress.value": 0,
      };
      const ops: ChangeLogPatchOp[] = [
        {
          kind: "updateField",
          actorUuid: actor.uuid,
          path: "system.trauma.conditions",
          before: current,
          after: nextConditions,
        },
        {
          kind: "updateField",
          actorUuid: actor.uuid,
          path: "system.stress.value",
          before: prevStress,
          after: 0,
        },
      ];
      if (reward.exitTemptation) {
        updates["system.tempted"] = false;
        ops.push({
          kind: "updateField",
          actorUuid: actor.uuid,
          path: "system.tempted",
          before: prevTempted,
          after: false,
        });
      }
      await actor.update(updates);
      return {
        summary: `Gained Trauma: ${condition}`,
        ops,
        reversible: true,
        trauma: {
          actorName: actor.name,
          condition,
          totalTraumas: nextConditions.length,
          maxTrauma: charSys.trauma.max,
          allConditions: nextConditions,
          clearedStress: prevStress > 0,
          exitedTemptation: Boolean(reward.exitTemptation && prevTempted),
        },
      };
    }

    case "rexTenet": {
      if (actor.type !== "character") return simpleResult(describeEventReward(reward));
      const heritage =
        actor.items.get(reward.heritageItemId) ??
        actor.items.contents.find((i) => i.type === "heritage");
      if (!heritage) {
        throw new Error("Cannot ReX Tenet: no Heritage item embedded on character.");
      }
      const heritageSys = getHeritageSystem(heritage);
      const tenet = heritageSys.tenets[reward.tenetIndex];
      if (!tenet) {
        throw new Error(`Invalid Tenet index #${reward.tenetIndex + 1}.`);
      }

      const rawText = reward.textInputName ? inputValues[reward.textInputName]?.trim() : "";
      const nextText = rawText || tenet.current;
      const reclaimRaw = (reward.reclaimInputName ? inputValues[reward.reclaimInputName] : "") ?? "";
      const forcePipRaw = (reward.forcePipInputName ? inputValues[reward.forcePipInputName] : "") ?? "";
      if (!isForcePipActionValidForReclaim(forcePipRaw, reclaimRaw)) {
        throw new Error("+1 Force pip must be placed on an action in the reclaimed attribute.");
      }

      const charSys = getCharacterSystem(actor);
      const prevTempted = charSys.tempted;
      const prevStress = charSys.stress.value;
      const { pastVerb, status: nextStatus } = getTraditionActionVerb(heritageSys.alignment);
      const nextTenets = heritageSys.tenets.map((t, i) =>
        i === reward.tenetIndex ? { ...t, current: nextText, status: nextStatus } : t,
      );
      await heritage.update({ "system.tenets": nextTenets });

      const ops: ChangeLogPatchOp[] = [
        {
          kind: "updateField",
          actorUuid: actor.uuid,
          itemId: heritage.id,
          path: "system.tenets",
          before: heritageSys.tenets,
          after: nextTenets,
        },
        {
          kind: "updateField",
          actorUuid: actor.uuid,
          path: "system.tempted",
          before: prevTempted,
          after: false,
        },
        {
          kind: "updateField",
          actorUuid: actor.uuid,
          path: "system.stress.value",
          before: prevStress,
          after: 0,
        },
      ];

      const actorUpdates: Record<string, unknown> = {
        "system.tempted": false,
        "system.stress.value": 0,
      };

      let reclaimedAttribute: { readonly before: string; readonly after: string } | null = null;
      if (reclaimRaw && ATTRIBUTE_KEYS.includes(reclaimRaw as AttributeKey)) {
        const reclaimKey = reclaimRaw as AttributeKey;
        const prevAttrState = charSys.attributes[reclaimKey];
        const beforeLabel = getAttributeDisplayName(prevAttrState);
        const afterLabel = capitalizeLabel(reclaimKey);
        reclaimedAttribute = { before: beforeLabel, after: afterLabel };
        actorUpdates[`system.attributes.${reclaimKey}.reclaimed`] = true;
        ops.push({
          kind: "updateField",
          actorUuid: actor.uuid,
          path: `system.attributes.${reclaimKey}.reclaimed`,
          before: prevAttrState.reclaimed,
          after: true,
        });
      }

      let forcePip: {
        readonly actionLabel: string;
        readonly attributeLabel: string;
        readonly before: number;
        readonly after: number;
      } | null = null;
      if (forcePipRaw && forcePipRaw !== "none" && forcePipRaw.includes("::")) {
        const [attrPart, actPart] = forcePipRaw.split("::");
        if (attrPart && actPart && ATTRIBUTE_KEYS.includes(attrPart as AttributeKey)) {
          const attrKey = attrPart as AttributeKey;
          const curAct = charSys.attributes[attrKey].actions[actPart];
          const curForce = curAct?.forcePips ?? 0;
          const prevVisible = curAct?.visible === true;
          const cap = actor.derived?.actionCaps.maxForcePips ?? (charSys.actualized ? 2 : 1);
          if (curForce < cap) {
            const nextForce = curForce + 1;
            actorUpdates[`system.attributes.${attrKey}.actions.${actPart}.forcePips`] = nextForce;
            actorUpdates[`system.attributes.${attrKey}.actions.${actPart}.visible`] = true;
            ops.push(
              {
                kind: "updateField",
                actorUuid: actor.uuid,
                path: `system.attributes.${attrKey}.actions.${actPart}.forcePips`,
                before: curForce,
                after: nextForce,
              },
              {
                kind: "updateField",
                actorUuid: actor.uuid,
                path: `system.attributes.${attrKey}.actions.${actPart}.visible`,
                before: prevVisible,
                after: true,
              },
            );
            const attrDisplay =
              reclaimRaw === attrKey && reclaimedAttribute
                ? reclaimedAttribute.after
                : (actor.derived?.attributes[attrKey]?.displayName ?? capitalizeLabel(attrKey));
            forcePip = {
              actionLabel: capitalizeLabel(actPart),
              attributeLabel: attrDisplay,
              before: curForce,
              after: nextForce,
            };
          }
        }
      }

      await actor.update(actorUpdates);

      const unlockedActualization =
        nextTenets.length >= 3 &&
        nextTenets.every((t) => t.status !== "intact") &&
        !charSys.actualized;

      if (unlockedActualization) {
        const fulfilmentRef = heritageSys.fulfilmentAbility.trim();
        const fulfilmentDoc = fulfilmentRef ? await resolveWorldAnyItem(fulfilmentRef, "ability") : null;
        followUpsOut.push(
          buildFinalActualizationEventBlueprint({
            actorName: actor.name,
            heritageName: heritage.name,
            heritageItemId: heritage.id,
            fulfilmentAbilityRef: fulfilmentRef,
            fulfilmentAbilityName: fulfilmentDoc?.name ?? fulfilmentRef,
            fulfilmentAbilitySummary: fulfilmentDoc ? getAbilitySystem(fulfilmentDoc).summary : "",
          }),
        );
      }

      return {
        summary: `ReX'd Tenet #${reward.tenetIndex + 1}`,
        ops,
        reversible: true,
        breakTemptation: {
          actorName: actor.name,
          pastVerb,
          tenetNumber: reward.tenetIndex + 1,
          newTenetText: nextText,
          originalTenetText: tenet.original,
          reclaimedAttribute,
          forcePip,
          clearedTemptation: prevTempted || prevStress > 0,
          unlockedActualization,
        },
      };
    }

    case "actualize": {
      if (actor.type !== "character") return simpleResult(describeEventReward(reward));
      const charSys = getCharacterSystem(actor);
      const prevMaxStress = charSys.stress.max;
      const nextMaxStress = charSys.actualized
        ? prevMaxStress
        : prevMaxStress + ACTUALIZED_STRESS_BONUS;
      await actor.update({
        "system.actualized": true,
        "system.tempted": false,
        "system.stress.max": nextMaxStress,
      });

      const ops: ChangeLogPatchOp[] = [
        {
          kind: "updateField",
          actorUuid: actor.uuid,
          path: "system.actualized",
          before: charSys.actualized,
          after: true,
        },
        {
          kind: "updateField",
          actorUuid: actor.uuid,
          path: "system.tempted",
          before: charSys.tempted,
          after: false,
        },
        {
          kind: "updateField",
          actorUuid: actor.uuid,
          path: "system.stress.max",
          before: prevMaxStress,
          after: nextMaxStress,
        },
      ];

      const heritage =
        (reward.heritageItemId ? actor.items.get(reward.heritageItemId) : undefined) ??
        actor.items.contents.find((i) => i.type === "heritage");
      const ref =
        reward.fulfilmentAbilityRef?.trim() ||
        (heritage ? getHeritageSystem(heritage).fulfilmentAbility.trim() : "");
      let targetName: string | undefined;
      if (ref) {
        const abDoc = await resolveWorldAnyItem(ref, "ability");
        targetName = abDoc?.name ?? (reward.fulfilmentAbilityName?.trim() || ref);
        const alreadyOwned = actor.items.contents.some(
          (i) => i.type === "ability" && i.name.trim().toLowerCase() === targetName!.toLowerCase(),
        );
        if (abDoc && !alreadyOwned) {
          const abData = abDoc.toObject();
          const created = await actor.createEmbeddedDocuments("Item", [abData]);
          const createdId = created?.[0]?.id;
          if (createdId) {
            ops.push({
              kind: "createEmbeddedItem",
              actorUuid: actor.uuid,
              itemId: createdId,
              itemData: abData,
            });
          }
        }
      }
      return {
        summary: targetName ? `Fully Actualized (+${targetName})` : "Fully Actualized",
        ops,
        reversible: true,
        actualize: {
          actorName: actor.name,
          ...(heritage ? { heritageName: heritage.name } : {}),
          ...(targetName ? { fulfilmentAbilityName: targetName } : {}),
          ...(!charSys.actualized ? { stressBonus: ACTUALIZED_STRESS_BONUS } : {}),
        },
      };
    }

    case "unlockUpgrade": {
      const targetDoc = await resolveTargetActorDoc(actor, reward.targetActorUuid, true);
      const item =
        targetDoc.items.get(reward.itemId) ??
        targetDoc.items.contents.find(
          (i) => i.type === "upgrade" && i.name.trim().toLowerCase() === reward.itemName.trim().toLowerCase(),
        );
      if (!item || item.type !== "upgrade") {
        throw new Error(`Upgrade "${reward.itemName}" not found on ${targetDoc.name}.`);
      }
      const ops: ChangeLogPatchOp[] = [];
      let reversible = true;
      if (targetDoc.isOwner || game.user?.isGM === true) {
        const prevUnlocked = getUpgradeSystem(item).unlocked;
        await item.update({ "system.unlocked": true });
        ops.push({
          kind: "updateField",
          actorUuid: targetDoc.uuid,
          itemId: item.id,
          path: "system.unlocked",
          before: prevUnlocked,
          after: true,
        });
      } else if (targetDoc.type === "zone") {
        const crewOwner = resolveCrewOwnerForZone(actor, targetDoc);
        if (
          !crewOwner ||
          !(await requestZoneUpgradeEventUpdate(crewOwner, targetDoc, {
            mode: "unlock",
            itemId: item.id,
            itemName: item.name,
          }))
        ) {
          throw new Error(`Active GM required to unlock Zone Upgrade on ${targetDoc.name}.`);
        }
        reversible = false;
      }
      const upgSys = getUpgradeSystem(item);
      if (
        reward.triggerOptionsEvent !== false &&
        upgSys.options.length >= 2 &&
        upgSys.selectedOption < 0
      ) {
        followUpsOut.push(
          buildUpgradeOptionsEventBlueprint({
            targetActorUuid: targetDoc.uuid,
            upgradeItemId: item.id,
            upgradeName: item.name,
            options: upgSys.options,
          }),
        );
      }
      return simpleResult(`Unlocked Upgrade: ${item.name}`, ops, reversible);
    }

    case "selectUpgradeOption": {
      const targetDoc = await resolveTargetActorDoc(actor, reward.targetActorUuid, true);
      const item = targetDoc.items.get(reward.itemId);
      if (!item || item.type !== "upgrade") {
        throw new Error(`Upgrade "${reward.itemName}" not found on ${targetDoc.name}.`);
      }
      const ops: ChangeLogPatchOp[] = [];
      let reversible = true;
      if (targetDoc.isOwner || game.user?.isGM === true) {
        const prevSys = getUpgradeSystem(item);
        await item.update({
          "system.unlocked": true,
          "system.selectedOption": reward.optionIndex,
        });
        ops.push(
          {
            kind: "updateField",
            actorUuid: targetDoc.uuid,
            itemId: item.id,
            path: "system.unlocked",
            before: prevSys.unlocked,
            after: true,
          },
          {
            kind: "updateField",
            actorUuid: targetDoc.uuid,
            itemId: item.id,
            path: "system.selectedOption",
            before: prevSys.selectedOption,
            after: reward.optionIndex,
          },
        );
      } else if (targetDoc.type === "zone") {
        const crewOwner = resolveCrewOwnerForZone(actor, targetDoc);
        if (
          !crewOwner ||
          !(await requestZoneUpgradeEventUpdate(crewOwner, targetDoc, {
            mode: "selectOption",
            itemId: item.id,
            itemName: item.name,
            optionIndex: reward.optionIndex,
          }))
        ) {
          throw new Error(`Active GM required to select Zone Upgrade option on ${targetDoc.name}.`);
        }
        reversible = false;
      }
      return simpleResult(`${item.name}: selected ${reward.optionLabel}`, ops, reversible);
    }

    case "unlockUpgradeImprovement": {
      const targetDoc = await resolveTargetActorDoc(actor, reward.targetActorUuid, true);
      const item = targetDoc.items.get(reward.itemId);
      if (!item || item.type !== "upgrade") {
        throw new Error(`Upgrade "${reward.itemName}" not found on ${targetDoc.name}.`);
      }
      const improvements = getUpgradeSystem(item).improvements;
      const tier = improvements[reward.tierIndex];
      if (!tier) {
        throw new Error(`Improvement Tier ${reward.tierIndex + 1} not found on ${item.name}.`);
      }
      const resolvedOption =
        reward.selectedOption !== undefined
          ? reward.selectedOption
          : tier.options.length === 1 && tier.selectedOption < 0
            ? 0
            : undefined;
      const ops: ChangeLogPatchOp[] = [];
      let reversible = true;
      if (targetDoc.isOwner || game.user?.isGM === true) {
        const updated = improvements.map((t, idx) =>
          idx === reward.tierIndex
            ? {
                ...t,
                unlocked: true,
                ...(resolvedOption !== undefined ? { selectedOption: resolvedOption } : {}),
              }
            : t,
        );
        await item.update({ "system.improvements": updated });
        ops.push({
          kind: "updateField",
          actorUuid: targetDoc.uuid,
          itemId: item.id,
          path: "system.improvements",
          before: improvements,
          after: updated,
        });
      } else if (targetDoc.type === "zone") {
        const crewOwner = resolveCrewOwnerForZone(actor, targetDoc);
        if (
          !crewOwner ||
          !(await requestZoneUpgradeEventUpdate(crewOwner, targetDoc, {
            mode: "unlockImprovement",
            itemId: item.id,
            itemName: item.name,
            tierIndex: reward.tierIndex,
            ...(resolvedOption !== undefined ? { selectedOption: resolvedOption } : {}),
          }))
        ) {
          throw new Error(`Active GM required to unlock Zone Improvement on ${targetDoc.name}.`);
        }
        reversible = false;
      }
      if (
        reward.selectedOption === undefined &&
        reward.triggerOptionsEvent !== false &&
        tier.options.length >= 2
      ) {
        followUpsOut.push(
          buildUpgradeOptionsEventBlueprint({
            targetActorUuid: targetDoc.uuid,
            upgradeItemId: item.id,
            upgradeName: item.name,
            options: tier.options,
            tierIndex: reward.tierIndex,
          }),
        );
      }
      return simpleResult(`Unlocked Tier ${reward.tierIndex + 1} on ${item.name}`, ops, reversible);
    }

    case "applyClassSetup": {
      if (actor.type !== "character") return simpleResult(describeEventReward(reward), [], false);
      const classDoc = await resolveWorldAnyItem(reward.classItemUuid, "class");
      if (!classDoc) {
        throw new Error(`Class "${reward.classItemName}" could not be found.`);
      }
      const abilityRef = reward.abilityInputName
        ? (inputValues[reward.abilityInputName]?.trim() || null)
        : null;
      await completeClassDropSetup(actor, classDoc, reward.kitIndex, abilityRef);
      return simpleResult(`Completed Class Setup: ${classDoc.name}`, [], false);
    }

    case "applyHeritageSetup": {
      if (actor.type !== "character") return simpleResult(describeEventReward(reward), [], false);
      const heritageDoc = await resolveWorldAnyItem(reward.heritageItemUuid, "heritage");
      if (!heritageDoc) {
        throw new Error(`Heritage "${reward.heritageItemName}" could not be found.`);
      }
      await completeHeritageDropSetup(actor, heritageDoc, reward.powerRef || null);
      return simpleResult(`Completed Heritage Setup: ${heritageDoc.name}`, [], false);
    }

    case "adjustZoneHeat": {
      const { crewDoc, zoneDoc } = resolveLinkedCrewAndZone(actor);
      if (!zoneDoc || !crewDoc) {
        return simpleResult(`No active Zone linked (+${reward.delta} Heat pending)`, [], false);
      }
      const prev = getZoneSystem(zoneDoc).heat;
      const next = Math.max(0, Math.min(ZONE_MAX_HEAT, prev + reward.delta));
      if (zoneDoc.isOwner || game.user?.isGM === true) {
        const zoneUpdates: Record<string, unknown> = { "system.heat": next };
        if (next >= ZONE_MAX_HEAT && !getZoneSystem(zoneDoc).known) {
          zoneUpdates["system.known"] = true;
        }
        await zoneDoc.update(zoneUpdates);
      } else {
        const ok = await requestZoneStateUpdate(crewDoc, zoneDoc, "heat", next);
        if (!ok) {
          throw new Error(`Active GM required to adjust Heat on ${zoneDoc.name}.`);
        }
      }
      return simpleResult(`${zoneDoc.name} Heat: ${prev} → ${next}`, [], false);
    }

    case "bigSpender": {
      if (actor.type === "character") {
        const prevCoin = getCharacterSystem(actor).coin;
        if (prevCoin >= 1) {
          const nextCoin = prevCoin - 1;
          await actor.update({ "system.coin": nextCoin });
          await recordSheetChange("coinStash", actor, `Coin: ${prevCoin} → ${nextCoin}`, "system.coin", prevCoin, nextCoin);
          return simpleResult(`Spent 1 Coin (${prevCoin} → ${nextCoin})`, [], false);
        }
      }
      const clockRefs =
        actor.type === "character"
          ? getCharacterSystem(actor).clocks
          : actor.type === "crew"
            ? getCrewSystem(actor).clocks
            : [];
      let debtClock = clockRefs
        .map((ref) =>
          game.actors.contents.find((a) => a.type === "clock" && matchesActorRef(ref, a)),
        )
        .find((c): c is Actor => Boolean(c && c.name.trim().toLowerCase() === "in debt"));
      if (!debtClock) {
        debtClock =
          (await createCategorizedClock("other", actor, "In Debt", {
            max: 8,
            description:
              "Reversing the clock costs 1 Coin per tick. If it fills, face some real trouble.",
            bypassPlayerRestriction: true,
          })) ?? undefined;
      }
      if (!debtClock) {
        return simpleResult("Big Spender: start an 8-clock 'In Debt' at +2 ticks", [], false);
      }
      await requestAdvanceClock(debtClock, 2);
      return simpleResult(`No Coin — ${debtClock.name}: +2 ticks`, [], false);
    }

    case "loseDowntimeAction": {
      if (actor.type !== "character") return simpleResult(describeEventReward(reward));
      const prev = getCharacterSystem(actor).downtime.actionsTaken;
      const next = Math.max(0, prev + reward.amount);
      await actor.update({ "system.downtime.actionsTaken": next });
      return simpleResult(
        `Lost ${reward.amount} Downtime action${reward.amount === 1 ? "" : "s"} (${prev} → ${next} taken)`,
        [
          {
            kind: "updateField",
            actorUuid: actor.uuid,
            path: "system.downtime.actionsTaken",
            before: prev,
            after: next,
          },
        ],
      );
    }

    case "adjustFactionStatus": {
      const rawFaction =
        (reward.factionInputName ? inputValues[reward.factionInputName] : undefined)?.trim() ||
        reward.factionUuid?.trim() ||
        "";
      const factionDoc = rawFaction
        ? game.actors.contents.find((a) => a.type === "faction" && matchesActorRef(rawFaction, a))
        : undefined;
      const { crewDoc } = resolveLinkedCrewAndZone(actor);
      if (!factionDoc || !crewDoc) {
        return simpleResult(
          `Faction status ${reward.delta >= 0 ? "+" : ""}${reward.delta} (choose Faction manually)`,
          [],
          false,
        );
      }
      const existing = getCrewSystem(crewDoc).relations.find((r) =>
        matchesActorRef(r.actorUuid, factionDoc),
      );
      const prevStatus = existing?.status ?? 0;
      const nextStatus = Math.max(-3, Math.min(3, prevStatus + reward.delta));
      if (crewDoc.isOwner && factionDoc.isOwner) {
        const crewUpsert = upsertFactionRelation(getCrewSystem(crewDoc).relations, factionDoc, nextStatus);
        const facUpsert = upsertFactionRelation(getFactionSystem(factionDoc).relations, crewDoc, nextStatus);
        if (crewUpsert.changed) await crewDoc.update({ "system.relations": crewUpsert.relations });
        if (facUpsert.changed) await factionDoc.update({ "system.relations": facUpsert.relations });
      } else {
        await setSymmetricFactionRelation(crewDoc, factionDoc, nextStatus);
      }
      return simpleResult(`${factionDoc.name} Status: ${prevStatus} → ${nextStatus}`, [], false);
    }

    case "openEntanglements": {
      const { crewDoc, zoneDoc } = resolveLinkedCrewAndZone(actor);
      if (!crewDoc || !zoneDoc) {
        return simpleResult("Face an Entanglement (link Crew & active Zone first)", [], false);
      }
      await openEntanglementsForCrewZone(crewDoc as DisjunctusActor, zoneDoc as DisjunctusActor);
      return simpleResult(`Opened Entanglements (${crewDoc.name} in ${zoneDoc.name})`, [], false);
    }

    case "randomOverindulge": {
      const idx = Math.floor(Math.random() * DEEP_CUTS_OVERINDULGE_CHOICES.length);
      const picked = DEEP_CUTS_OVERINDULGE_CHOICES[idx] ?? DEEP_CUTS_OVERINDULGE_CHOICES[0]!;
      const resolvedReward =
        picked.reward.kind === "adjustFactionStatus" && reward.factionInputName
          ? { ...picked.reward, factionInputName: reward.factionInputName }
          : picked.reward;
      const outcome = await executeSingleReward(actor, resolvedReward, inputValues, followUpsOut);
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `<p><strong>${escapeHtml(actor.name)} Overindulged (Random → ${escapeHtml(picked.title)}):</strong> ${escapeHtml(picked.desc)} <em>(${escapeHtml(outcome.summary)})</em></p>`,
      });
      return simpleResult(`Random → ${picked.title}: ${outcome.summary}`, [], false);
    }
  }
}

/**
 * Selection payload for a single chosen option inside an EventWindow.
 */
export interface EventOptionSelection {
  readonly optionId: string;
  readonly inputValues?: Readonly<Record<string, string>>;
}

function resolveEventLogCategory(
  target: DisjunctusActor,
  event: PendingEvent,
  rewards: readonly EventReward[],
): LogCategory {
  if (target.type === "crew") return "crew";
  if (
    rewards.some(
      (r) =>
        r.kind === "unlockUpgrade" ||
        r.kind === "selectUpgradeOption" ||
        r.kind === "unlockUpgradeImprovement",
    )
  ) {
    return "crew";
  }
  if (
    rewards.some(
      (r) => r.kind === "takeTrauma" || r.kind === "rexTenet" || r.kind === "actualize",
    ) ||
    event.title.toLowerCase().includes("temptation")
  ) {
    return "stress";
  }
  if (
    event.title.toLowerCase().includes("overindulge") ||
    rewards.some((r) => r.kind === "clearTempted")
  ) {
    return "downtime";
  }
  return "xp";
}

/**
 * Apply one or more selected Event options (automatically including any `alwaysSelected`
 * options and legacy `bonusGrants`), validate pick counts and Crew routing upfront,
 * remove the event from the queue (decrementing `pendingDraws` for level-ups),
 * prepend chained follow-up events, clean up any triggering clock, and post a chat note.
 *
 * @param target - Recipient `character`/`crew` Actor, or `"gm"` for the GM inbox.
 * @param eventId - Target event ID.
 * @param selections - Chosen selectable (and/or `alwaysSelected`) option IDs + per-card input values.
 * @returns `true` if applied, `false` if missing, invalid selection count, or failed.
 */
export async function applyEventOptions(
  target: DisjunctusActor | "gm",
  eventId: string,
  selections: readonly EventOptionSelection[],
): Promise<boolean> {
  const queue = target === "gm" ? getGmPendingEvents() : getActorPendingEvents(target);
  const event = queue.find((e) => e.id === eventId);
  if (!event) return false;

  const inputMap = new Map<string, Readonly<Record<string, string>>>();
  const explicitOptionIds: string[] = [];
  for (const sel of selections) {
    if (!inputMap.has(sel.optionId)) {
      inputMap.set(sel.optionId, sel.inputValues ?? {});
      explicitOptionIds.push(sel.optionId);
    }
  }

  const selectableAvailable = event.options.filter((o) => !o.alwaysSelected && !o.disabled);
  const alwaysOptions = event.options.filter((o) => o.alwaysSelected && !o.disabled);

  const chosenSelectable: EventOption[] = [];
  for (const id of explicitOptionIds) {
    const opt = event.options.find((o) => o.id === id);
    if (!opt || opt.disabled) return false;
    if (!opt.alwaysSelected && !chosenSelectable.some((c) => c.id === opt.id)) {
      chosenSelectable.push(opt);
    }
  }

  const requiredPicks =
    selectableAvailable.length > 0
      ? Math.min(Math.max(1, event.pickCount ?? 1), selectableAvailable.length)
      : 0;

  if (chosenSelectable.length !== requiredPicks) {
    ui.notifications.warn(`Please select ${requiredPicks} option(s) before confirming.`);
    return false;
  }
  if (requiredPicks === 0 && alwaysOptions.length === 0) return false;

  const optionsToApply: EventOption[] = [...alwaysOptions, ...chosenSelectable];
  const bonusGrants: EventReward[] = [...(event.bonusGrants ?? [])];

  if (target === "gm") {
    const bonusEffects = bonusGrants.map(describeEventReward);
    const cards: PublicLogCardChoice[] = optionsToApply.map((opt) => ({
      title: opt.title,
      ...(opt.subtitle ? { subtitle: opt.subtitle } : {}),
      ...(opt.badge ? { badge: opt.badge } : {}),
      ...(opt.alwaysSelected ? { isBonus: true } : {}),
      effects: opt.rewards.map(describeEventReward),
    }));
    const summaries: string[] = [
      ...bonusEffects,
      ...cards.flatMap((c) => c.effects),
    ];
    let nextGmQueue = removePendingEvent(queue, eventId);
    const followUps: EventBlueprint[] = [];
    for (const opt of optionsToApply) {
      if (opt.followUpEvent) followUps.push(opt.followUpEvent);
    }
    for (let i = followUps.length - 1; i >= 0; i -= 1) {
      const followEv = normalizePendingEvent({
        ...followUps[i],
        id: makeEventId("evt"),
        kind: "ad-hoc",
        createdAt: Date.now(),
      });
      if (followEv) nextGmQueue = prependPendingEvent(nextGmQueue, followEv);
    }
    await setGmPendingEvents(nextGmQueue);
    if (event.deleteSourceClock && event.sourceClockUuid) {
      await cleanupTriggeringClock(event.sourceClockUuid, null);
    }
    if (event.kind === "clock-complete") {
      await postPublicDisplayLog(null, {
        kind: "clockComplete",
        actorName: "GM",
        clockName: event.sourceLabel?.trim() || event.title,
        eventTitle: event.title,
        cards,
        ...(bonusEffects.length > 0 ? { bonusEffects } : {}),
      });
      return true;
    }
    const chosenTitles = optionsToApply.map((o) => o.title).join(", ");
    await ChatMessage.create({
      content: `<p><strong>GM Event (${escapeHtml(event.title)}):</strong> ${escapeHtml(chosenTitles)}${summaries.length > 0 ? ` — ${escapeHtml(summaries.join("; "))}` : ""}</p>`,
    });
    return true;
  }

  const allRewards: EventReward[] = [
    ...bonusGrants,
    ...optionsToApply.flatMap((o) => o.rewards),
  ];

  const prevPendingEvents = foundry.utils.duplicate(getActorPendingEvents(target));
  const prevPendingDraws = getAdvancementSystem(target).pendingDraws;
  const followUpBlueprints: EventBlueprint[] = [];
  const summaries: string[] = [];
  const bonusEffects: string[] = [];
  const cards: PublicLogCardChoice[] = [];
  const allOps: ChangeLogPatchOp[] = [];
  let allReversible = true;
  let breakTemptationMeta: RewardExecutionResult["breakTemptation"];
  let traumaMeta: RewardExecutionResult["trauma"];
  let actualizeMeta: RewardExecutionResult["actualize"];

  try {
    // Pre-validate cross-actor permissions & GM delegation availability before mutating anything.
    for (const reward of allRewards) {
      if (reward.kind === "addAbility" && target.type === "character") {
        const worldDoc = await resolveWorldItemByUuidOrName(
          reward.itemUuid,
          reward.itemName,
          "ability",
        );
        const isCrewAbility =
          reward.crewAbility === true ||
          (worldDoc ? getAbilitySystem(worldDoc).crewAbility : false);
        if (!isCrewAbility) continue;
        const crewUuid = getCharacterSystem(target).crewUuid;
        const crew = crewUuid
          ? game.actors.contents.find((a) => a.type === "crew" && matchesActorRef(crewUuid, a))
          : undefined;
        if (!crew) {
          throw new Error(
            `Cannot grant Crew Ability "${reward.itemName}" to ${target.name}: no Crew is linked.`,
          );
        }
        if (getClientCrossActorEditState(crew) === "gm-offline" && game.user?.isGM !== true) {
          throw new Error(
            `Cannot add Crew Ability "${reward.itemName}" to ${crew.name}: an active GM must be online.`,
          );
        }
      } else if (
        (reward.kind === "addCrewMembersXp" || reward.kind === "addCrewMembersStash") &&
        target.type === "crew" &&
        game.user?.isGM !== true
      ) {
        const members = game.actors.contents.filter(
          (a) => a.type === "character" && matchesActorRef(getCharacterSystem(a).crewUuid, target),
        );
        if (members.some((pc) => getClientCrossActorEditState(pc) === "gm-offline")) {
          throw new Error("An active GM must be online to update all crewmembers.");
        }
      } else if (
        (reward.kind === "unlockUpgrade" ||
          reward.kind === "selectUpgradeOption" ||
          reward.kind === "unlockUpgradeImprovement" ||
          reward.kind === "unlockEnhancement") &&
        reward.targetActorUuid &&
        game.user?.isGM !== true
      ) {
        const resolvedTarget = await resolveTargetActorDoc(target, reward.targetActorUuid, true);
        if (
          resolvedTarget.type === "zone" &&
          !resolvedTarget.isOwner &&
          !resolveCrewOwnerForZone(target, resolvedTarget)
        ) {
          throw new Error(`Permission required on "${resolvedTarget.name}" to apply Event reward.`);
        }
      } else if (reward.kind === "adjustZoneHeat" && game.user?.isGM !== true) {
        const { crewDoc, zoneDoc } = resolveLinkedCrewAndZone(target);
        if (zoneDoc && crewDoc && getClientCrossActorEditState(zoneDoc) === "gm-offline") {
          throw new Error(`An active GM must be online to update Heat on ${zoneDoc.name}.`);
        }
      } else if (reward.kind === "adjustFactionStatus" && game.user?.isGM !== true) {
        const { crewDoc } = resolveLinkedCrewAndZone(target);
        if (crewDoc && getClientCrossActorEditState({ isOwner: crewDoc.isOwner }) === "gm-offline") {
          throw new Error("An active GM must be online to adjust Faction status.");
        }
      }
    }

    const recordRewardOutcome = (res: RewardExecutionResult, sink: string[]): void => {
      summaries.push(res.summary);
      sink.push(res.summary);
      allOps.push(...res.ops);
      if (!res.reversible) allReversible = false;
      if (res.breakTemptation) breakTemptationMeta = res.breakTemptation;
      if (res.trauma) traumaMeta = res.trauma;
      if (res.actualize) actualizeMeta = res.actualize;
    };

    for (const reward of bonusGrants) {
      const res = await executeSingleReward(target, reward, {}, followUpBlueprints);
      recordRewardOutcome(res, bonusEffects);
    }
    for (const opt of optionsToApply) {
      const optInputs = inputMap.get(opt.id) ?? {};
      const cardEffects: string[] = [];
      for (const reward of opt.rewards) {
        const res = await executeSingleReward(target, reward, optInputs, followUpBlueprints);
        recordRewardOutcome(res, cardEffects);
      }
      cards.push({
        title: opt.title,
        ...(opt.subtitle ? { subtitle: opt.subtitle } : {}),
        ...(opt.badge ? { badge: opt.badge } : {}),
        ...(opt.alwaysSelected ? { isBonus: true } : {}),
        effects: cardEffects,
      });
      if (opt.followUpEvent) {
        followUpBlueprints.push(opt.followUpEvent);
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to apply Event reward.";
    ui.notifications.error(message);
    return false;
  }

  let nextQueue = removePendingEvent(getActorPendingEvents(target), eventId);
  for (let i = followUpBlueprints.length - 1; i >= 0; i -= 1) {
    const followEv = normalizePendingEvent({
      ...followUpBlueprints[i],
      id: makeEventId("evt"),
      kind: "ad-hoc",
      createdAt: Date.now(),
      targetActorUuid: target.uuid,
    });
    if (followEv) {
      nextQueue = prependPendingEvent(nextQueue, followEv);
    }
  }

  const updates: Record<string, unknown> = {
    "system.pendingEvents": nextQueue,
  };
  allOps.push({
    kind: "updateField",
    actorUuid: target.uuid,
    path: "system.pendingEvents",
    before: prevPendingEvents,
    after: nextQueue,
  });
  if (event.kind === "level-up") {
    if (prevPendingDraws > 0) {
      const nextDraws = prevPendingDraws - 1;
      updates["system.levelUp.pendingDraws"] = nextDraws;
      allOps.push({
        kind: "updateField",
        actorUuid: target.uuid,
        path: "system.levelUp.pendingDraws",
        before: prevPendingDraws,
        after: nextDraws,
      });
    }
  }
  await target.update(updates);

  if (event.deleteSourceClock && event.sourceClockUuid) {
    await cleanupTriggeringClock(event.sourceClockUuid, target);
  }

  let publicLog: PublicLogPayload | undefined;
  if (event.kind === "clock-complete") {
    publicLog = {
      kind: "clockComplete",
      actorName: target.name,
      clockName: event.sourceLabel?.trim() || event.title,
      eventTitle: event.title,
      cards,
      ...(bonusEffects.length > 0 ? { bonusEffects } : {}),
    };
  } else if (event.kind === "level-up") {
    publicLog = {
      kind: "levelUp",
      actorName: target.name,
      title: event.title,
      isCrew: target.type === "crew",
      cards,
      ...(bonusEffects.length > 0 ? { bonusEffects } : {}),
    };
  } else if (breakTemptationMeta) {
    publicLog = { kind: "breakTemptation", ...breakTemptationMeta };
  } else if (traumaMeta) {
    publicLog = { kind: "trauma", ...traumaMeta };
  } else if (actualizeMeta) {
    publicLog = { kind: "actualize", ...actualizeMeta };
  }

  const chosenTitles = optionsToApply.map((o) => o.title).join(", ");
  const note = `${event.title} → ${chosenTitles}${summaries.length > 0 ? ` (${summaries.join("; ")})` : ""}`;
  const logCategory = resolveEventLogCategory(target, event, allRewards);
  const logOpts = publicLog ? { publicLog } : undefined;
  if (allReversible && allOps.length > 0) {
    await recordCompoundSheetChange(logCategory, target, note, allOps, logOpts);
  } else {
    await recordLogNote(logCategory, target, note, logOpts);
  }
  return true;
}

/**
 * Apply a single selected option (plus any `alwaysSelected` / `bonusGrants`) of a `PendingEvent`.
 *
 * @param target - Recipient `character`/`crew` Actor, or `"gm"` for the GM inbox.
 * @param eventId - Target event ID.
 * @param optionId - Chosen `EventOption.id`.
 * @param inputValuesOrActionKey - Card input map `{ fieldName: value }` (or legacy single `chosenActionKey`).
 * @returns `true` if applied, `false` if missing, invalid input, or disabled.
 */
export async function applyEventOption(
  target: DisjunctusActor | "gm",
  eventId: string,
  optionId: string,
  inputValuesOrActionKey?: Readonly<Record<string, string>> | string,
): Promise<boolean> {
  const inputValues: Record<string, string> =
    typeof inputValuesOrActionKey === "string"
      ? inputValuesOrActionKey
        ? { actionKey: inputValuesOrActionKey }
        : {}
      : { ...(inputValuesOrActionKey ?? {}) };

  return applyEventOptions(target, eventId, [{ optionId, inputValues }]);
}

async function unlinkClockFromActor(
  actor: Actor,
  clock: { readonly uuid: string; readonly id: string },
): Promise<void> {
  const clocks = Array.isArray((actor.system as { clocks?: unknown }).clocks)
    ? ((actor.system as { clocks: unknown[] }).clocks.filter((c): c is string => typeof c === "string"))
    : null;
  if (!clocks) return;
  const filtered = clocks.filter((ref) => !matchesActorRef(ref, clock));
  if (filtered.length !== clocks.length && (actor.isOwner || game.user?.isGM === true)) {
    await actor.update({ "system.clocks": filtered });
  }
}

/**
 * Unlink a completed or deleted Clock UUID from all Actors and delete the Clock Document
 * (or delegate deletion to the active GM via `DELETE_TRIGGERING_CLOCK_QUERY`).
 *
 * @param clockUuid - Target `clock` Actor UUID.
 * @param preferredActor - Optional preferred Character/Crew Actor to unlink immediately.
 */
export async function cleanupTriggeringClock(
  clockUuid: string,
  preferredActor: DisjunctusActor | null,
): Promise<void> {
  const found =
    game.actors.contents.find((a) => a.type === "clock" && matchesActorRef(clockUuid, a)) ??
    (await fromUuid(clockUuid));
  const clock = found && "items" in found && found.type === "clock" ? found : null;
  const fallbackRef = { uuid: clockUuid, id: clockUuid.split(".").pop() ?? clockUuid };

  if (!clock) {
    if (preferredActor) {
      await unlinkClockFromActor(preferredActor, fallbackRef);
    }
    return;
  }

  if (clock.isOwner || game.user?.isGM === true) {
    if (preferredActor) {
      await unlinkClockFromActor(preferredActor, clock);
    }
    for (const owner of game.actors.contents) {
      if (owner.type === "clock") continue;
      await unlinkClockFromActor(owner, clock);
    }
    if (typeof clock.delete === "function") {
      await clock.delete();
    }
    return;
  }

  // Dispatch GM deletion BEFORE unlinking locally so handleDeleteTriggeringClockQuery
  // can verify caller ownership through the Actor -> Clock link.
  const deleted = await dispatchGmQuery<boolean>(DELETE_TRIGGERING_CLOCK_QUERY, {
    clockUuid: clock.uuid,
  });
  if (!deleted && preferredActor) {
    await unlinkClockFromActor(preferredActor, clock);
  }
}

/**
 * Dismiss (remove without applying) a `PendingEvent` from an Actor or GM inbox.
 *
 * @param target - Recipient Actor or `"gm"`.
 * @param eventId - Event ID to remove.
 */
export async function dismissPendingEvent(
  target: DisjunctusActor | "gm",
  eventId: string,
): Promise<void> {
  if (target === "gm") {
    await setGmPendingEvents(removePendingEvent(getGmPendingEvents(), eventId));
    return;
  }
  const next = removePendingEvent(getActorPendingEvents(target), eventId);
  await target.update({ "system.pendingEvents": next });
}

function getNonGmOwnerIds(actor: Actor): string[] {
  const ownership = actor.ownership ?? {};
  const ids: string[] = [];
  for (const [userId, level] of Object.entries(ownership)) {
    if (userId === "default" || level < 3) continue;
    const userDoc =
      game.users?.get?.(userId) ??
      game.users?.contents?.find((u) => u.id === userId);
    if (userDoc?.isGM) continue;
    ids.push(userId);
  }
  return ids;
}

/**
 * Resolve the recipient of a completed Clock's `completionEvent` and queue the event
 * (or delegate via `DISPATCH_CLOCK_EVENT_QUERY` if this client lacks permission on the target).
 *
 * @param clockActor - Completed `clock` Actor.
 * @param triggeringUserId - Foundry User ID that performed the completing tick, if known.
 */
export async function handleClockCompleted(
  clockActor: Actor,
  triggeringUserId?: string,
): Promise<void> {
  if (clockActor.type !== "clock") return;
  const sys = getClockSystem(clockActor);
  const blueprint: EventBlueprint | null = normalizeEventBlueprint(sys.completionEvent);
  if (!blueprint) return;

  const linkedOwners: Array<{
    readonly actorUuid: string;
    readonly actorType: "character" | "crew";
    readonly ownerUserIds: readonly string[];
  }> = [];

  for (const candidate of game.actors.contents) {
    if (candidate.type !== "character" && candidate.type !== "crew") continue;
    const clocks =
      candidate.type === "character"
        ? getCharacterSystem(candidate).clocks
        : getCrewSystem(candidate).clocks;
    if (clocks.some((ref) => matchesActorRef(ref, clockActor))) {
      linkedOwners.push({
        actorUuid: candidate.uuid,
        actorType: candidate.type,
        ownerUserIds: getNonGmOwnerIds(candidate),
      });
    }
  }

  const uid = triggeringUserId ?? game.user?.id;
  const recipient = resolveClockCompletionRecipient({
    linkedOwners,
    ...(uid ? { triggeringUserId: uid } : {}),
  });

  const shouldDeleteClock = Boolean(sys.deleteOnComplete || blueprint.deleteSourceClock);

  if (recipient.target === "gm") {
    if (game.user?.isGM) {
      const event = normalizePendingEvent({
        ...blueprint,
        id: makeEventId("clk"),
        kind: "clock-complete",
        createdAt: Date.now(),
        sourceLabel: blueprint.sourceLabel ?? clockActor.name,
        sourceClockUuid: clockActor.uuid,
        ...(shouldDeleteClock ? { deleteSourceClock: true } : {}),
      });
      if (event) {
        await pushPendingEventToGm(event);
        ui.notifications.info(`Clock completed: "${clockActor.name}" queued a GM Event.`);
      }
      return;
    }
    await dispatchGmQuery(DISPATCH_CLOCK_EVENT_QUERY, { clockUuid: clockActor.uuid });
    return;
  }

  const targetActor = game.actors.contents.find((a) => a.uuid === recipient.actorUuid);
  if (!targetActor) return;
  if (!targetActor.isOwner && game.user?.isGM !== true) {
    await dispatchGmQuery(DISPATCH_CLOCK_EVENT_QUERY, { clockUuid: clockActor.uuid });
    return;
  }

  const event: PendingEvent | null =
    blueprint.dynamicCategoryDraw && targetActor.type === "character"
      ? generateCategoryDrawEvent(
          collectLevelUpEngineInput(targetActor as DisjunctusActor),
          blueprint.dynamicCategoryDraw,
          { id: makeEventId("clk"), title: blueprint.title },
        )
      : normalizePendingEvent({
          ...blueprint,
          id: makeEventId("clk"),
          kind: "clock-complete",
          createdAt: Date.now(),
          sourceLabel: blueprint.sourceLabel ?? clockActor.name,
          sourceClockUuid: clockActor.uuid,
        });

  if (event) {
    await pushPendingEventToActor(targetActor as DisjunctusActor, {
      ...event,
      sourceLabel: blueprint.sourceLabel?.trim() || clockActor.name,
      sourceClockUuid: clockActor.uuid,
      ...(shouldDeleteClock ? { deleteSourceClock: true } : {}),
    });
  }
}

/**
 * GM query handler (`DELETE_TRIGGERING_CLOCK_QUERY`): deletes a completed Clock Actor
 * and removes its links on behalf of an owning Player when resolved with `deleteSourceClock: true`.
 *
 * @param payload - `{ clockUuid }` payload.
 * @param context - Foundry query caller context.
 * @returns `true` if deleted cleanly, `false` otherwise.
 */
export async function handleDeleteTriggeringClockQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  if (game.user?.isActiveGM !== true) return false;
  if (typeof payload !== "object" || payload === null) return false;
  const clockUuid =
    typeof (payload as Record<string, unknown>).clockUuid === "string"
      ? ((payload as Record<string, unknown>).clockUuid as string).trim()
      : "";
  if (!clockUuid) return false;

  const clock = await fromUuid(clockUuid);
  if (!clock || !("items" in clock) || clock.type !== "clock") return false;

  const caller = context?.user;
  const permitted =
    callerOwnsActor(clock, caller) ||
    game.actors.contents.some((owner) => {
      if (owner.type !== "character" && owner.type !== "crew") return false;
      if (!callerOwnsActor(owner, caller)) return false;
      const clocks =
        owner.type === "character" ? getCharacterSystem(owner).clocks : getCrewSystem(owner).clocks;
      return clocks.some((c) => matchesActorRef(c, clock));
    });
  if (!permitted) return false;

  for (const owner of game.actors.contents) {
    if (owner.type === "clock") continue;
    await unlinkClockFromActor(owner, clock);
  }
  if (typeof clock.delete === "function") {
    await clock.delete();
  }
  return true;
}

/**
 * GM query handler (`DISPATCH_CLOCK_EVENT_QUERY`): validates a Clock is complete
 * (`value >= max * count`) and executes `handleClockCompleted` as the Active GM.
 *
 * @param payload - `{ clockUuid }` payload.
 * @param context - Foundry query caller context.
 * @returns `true` if handled cleanly, `false` otherwise.
 */
export async function handleDispatchClockEventQuery(
  payload: unknown,
  context?: { user?: UserDocument },
): Promise<boolean> {
  if (game.user?.isActiveGM !== true) return false;
  if (typeof payload !== "object" || payload === null) return false;
  const clockUuid =
    typeof (payload as Record<string, unknown>).clockUuid === "string"
      ? ((payload as Record<string, unknown>).clockUuid as string).trim()
      : "";
  if (!clockUuid) return false;

  const clock = await fromUuid(clockUuid);
  if (!clock || !("items" in clock) || clock.type !== "clock") return false;

  const sys = getClockSystem(clock);
  const totalMax = getTotalClockCapacity(sys.max, sys.count);
  if (sys.value < totalMax) return false;

  await handleClockCompleted(clock, context?.user?.id);
  return true;
}
