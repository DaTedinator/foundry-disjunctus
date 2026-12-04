/**
 * Pure Downtime, Recovery, Advancement XP, and Random Contact matching rules.
 * Keeps all game math free of Foundry `Document` mutations or UI state.
 */

import { DEFAULT_CREW_XP_TRIGGERS, DEFAULT_XP_TRIGGERS } from "../data/constants.js";
import type { XpTriggerEntry } from "../types/system.js";

export interface DowntimeHarmEntry {
  readonly level: 1 | 2 | 3 | 4;
  readonly label: string;
  readonly toughedOut: boolean;
}

export interface CoinPaymentResult {
  readonly canAfford: boolean;
  readonly nextCoin: number;
  readonly nextStash: number;
  readonly coinSpent: number;
  readonly stashSpent: number;
}

export interface IndulgeViceResult extends CoinPaymentResult {
  readonly nextStress: number;
  readonly overindulged: boolean;
}

export interface RecoveryPreview {
  readonly willFill: boolean;
  readonly nextHealing: number;
  readonly effectiveMedicTier: number;
}

export interface RecoveryOutcome {
  readonly nextHarms: DowntimeHarmEntry[];
  readonly nextHealing: number;
  readonly willFill: boolean;
  readonly removedByMedic: string | null;
  readonly healedLabels: string[];
  readonly reducedCount: number;
}

/**
 * Compute Coin + fallback Stash (2 Stash per Coin) deduction for a Coin cost.
 *
 * @param coin - Current Coin (`0..4`).
 * @param stash - Current Stash (`0..40`).
 * @param coinCost - Coin cost required (`>= 0`).
 * @returns Updated Coin/Stash balances and actual amounts spent.
 */
export function computeCoinPayment(
  coin: number,
  stash: number,
  coinCost: number,
): CoinPaymentResult {
  const safeCoin = Math.max(0, Math.round(coin));
  const safeStash = Math.max(0, Math.round(stash));
  const cost = Math.max(0, Math.round(coinCost));

  const coinSpent = Math.min(safeCoin, cost);
  const remainingCoinCost = cost - coinSpent;
  const stashSpent = remainingCoinCost * 2;

  if (safeStash < stashSpent) {
    return {
      canAfford: false,
      nextCoin: safeCoin,
      nextStash: safeStash,
      coinSpent: 0,
      stashSpent: 0,
    };
  }

  return {
    canAfford: true,
    nextCoin: safeCoin - coinSpent,
    nextStash: safeStash - stashSpent,
    coinSpent,
    stashSpent,
  };
}

/**
 * Determine whether clicking "Indulge Vice" will trigger Overindulge.
 * Under Deep Cuts rules, Overindulge triggers when Stress is 6 or higher,
 * or when the character is currently Tempted.
 *
 * @param stress - Current Stress value (`0..9`).
 * @param tempted - Whether the character is currently Tempted.
 * @returns `true` if indulging vice will trigger Overindulge.
 */
export function willOverindulge(stress: number, tempted: boolean): boolean {
  return stress >= 6 || tempted;
}

/**
 * Compute the result of Clicking "Indulge Vice" under Deep Cuts rules:
 * Spend 1 Coin (or 2 Stash if out of Coin) to clear all Stress; plus +1 Coin
 * if paying for an extra Downtime action. Triggers Overindulge if Stress >= 6
 * or the character is currently Tempted.
 *
 * @param params - Current Stress, Temptation flag, Coin/Stash balances, and coin-action toggle.
 * @returns Payment and Overindulge outcome.
 */
export function computeIndulgeVice(params: {
  readonly stress: number;
  readonly tempted: boolean;
  readonly coin: number;
  readonly stash: number;
  readonly spendCoinForAction: boolean;
}): IndulgeViceResult {
  const totalCost = 1 + (params.spendCoinForAction ? 1 : 0);
  const payment = computeCoinPayment(params.coin, params.stash, totalCost);
  const overindulged = willOverindulge(params.stress, params.tempted);

  return {
    ...payment,
    nextStress: payment.canAfford ? 0 : params.stress,
    overindulged,
  };
}

/**
 * Compute the number of ticks added to a Project Clock (`max(0, statPips + bonusTicks)`),
 * clamping `bonusTicks` to `-4..4`.
 *
 * @param statPips - Pips in the chosen Action or Attribute (`>= 0`).
 * @param bonusTicks - Situational bonus/penalty ticks (`-4..4`).
 * @returns Clamped non-negative number of ticks to add.
 */
