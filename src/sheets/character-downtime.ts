import { DEFAULT_CREW_XP_PER_LEVEL, DEFAULT_XP_PER_LEVEL } from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import { createCategorizedClock, postSupplyClockTickPrompt } from "../documents/clock.js";
import {
  triggerCharacterLevelUp,
  triggerCrewLevelUp,
  triggerOverindulgeEvent,
} from "../documents/events.js";
import { recordLogNote } from "../logging/change-log.js";
import { getWorldNumberSetting } from "../logging/settings.js";
import {
  computeAdvancementXp,
  computeIndulgeVice,
  resolveCharacterXpTriggers,
  resolveCrewXpTriggers,
} from "../logic/downtime.js";
import { collectAvailableMedicUuids } from "../logic/relations.js";
import { escapeHtml } from "../logic/text.js";
import {
  getAdvancementSystem,
  getCharacterSystem,
  getClassSystem,
  getCrewSystem,
  getNpcSystem,
  getZoneSystem,
} from "../types/system.js";
import {
  applyWorkForCoin,
  consumeDowntimeAction,
  openRecoverDialog,
  openWorkDialog,
  openWorkProjectDialog,
  openXpTriggerEventDialog,
  type AvailableMedicOption,
} from "./downtime-dialogs.js";
import { EventWindow } from "./event-window.js";
import {
  buildSupplyZoneSnapshots,
  findUsableSupplyClockForNpc,
  removeArrayEntry,
  resolveLinkedClocks,
  resolveSupplyClockBundles,
} from "./sheet-helpers.js";

/**
 * Execute Indulge Vice for `actor`, consuming Coin/Stash, resetting Stress,
 * logging Overindulgence if entered while Tempted or with Stress >= 4, and
 * advancing Downtime counters.
 *
 * @param actor - Character Actor taking Indulge Vice.
 */
export async function handleIndulgeVice(actor: DisjunctusActor): Promise<void> {
  const sys = getCharacterSystem(actor);
  const currentStress = sys.stress.value;
  const tempted = sys.tempted;
  const coin = sys.coin;
  const stash = sys.stash;
  const spendCoinForAction = sys.downtime.spendCoin;
  const actionsTaken = sys.downtime.actionsTaken;
  const extraCoinActions = sys.downtime.extraCoinActions;

  const result = computeIndulgeVice({
    stress: currentStress,
    tempted,
    coin,
    stash,
    spendCoinForAction,
  });

  if (!result.canAfford) {
    ui.notifications.warn("Not enough Coin or Stash to Indulge Vice.");
    return;
  }

  const nextActions = spendCoinForAction ? actionsTaken : actionsTaken + 1;
  const shouldAutoCheckCoin = !spendCoinForAction && actionsTaken < 2 && nextActions >= 2;

  await actor.update({
    "system.stress.value": result.nextStress,
    "system.coin": result.nextCoin,
    "system.stash": result.nextStash,
    "system.downtime.actionsTaken": nextActions,
    ...(spendCoinForAction ? { "system.downtime.extraCoinActions": extraCoinActions + 1 } : {}),
    ...(shouldAutoCheckCoin ? { "system.downtime.spendCoin": true } : {}),
  });

  const costParts: string[] = [];
  if (result.coinSpent > 0) costParts.push(`${result.coinSpent} Coin`);
  if (result.stashSpent > 0) costParts.push(`${result.stashSpent} Stash`);
  await recordLogNote(
    "downtime",
    actor,
    `Indulged Vice (spent ${costParts.join(" + ") || "0"}; Stress ${currentStress} → 0)`,
  );

  if (result.overindulged) {
    await recordLogNote(
      "downtime",
      actor,
      `Overindulged! (${actor.name} entered Indulge Vice with ${currentStress} Stress${tempted ? " while Tempted" : ""})`,
    );
    ui.notifications.warn(`${actor.name} Overindulged!`);
    await triggerOverindulgeEvent(actor, currentStress, tempted);
  }
}

/**
 * Reset a Character Actor's Downtime action counter and `spendCoin` checkbox.
 *
 * @param actor - Character Actor resetting Downtime.
 */
export async function handleResetDowntime(actor: DisjunctusActor): Promise<void> {
  await actor.update({
    "system.downtime.actionsTaken": 0,
    "system.downtime.extraCoinActions": 0,
    "system.downtime.spendCoin": false,
  });
  await recordLogNote("downtime", actor, "Reset Downtime actions");
}

/**
 * Consume a Downtime action and create + link a new Supply clock for `actor`.
 *
 * @param actor - Character Actor performing Acquire.
 */
