import { DEFAULT_CREW_XP_PER_LEVEL, DEFAULT_XP_PER_LEVEL } from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import { createCategorizedClock } from "../documents/clock.js";
import { recordLogNote, recordSheetChange } from "../logging/change-log.js";
import { getWorldNumberSetting } from "../logging/settings.js";
import { computeAdvancementXp, computeIndulgeVice } from "../logic/downtime.js";
import { escapeHtml } from "../logic/text.js";
import {
  consumeDowntimeAction,
  openRecoverDialog,
  openWorkProjectDialog,
  openXpTriggerEventDialog,
} from "./downtime-dialogs.js";
import { removeArrayEntry, resolveLinkedClocks } from "./sheet-helpers.js";

/**
 * Execute Indulge Vice for `actor`, consuming Coin/Stash, resetting Stress,
 * logging Overindulgence if entered while Tempted or with Stress >= 4, and
 * advancing Downtime counters.
 *
 * @param actor - Character Actor taking Indulge Vice.
 */
export async function handleIndulgeVice(actor: DisjunctusActor): Promise<void> {
  const sys = actor.system;
  const stressObj = (sys.stress ?? {}) as { value?: number };
  const currentStress = typeof stressObj.value === "number" ? stressObj.value : 0;
  const tempted = sys.tempted === true;
  const coin = typeof sys.coin === "number" ? sys.coin : 0;
  const stash = typeof sys.stash === "number" ? sys.stash : 0;
  const dt = (sys.downtime ?? {}) as { actionsTaken?: number; spendCoin?: boolean };
  const spendCoinForAction = dt.spendCoin === true;
  const actionsTaken = typeof dt.actionsTaken === "number" ? dt.actionsTaken : 0;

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
  if (!(await consumeDowntimeAction(actor))) return;
  const coin = typeof actor.system.coin === "number" ? actor.system.coin : 0;
  const stash = typeof actor.system.stash === "number" ? actor.system.stash : 0;
  if (coin < 4) {
    const nextCoin = coin + 1;
    await actor.update({ "system.coin": nextCoin });
    await recordSheetChange(
      "downtime",
      actor,
      `Work — For Coin: Coin ${coin} → ${nextCoin}`,
      "system.coin",
      coin,
      nextCoin,
    );
  } else {
    const nextStash = Math.min(40, stash + 2);
    await actor.update({ "system.stash": nextStash });
    await recordSheetChange(
      "downtime",
      actor,
      `Work — For Coin: Stash ${stash} → ${nextStash} (Coin full)`,
      "system.stash",
      stash,
      nextStash,
    );
  }
}

/**
 * Open the Work — On Project dialog filtered to `actor`'s linked Project clocks.
 *
 * @param actor - Character Actor working on a project.
 */
export async function handleWorkOnProject(actor: DisjunctusActor): Promise<void> {
  const linkedClocks = await resolveLinkedClocks(actor.system.clocks);
  const projectClocks = linkedClocks.filter((c) => c.category === "project");
  await openWorkProjectDialog(actor, projectClocks);
}

/**
 * Open the Recover Downtime dialog for `actor`.
 *
 * @param actor - Character Actor recovering from Harm.
 */
export async function handleRecover(actor: DisjunctusActor): Promise<void> {
  await openRecoverDialog(actor);
}

/**
 * Spend `xpPerLevel` XP to increment `actor`'s Level and pending Advancement draws.
 *
 * @param actor - Character Actor training.
 */
export async function handleTrain(actor: DisjunctusActor): Promise<void> {
  const lvl = (actor.system.levelUp ?? {}) as {
    level?: number;
    xp?: number;
    pendingDraws?: number;
  };
  const level = typeof lvl.level === "number" ? lvl.level : 1;
  const xp = typeof lvl.xp === "number" ? lvl.xp : 0;
  const pendingDraws = typeof lvl.pendingDraws === "number" ? lvl.pendingDraws : 0;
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
  await recordLogNote(
    "xp",
    actor,
    `Trained: Level ${level} → ${nextLevel} (XP ${xp} → ${nextXp})`,
  );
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
  const lvl = (actor.system.levelUp ?? {}) as {
    triggers?: Array<{ label: string; events: string[] }>;
  };
  const triggers = Array.isArray(lvl.triggers) ? lvl.triggers : [];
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
  const lvl = (actor.system.levelUp ?? {}) as {
    xp?: number;
    triggers?: Array<{ label: string; events: string[] }>;
  };
  const triggers = Array.isArray(lvl.triggers) ? lvl.triggers : [];
  const earned = computeAdvancementXp(triggers);
  if (earned <= 0) {
    ui.notifications.info("No Advancement trigger events logged yet.");
    return;
  }
  const currentXp = typeof lvl.xp === "number" ? lvl.xp : 0;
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