export function computeWorkProjectTicks(statPips: number, bonusTicks: number): number {
  const safePips = Math.max(0, Math.round(statPips));
  const safeBonus = Math.max(-4, Math.min(4, Math.round(bonusTicks)));
  return Math.max(0, safePips + safeBonus);
}

/**
 * Preview whether adding `ticks` fills the 4-segment Healing clock and calculate
 * the resulting effective Medic tier (`+1` only when filling AND `medicTier > 0`).
 *
 * @param currentHealing - Current Healing track progress (`0..4`).
 * @param ticks - Number of Healing ticks gained (`>= 0`).
 * @param medicTier - Tier of assisting medic (`0..4`; `0` means no medic).
 * @returns Preview with `willFill`, wrapped `nextHealing`, and `effectiveMedicTier`.
 */
export function computeRecoveryPreview(
  currentHealing: number,
  ticks: number,
  medicTier: number,
): RecoveryPreview {
  const safeCurrent = Math.max(0, Math.min(4, Math.round(currentHealing)));
  const safeTicks = Math.max(0, Math.round(ticks));
  const safeTier = Math.max(0, Math.min(4, Math.round(medicTier)));
  const total = safeCurrent + safeTicks;
  const willFill = total >= 4;
  const nextHealing = willFill ? Math.min(3, Math.max(0, total - 4)) : total;
  const effectiveMedicTier = safeTier > 0 ? Math.min(4, safeTier + (willFill ? 1 : 0)) : 0;

  return {
    willFill,
    nextHealing,
    effectiveMedicTier,
  };
}

/**
 * Apply the full Recovery outcome: remove any Harm cleared by a medic, and if the
 * Healing clock filled, lower all remaining Harm levels by 1 (deleting Level 1s)
 * and applying optional player-supplied renames.
 *
 * @param harms - Existing array of Harm entries (indexed by original array position).
 * @param currentHealing - Current Healing track progress (`0..4`).
 * @param ticks - Number of Healing ticks added (`>= 0`).
 * @param medicTier - Selected Medic tier (`0..4`).
 * @param medicRemovedIndex - Optional original array index of Harm removed by the medic.
 * @param renamedByIndex - Optional map of original index -> updated Harm label when lowered.
 * @returns Updated Harm array, Healing value, and human-readable change counts.
 */
export function applyRecoveryOutcome(
  harms: ReadonlyArray<DowntimeHarmEntry>,
  currentHealing: number,
  ticks: number,
  medicTier: number,
  medicRemovedIndex: number | null,
  renamedByIndex: Readonly<Record<number, string>> = {},
): RecoveryOutcome {
  const preview = computeRecoveryPreview(currentHealing, ticks, medicTier);

  let removedByMedic: string | null = null;
  let removedIdx: number | null = null;
  if (
    preview.effectiveMedicTier > 0 &&
    medicRemovedIndex !== null &&
    medicRemovedIndex >= 0 &&
    medicRemovedIndex < harms.length
  ) {
    const candidate = harms[medicRemovedIndex];
    if (candidate && candidate.level <= preview.effectiveMedicTier) {
      removedByMedic = candidate.label;
      removedIdx = medicRemovedIndex;
    }
  }

  const nextHarms: DowntimeHarmEntry[] = [];
  const healedLabels: string[] = [];
  let reducedCount = 0;

  harms.forEach((entry, index) => {
    if (index === removedIdx) return;

    if (!preview.willFill) {
      nextHarms.push({ ...entry });
      return;
    }

    if (entry.level <= 1) {
      healedLabels.push(entry.label);
      return;
    }

    const nextLevel = (entry.level - 1) as 1 | 2 | 3;
    const customLabel = renamedByIndex[index]?.trim();
    nextHarms.push({
      level: nextLevel,
      label: customLabel || entry.label,
      toughedOut: entry.toughedOut,
    });
    reducedCount += 1;
  });

  return {
    nextHarms,
    nextHealing: preview.nextHealing,
    willFill: preview.willFill,
    removedByMedic,
    healedLabels,
    reducedCount,
  };
}

/**
 * Compute total Advancement XP earned from logged trigger events:
 * `0` events -> `0`, `1` event -> `1`, `2+` events -> `2` per trigger.
 *
 * @param triggers - Array of XP triggers containing logged event notes.
 * @returns Total XP earned (`>= 0`).
 */
export function computeAdvancementXp(
  triggers: ReadonlyArray<{ readonly label: string; readonly events: readonly string[] }>,
): number {
  let total = 0;
  for (const trigger of triggers) {
    const count = trigger.events.length;
    if (count === 1) total += 1;
    else if (count >= 2) total += 2;
  }
  return total;
}

