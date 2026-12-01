import {
  ATTRIBUTE_KEYS,
  SYSTEM_ID,
  matchesActorRef,
  type AttributeKey,
} from "../data/constants.js";
import { recordLogNote } from "../logging/change-log.js";
import { getGmPendingEvents, setGmPendingEvents } from "../logging/settings.js";
import { getTotalClockCapacity } from "../logic/clocks.js";
import {
  appendPendingEvent,
  describeEventReward,
  normalizeEventBlueprint,
  normalizePendingEvent,
  pickRandomCrewDecider,
  removePendingEvent,
  resolveClockCompletionRecipient,
  setEventDecider,
  type DynamicCategoryDrawSpec,
  type EventBlueprint,
  type EventOption,
  type EventReward,
  type PendingEvent,
} from "../logic/events.js";
import {
  generateCategoryDrawEvent,
  generateLevelUpEvent,
  type LevelUpAbilitySnapshot,
  type LevelUpEngineInput,
  type LevelUpOwnedItemSnapshot,
  type LevelUpSkillSnapshot,
} from "../logic/level-up.js";
import {
  getAbilitySystem,
  getAdvancementSystem,
  getCharacterSystem,
  getClockSystem,
  getCrewSystem,
  getNpcSystem,
  getSkillSystem,
  getUpgradeSystem,
} from "../types/system.js";
import type { DisjunctusActor } from "./actor.js";
import { createCategorizedClock } from "./clock.js";
import { callerOwnsActor, dispatchGmQuery } from "./gm-queries.js";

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
      ? { name: tutorActor.name, abilityRefs: tutorSys.tutorAbilities }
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
 * @param event - Pending event to append.
 */