export async function handleAcquire(actor: DisjunctusActor): Promise<void> {
  if (!(await consumeDowntimeAction(actor))) return;
  const created = await createCategorizedClock("supply", actor);
  if (created) {
    await recordLogNote(
      "downtime",
      actor,
      `Acquire: Created Supply clock "${escapeHtml(created.name)}"`,
    );
    created.sheet?.render(true);
  }
}

/**
 * Consume a Downtime action and gain +1 Coin (or +2 Stash when Coin is at max 4).
 *
 * @param actor - Character Actor performing Work — For Coin.
 */
export async function handleWorkForCoin(actor: DisjunctusActor): Promise<void> {
  await applyWorkForCoin(actor);
}

/**
 * Open the unified tabbed Work dialog (`Project` tab default, `Coin` tab second).
 *
 * @param actor - Character Actor performing Work.
 */
export async function handleWork(actor: DisjunctusActor): Promise<void> {
  const linkedClocks = await resolveLinkedClocks(getCharacterSystem(actor).clocks);
  const projectClocks = linkedClocks.filter((c) => c.category === "project");
  await openWorkDialog(actor, projectClocks, "project");
}

/**
 * Open the Work — On Project dialog filtered to `actor`'s linked Project clocks.
 *
 * @param actor - Character Actor working on a project.
 */
export async function handleWorkOnProject(actor: DisjunctusActor): Promise<void> {
  const linkedClocks = await resolveLinkedClocks(getCharacterSystem(actor).clocks);
  const projectClocks = linkedClocks.filter((c) => c.category === "project");
  await openWorkProjectDialog(actor, projectClocks);
}

/**
 * Open the Recover Downtime dialog for `actor`, pre-populating unlocked Zone Medics
 * (respecting the Crew's Active Zone filter) plus usable Supply Clock Medics.
 *
 * @param actor - Character Actor recovering from Harm.
 */
export async function handleRecover(actor: DisjunctusActor): Promise<void> {
  const sys = getCharacterSystem(actor);
  const availableMedics: AvailableMedicOption[] = [];
  const rawCrewUuid = sys.crewUuid.trim();
  const crewDoc = rawCrewUuid ? await fromUuid(rawCrewUuid) : null;
  let activeZoneUuid = "";
  if (crewDoc && "items" in crewDoc && crewDoc.type === "crew") {
    const cSys = getCrewSystem(crewDoc);
    activeZoneUuid = cSys.activeZoneUuid.trim();
    const resolvedZones: Array<{
      readonly uuid: string;
      readonly id: string;
      readonly name: string;
      readonly medics: ReturnType<typeof getZoneSystem>["medics"];
    }> = [];
    for (const zUuid of cSys.zones) {
      if (!zUuid.trim()) continue;
      const zDoc = await fromUuid(zUuid.trim());
      if (!zDoc || !("items" in zDoc) || zDoc.type !== "zone") continue;
      resolvedZones.push({
        uuid: zDoc.uuid,
        id: zDoc.id,
        name: zDoc.name,
        medics: getZoneSystem(zDoc).medics,
      });
    }
    const candidates = collectAvailableMedicUuids(cSys.activeZoneUuid, resolvedZones);
    for (const cand of candidates) {
      const medicDoc = await fromUuid(cand.medicUuid);
      if (!medicDoc || !("items" in medicDoc) || medicDoc.type !== "npc") continue;
      const mSys = getNpcSystem(medicDoc);
      availableMedics.push({
        uuid: medicDoc.uuid,
        name: medicDoc.name,
        tier: mSys.medicTier,
        sourceLabel: cand.zoneName,
      });
    }
  }

  const supplyBundles = await resolveSupplyClockBundles(
    sys.clocks,
    activeZoneUuid,
    buildSupplyZoneSnapshots(),
  );
  for (const bundle of supplyBundles) {
    for (const npcDoc of bundle.usableNpcs) {
      const nSys = getNpcSystem(npcDoc);
      if (!nSys.isMedic) continue;
      if (availableMedics.some((m) => m.uuid === npcDoc.uuid)) continue;
      availableMedics.push({
        uuid: npcDoc.uuid,
        name: npcDoc.name,
        tier: nSys.medicTier,
        sourceLabel: `Supply: ${bundle.clock.name}`,
        supplyClockUuid: bundle.clock.uuid,
        supplyClockName: bundle.clock.name,
      });
    }
  }

  await openRecoverDialog(actor, availableMedics);
}

/**
 * Spend `xpPerLevel` XP to increment `actor`'s Level and pending Advancement draws.
 * For Character Actors, immediately draws a Level-Up Event hand (including any selected Tutor
 * draw) and opens `EventWindow`.
 *
 * @param actor - Character or Crew Actor training.
 * @param tutorActor - Optional Tutor NPC selected on the sheet.
 * @param supplyClockActor - Optional Supply Clock providing `tutorActor`.
 */