/**
 * Format the first Character XP trigger from the embedded Class's `nature` entries.
 *
 * @param natures - Class `nature` labels (0, 1, or 2+ entries).
 * @returns Formatted XP trigger prompt string.
 */
export function formatCharacterNatureTrigger(natures: readonly string[]): string {
  const cleaned = natures.map((n) => n.trim()).filter((n) => n.length > 0);
  if (cleaned.length >= 2) return `You embodied ${cleaned[0]} or ${cleaned[1]}`;
  if (cleaned.length === 1) return `You embodied ${cleaned[0]}`;
  return DEFAULT_XP_TRIGGERS[0] ?? "You embodied [nature 1] or [nature 2]";
}

/**
 * Resolve canonical Character XP triggers with embedded Class natures while preserving
 * any queued event notes from stored `system.levelUp.triggers`.
 *
 * @param stored - Stored triggers array from `system.levelUp.triggers`.
 * @param classNatures - Nature list from the Character's embedded `class` item (if any).
 * @returns Canonical Character XP trigger list with preserved event logs.
 */
export function resolveCharacterXpTriggers(
  stored: readonly XpTriggerEntry[],
  classNatures: readonly string[],
): XpTriggerEntry[] {
  const canonicalLabels = [
    formatCharacterNatureTrigger(classNatures),
    DEFAULT_XP_TRIGGERS[1] ?? "You expressed your beliefs, heritage, or background",
    DEFAULT_XP_TRIGGERS[2] ?? "You struggled because of your ambitions or vice",
  ];
  const resolved = canonicalLabels.map((label, idx) => ({
    label,
    events: [...(stored[idx]?.events ?? [])],
  }));
  for (let i = canonicalLabels.length; i < stored.length; i += 1) {
    const extra = stored[i];
    if (extra) resolved.push({ label: extra.label, events: [...extra.events] });
  }
  return resolved;
}

/**
 * Resolve canonical Crew XP triggers while preserving any queued event notes from
 * stored `system.levelUp.triggers`.
 *
 * @param stored - Stored triggers array from `system.levelUp.triggers`.
 * @returns Canonical Crew XP trigger list with preserved event logs.
 */
export function resolveCrewXpTriggers(stored: readonly XpTriggerEntry[]): XpTriggerEntry[] {
  const resolved = DEFAULT_CREW_XP_TRIGGERS.map((label, idx) => ({
    label,
    events: [...(stored[idx]?.events ?? [])],
  }));
  for (let i = DEFAULT_CREW_XP_TRIGGERS.length; i < stored.length; i += 1) {
    const extra = stored[i];
    if (extra) resolved.push({ label: extra.label, events: [...extra.events] });
  }
  return resolved;
}

/**
 * For each requested Class contact tag, pick at most one unlinked NPC matching
 * that tag at random. Tags with no available match are silently skipped.
 *
 * @param tags - Class `contactTags` list.
 * @param npcs - Pool of candidate world `npc` Actors with `uuid` and `contactTags`.
 * @param alreadyLinked - UUIDs already linked to the Character.
 * @param rng - Optional random generator returning `[0, 1)` (injectable for tests).
 * @returns Ordered list of selected NPC UUIDs to link.
 */
export function pickRandomContactsByTags(
  tags: readonly string[],
  npcs: ReadonlyArray<{ readonly uuid: string; readonly contactTags: readonly string[] }>,
  alreadyLinked: ReadonlySet<string>,
  rng: () => number = Math.random,
): string[] {
  const picked: string[] = [];
  const used = new Set<string>(alreadyLinked);

  for (const rawTag of tags) {
    const tag = rawTag.trim().toLowerCase();
    if (!tag) continue;

    const candidates = npcs.filter(
      (npc) =>
        !used.has(npc.uuid) &&
        npc.contactTags.some((t) => t.trim().toLowerCase() === tag),
    );
    if (candidates.length === 0) continue;

    const chosenIdx = Math.min(candidates.length - 1, Math.floor(rng() * candidates.length));
    const chosen = candidates[chosenIdx];
    if (chosen) {
      picked.push(chosen.uuid);
      used.add(chosen.uuid);
    }
  }

  return picked;
}

/**
 * Adjust a Character or Crew's XP total by a signed integer `delta`, clamped cleanly at `>= 0`.
 *
 * @param currentXp - Current XP value.
 * @param delta - Positive award or negative adjustment.
 * @returns Non-negative integer XP total.
 */
export function computeAdjustedXp(currentXp: number, delta: number): number {
  const base = Number.isFinite(currentXp) ? Math.max(0, Math.trunc(currentXp)) : 0;
  if (!Number.isFinite(delta)) return base;
  return Math.max(0, base + Math.trunc(delta));
}