export async function pushPendingEventToActor(
  actor: DisjunctusActor,
  event: PendingEvent,
): Promise<void> {
  if (actor.type !== "character" && actor.type !== "crew") return;
  const current = getActorPendingEvents(actor);
  const next = appendPendingEvent(current, {
    ...event,
    targetActorUuid: actor.uuid,
  });
  await actor.update({ "system.pendingEvents": next });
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
  expectedType: "ability" | "skill",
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

async function executeSingleReward(
  actor: DisjunctusActor,
  reward: EventReward,
  chosenActionKey?: string,
): Promise<string> {
  switch (reward.kind) {
    case "addAbility": {
      const worldDoc = await resolveWorldItemByUuidOrName(reward.itemUuid, reward.itemName, "ability");
      const isCrewAbility =
        reward.crewAbility === true || (worldDoc ? getAbilitySystem(worldDoc).crewAbility : false);
      const data = worldDoc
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
        if (!crew.isOwner && game.user?.isGM !== true) {
          throw new Error(
            `Cannot add Crew Ability "${reward.itemName}" to ${crew.name}: owner permission required.`,
          );
        }
        await crew.createEmbeddedDocuments("Item", [data]);
        return `Gained Crew Ability for ${crew.name}: ${reward.itemName}`;
      }

      await actor.createEmbeddedDocuments("Item", [data]);
      return `Gained ${isCrewAbility ? "Crew Ability" : reward.forcePower ? "Force Power" : "Ability"}: ${reward.itemName}`;
    }

    case "addSkill": {
      const worldDoc = await resolveWorldItemByUuidOrName(reward.itemUuid, reward.itemName, "skill");
      const data = worldDoc
        ? worldDoc.toObject()
        : {
            name: reward.itemName,
            type: "skill",
            system: {
              forceSkill: reward.forceSkill,
              summary: reward.summary ?? "",
            },
          };
      await actor.createEmbeddedDocuments("Item", [data]);
      return `Gained ${reward.forceSkill ? "Force Talent" : "Skill"}: ${reward.itemName}`;
    }

    case "unlockEnhancement": {
      const targetItem =
        (reward.itemId ? actor.items.get(reward.itemId) : undefined) ??
        actor.items.contents.find(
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
          const updated = enhs.map((e, i) => (i === idx ? { ...e, unlocked: true } : e));
          await targetItem.update({ "system.enhancements": updated });
        }
      }
      return `Unlocked enhancement on ${reward.itemName}: ${reward.enhancementLabel}`;
    }

    case "addActionPip": {
      if (actor.type !== "character") return describeEventReward(reward);
      const sys = getCharacterSystem(actor);
      const currentAction = sys.attributes[reward.attribute].actions[reward.action];
      const nextPips = Math.min(3, (currentAction?.pips ?? 0) + 1);
      const payload: Record<string, unknown> = {
        [`system.attributes.${reward.attribute}.actions.${reward.action}.pips`]: nextPips,
      };
      if (reward.setVisible !== false) {
        payload[`system.attributes.${reward.attribute}.actions.${reward.action}.visible`] = true;
      }
      await actor.update(payload);
      return `+1 pip in ${reward.actionLabel} (now ${nextPips})`;
    }

    case "chooseFirstActionPip": {
      if (actor.type !== "character") return describeEventReward(reward);
      const pickedAction =
        (chosenActionKey && reward.candidates.find((c) => c.action === chosenActionKey)) ??
        reward.candidates[0];
      if (!pickedAction) return describeEventReward(reward);
      const sys = getCharacterSystem(actor);
      const current = sys.attributes[reward.attribute].actions[pickedAction.action];
      const nextPips = Math.min(3, (current?.pips ?? 0) + 1);
      await actor.update({
        [`system.attributes.${reward.attribute}.actions.${pickedAction.action}.pips`]: nextPips,
        [`system.attributes.${reward.attribute}.actions.${pickedAction.action}.visible`]: true,
      });
      return `+1 pip in ${pickedAction.label} (${reward.attributeLabel})`;
    }

    case "addAttributeBonus": {
      if (actor.type !== "character") return describeEventReward(reward);
      const current = getCharacterSystem(actor).attributes[reward.attribute].bonus ?? 0;
      const nextBonus = Math.min(2, current + reward.amount);
      await actor.update({
        [`system.attributes.${reward.attribute}.bonus`]: nextBonus,
      });
      return `+${reward.amount} bonus to ${reward.attributeLabel} rolls`;
    }

    case "replaceAttributeBonus": {
      if (actor.type !== "character") return describeEventReward(reward);
      const attr = getCharacterSystem(actor).attributes[reward.attribute];
      const nextBonus = Math.max(0, (attr.bonus ?? 0) - 1);
      const currentPips = attr.actions[reward.action]?.pips ?? 0;
      const nextPips = Math.min(3, currentPips + 1);
      await actor.update({
        [`system.attributes.${reward.attribute}.bonus`]: nextBonus,
        [`system.attributes.${reward.attribute}.actions.${reward.action}.pips`]: nextPips,
        [`system.attributes.${reward.attribute}.actions.${reward.action}.visible`]: true,
      });
      return `Replaced +1 ${reward.attributeLabel} bonus with 1 pip in ${reward.actionLabel}`;
    }

    case "revealAction": {
      if (actor.type !== "character") return describeEventReward(reward);
      await actor.update({
        [`system.attributes.${reward.attribute}.actions.${reward.action}.visible`]: true,
      });
      return `Unlocked action ${reward.actionLabel} (${reward.attributeLabel}) at 0 pips`;
    }

    case "contactStanding": {
      if (actor.type !== "character" && actor.type !== "crew") return describeEventReward(reward);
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
      return `Contact standing with ${reward.actorName}: +${reward.delta}`;
    }

    case "addXp": {
      const adv = getAdvancementSystem(actor);
      await actor.update({ "system.levelUp.xp": adv.xp + reward.amount });
      return `+${reward.amount} XP`;
    }

    case "addStash": {
      if (actor.type !== "character") return describeEventReward(reward);
      const stash = getCharacterSystem(actor).stash;
      await actor.update({ "system.stash": stash + reward.amount });
      return `+${reward.amount} Stash`;
    }

    case "addCoin": {
      if (actor.type === "character") {
        const coin = getCharacterSystem(actor).coin;
        await actor.update({ "system.coin": coin + reward.amount });
      } else if (actor.type === "crew") {
        const coin = getCrewSystem(actor).coin;
        await actor.update({ "system.coin": Math.min(4, coin + reward.amount) });
      }
      return `+${reward.amount} Coin`;
    }

    case "startProject": {
      await createCategorizedClock("project", actor, reward.clockName, {
        max: reward.max,
        completionEvent: reward.completionEvent,
      });
      return `Started ${reward.max}-clock project: ${reward.clockName}`;
    }

    case "customText":
      return reward.text;
  }
}

/**
 * Apply the selected option (and any automatic `bonusGrants`) of a `PendingEvent`,
 * remove it from the recipient's queue (decrementing `pendingDraws` for level-ups),
 * and post a chat summary note.
 *
 * @param target - Recipient `character`/`crew` Actor, or `"gm"` for the GM inbox.
 * @param eventId - Target event ID.
 * @param optionId - Chosen `EventOption.id`.
 * @param chosenActionKey - Selected Action key when the option includes `chooseFirstActionPip`.
 * @returns `true` if applied, `false` if missing or disabled.
 */