export async function handleTrain(
  actor: DisjunctusActor,
  tutorActor?: Actor | null,
  supplyClockActor?: Actor | null,
): Promise<void> {
  const { level, xp, pendingDraws } = getAdvancementSystem(actor);
  const xpCost =
    actor.type === "crew"
      ? DEFAULT_CREW_XP_PER_LEVEL
      : getWorldNumberSetting("xpPerLevel", DEFAULT_XP_PER_LEVEL);

  if (xp < xpCost) {
    ui.notifications.info(`Need ${xpCost} XP to Train (currently ${xp}/${xpCost}).`);
    return;
  }

  const nextLevel = level + 1;
  const nextXp = Math.max(0, xp - xpCost);
  await actor.update({
    "system.levelUp.level": nextLevel,
    "system.levelUp.xp": nextXp,
    "system.levelUp.pendingDraws": pendingDraws + 1,
  });
  const tutorSuffix = tutorActor?.name?.trim() ? ` with ${tutorActor.name.trim()}` : "";
  await recordLogNote(
    "xp",
    actor,
    `Trained${tutorSuffix}: Level ${level} → ${nextLevel} (XP ${xp} → ${nextXp})`,
  );

  if (actor.type === "character" && tutorActor) {
    const resolvedSupplyClock =
      supplyClockActor ?? (await findUsableSupplyClockForNpc(actor, tutorActor));
    if (resolvedSupplyClock) {
      await postSupplyClockTickPrompt(
        resolvedSupplyClock,
        actor,
        `Trained with Supply Tutor: ${tutorActor.name}`,
      );
    }
  }

  if (actor.type === "character") {
    const event = await triggerCharacterLevelUp(actor, tutorActor);
    await EventWindow.openForActor(actor, event.id);
  } else if (actor.type === "crew") {
    const event = await triggerCrewLevelUp(actor);
    await EventWindow.openForActor(actor, event.id);
  }
}

/**
 * Prompt the user to record a new trigger event note under XP trigger `index`.
 *
 * @param actor - Character Actor logging an XP event.
 * @param index - Zero-based XP trigger index.
 */
export async function handleAddXpEvent(actor: DisjunctusActor, index: number): Promise<void> {
  if (index >= 0) {
    await openXpTriggerEventDialog(actor, index);
  }
}

/**
 * Remove the logged XP event note at `eventIdx` from XP trigger `triggerIdx`.
 *
 * @param actor - Character Actor owning the XP triggers.
 * @param triggerIdx - Zero-based trigger index.
 * @param eventIdx - Zero-based event index within the trigger.
 */
export async function handleRemoveXpEvent(
  actor: DisjunctusActor,
  triggerIdx: number,
  eventIdx: number,
): Promise<void> {
  const rawTriggers = getAdvancementSystem(actor).triggers;
  const triggers =
    actor.type === "crew"
      ? resolveCrewXpTriggers(rawTriggers)
      : resolveCharacterXpTriggers(
          rawTriggers,
          (() => {
            const cls = actor.items.contents.find((i) => i.type === "class");
            return cls ? getClassSystem(cls).nature : [];
          })(),
        );
  const targetTrigger = triggers[triggerIdx];
  if (!targetTrigger) return;
  const nextEvents = removeArrayEntry(targetTrigger.events, eventIdx);
  if (!nextEvents) return;
  const nextTriggers = triggers.map((t, i) =>
    i === triggerIdx ? { ...t, events: nextEvents } : t,
  );
  await actor.update({ "system.levelUp.triggers": nextTriggers });
}

/**
 * Convert all queued Advancement trigger event notes into earned XP and clear the queue.
 *
 * @param actor - Character Actor applying Advancement XP.
 */
export async function handleApplyXp(actor: DisjunctusActor): Promise<void> {
  const { xp: currentXp, triggers } = getAdvancementSystem(actor);
  const earned = computeAdvancementXp(triggers);
  if (earned <= 0) {
    ui.notifications.info("No Advancement trigger events logged yet.");
    return;
  }
  const nextXp = currentXp + earned;
  const clearedTriggers = triggers.map((t) => ({ ...t, events: [] }));
  await actor.update({
    "system.levelUp.xp": nextXp,
    "system.levelUp.triggers": clearedTriggers,
  });
  await recordLogNote(
    "xp",
    actor,
    `Applied Advancement XP: +${earned} XP (${currentXp} → ${nextXp})`,
  );
}