export async function applyEventOption(
  target: DisjunctusActor | "gm",
  eventId: string,
  optionId: string,
  chosenActionKey?: string,
): Promise<boolean> {
  const queue = target === "gm" ? getGmPendingEvents() : getActorPendingEvents(target);
  const event = queue.find((e) => e.id === eventId);
  if (!event) return false;

  const option: EventOption | undefined = event.options.find((o) => o.id === optionId);
  if (!option || option.disabled) return false;

  const rewardsToApply: EventReward[] = [
    ...(event.bonusGrants ?? []),
    ...option.rewards,
  ];

  const summaries: string[] = [];
  if (target === "gm") {
    for (const reward of rewardsToApply) {
      summaries.push(describeEventReward(reward));
    }
    await setGmPendingEvents(removePendingEvent(queue, eventId));
    if (event.deleteSourceClock && event.sourceClockUuid) {
      await cleanupTriggeringClock(event.sourceClockUuid, null);
    }
    await ChatMessage.create({
      content: `<p><strong>GM Event (${event.title}):</strong> ${option.title}${summaries.length > 0 ? ` — ${summaries.join("; ")}` : ""}</p>`,
    });
    return true;
  }

  try {
    // Pre-validate Crew Ability routing so failed Character -> Crew delivery aborts before side effects.
    if (target.type === "character") {
      for (const reward of rewardsToApply) {
        if (reward.kind !== "addAbility") continue;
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
        if (!crew.isOwner && game.user?.isGM !== true) {
          throw new Error(
            `Cannot add Crew Ability "${reward.itemName}" to ${crew.name}: owner permission required.`,
          );
        }
      }
    }

    for (const reward of rewardsToApply) {
      summaries.push(await executeSingleReward(target, reward, chosenActionKey));
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to apply Event reward.";
    ui.notifications.error(message);
    return false;
  }

  const nextQueue = removePendingEvent(getActorPendingEvents(target), eventId);
  const updates: Record<string, unknown> = {
    "system.pendingEvents": nextQueue,
  };
  if (event.kind === "level-up") {
    const pendingDraws = getAdvancementSystem(target).pendingDraws;
    if (pendingDraws > 0) {
      updates["system.levelUp.pendingDraws"] = pendingDraws - 1;
    }
  }
  await target.update(updates);

  if (event.deleteSourceClock && event.sourceClockUuid) {
    await cleanupTriggeringClock(event.sourceClockUuid, target);
  }

  const note = `${event.title} → ${option.title}${summaries.length > 0 ? ` (${summaries.join("; ")})` : ""}`;
  await recordLogNote("xp", target, note);
  return true;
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

async function cleanupTriggeringClock(
  clockUuid: string,
  preferredActor: DisjunctusActor | null,
): Promise<void> {
  const found =
    game.actors.contents.find((a) => a.type === "clock" && matchesActorRef(clockUuid, a)) ??
    (await fromUuid(clockUuid));
  const clock = found && "items" in found && found.type === "clock" ? found : null;
  const fallbackRef = { uuid: clockUuid, id: clockUuid.split(".").pop() ?? clockUuid };

  if (preferredActor) {
    await unlinkClockFromActor(preferredActor, clock ?? fallbackRef);
  }

  if (!clock) return;

  if (clock.isOwner || game.user?.isGM === true) {
    for (const owner of game.actors.contents) {
      if (owner.type === "clock") continue;
      await unlinkClockFromActor(owner, clock);
    }
    if (typeof clock.delete === "function") {
      await clock.delete();
    }
    return;
  }

  await dispatchGmQuery(DELETE_TRIGGERING_CLOCK_QUERY, { clockUuid: clock.uuid });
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

  if (recipient.target === "gm") {
    if (game.user?.isGM) {
      const event = normalizePendingEvent({
        ...blueprint,
        id: makeEventId("clk"),
        kind: "clock-complete",
        createdAt: Date.now(),
        sourceLabel: blueprint.sourceLabel ?? clockActor.name,
        sourceClockUuid: clockActor.uuid,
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
      sourceClockUuid: clockActor.uuid,
      ...(blueprint.deleteSourceClock ? { deleteSourceClock: true } : {}),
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
