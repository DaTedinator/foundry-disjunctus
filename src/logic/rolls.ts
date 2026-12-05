/**
 * Outcome tier for single-threat Deep Cuts Threat, Push, and Fortune rolls.
 */
export type RollOutcome = "critical" | "success" | "partial" | "failure";

/**
 * Computed dice pool breakdown for a Threat Roll.
 */
export interface ThreatPoolBreakdown {
  readonly basePool: number;
  readonly effectiveForcePips: number;
  readonly extraDice: number;
  readonly extraThreats: number;
  readonly totalDice: number;
  readonly isZeroDice: boolean;
  readonly formula: string;
}

/**
 * Compute the dice pool and Foundry roll formula for a Deep Cuts Threat Roll.
 *
 * When total dice <= 0, BitD/Deep Cuts rolls `2d6kl` (keep lowest).
 * Each extra threat adds +1 die to the pool.
 *
 * @param basePips - Base normal pips, Attribute rating, or Lifestyle (`>= 0`).
 * @param forcePips - Action Force pips (`0..2`).
 * @param dontUseForcePips - If `true`, Force pips are excluded from the pool.
 * @param extraDice - Modifier dice (`-5..+5`).
 * @param extraThreats - Number of extra threats (`>= 0`), adding 1 die each.
 * @returns Immutable pool breakdown and Foundry roll formula.
 */
export function computeThreatDicePool(
  basePips: number,
  forcePips: number,
  dontUseForcePips: boolean,
  extraDice: number,
  extraThreats = 0,
): ThreatPoolBreakdown {
  const effectiveForcePips = dontUseForcePips ? 0 : Math.max(0, forcePips);
  const basePool = Math.max(0, basePips) + effectiveForcePips;
  const clampedExtra = Math.max(-5, Math.min(5, Math.round(extraDice)));
  const clampedThreats = Math.max(0, Math.round(extraThreats));
  const totalDice = basePool + clampedExtra + clampedThreats;

  if (totalDice <= 0) {
    return {
      basePool,
      effectiveForcePips,
      extraDice: clampedExtra,
      extraThreats: clampedThreats,
      totalDice: 0,
      isZeroDice: true,
      formula: "2d6kl",
    };
  }

  return {
    basePool,
    effectiveForcePips,
    extraDice: clampedExtra,
    extraThreats: clampedThreats,
    totalDice,
    isZeroDice: false,
    formula: `${totalDice}d6kh`,
  };
}

/**
 * Evaluate a single-threat roll's die results under Deep Cuts rules.
 *
 * - Two or more `6`s (unless `isZeroDice`) => `"critical"`
 * - Highest die `6` => `"success"`
 * - Highest die `4` or `5`:
 *   - `"failure"` when `desperate === true`
 *   - `"partial"` otherwise
 * - Highest die `1..3` => `"failure"`
 *
 * @param diceResults - Array of individual d6 results (`1..6`).
 * @param desperate - Whether the roll is Desperate (`4–5` counts as failure).
 * @param isZeroDice - Whether the roll used `2d6kl` (zero-dice rule cannot crit).
 * @returns Evaluated outcome tier.
 */
export function evaluateSingleThreatOutcome(
  diceResults: readonly number[],
  desperate: boolean,
  isZeroDice: boolean,
): RollOutcome {
  if (diceResults.length === 0) {
    return "failure";
  }

  const sixes = diceResults.filter((d) => d === 6).length;
  if (!isZeroDice && sixes >= 2) {
    return "critical";
  }

  const effectiveResult = isZeroDice ? Math.min(...diceResults) : Math.max(...diceResults);
  if (effectiveResult === 6) {
    return "success";
  }
  if (effectiveResult >= 4) {
    return desperate ? "failure" : "partial";
  }
  return "failure";
}

/**
 * Evaluate a Deep Cuts Push Roll's die results.
 *
 * @param diceResults - Array of individual d6 results (`1..6`).
 * @param isZeroDice - Whether the roll used `2d6kl`.
 * @returns Outcome tier and Stress cost (`0` on critical/6, `1` on 4–5, `2` on 1–3).
 */
export function evaluatePushRoll(
  diceResults: readonly number[],
  isZeroDice: boolean,
): { readonly outcome: RollOutcome; readonly stressCost: number } {
  const outcome = evaluateSingleThreatOutcome(diceResults, false, isZeroDice);
  switch (outcome) {
    case "critical":
    case "success":
      return { outcome, stressCost: 0 };
    case "partial":
      return { outcome, stressCost: 1 };
    case "failure":
      return { outcome, stressCost: 2 };
  }
}

/**
 * Sum the total Load of all carried `gear` items on a character, including
 * inherited Crew Armory items toggled via `carriedArmoryIds`.
 *
 * @param items - Character's embedded items (only `type === "gear"` with `system.carried === true` count).
 * @param armoryItems - Optional Crew Armory items (`type === "gear"`).
 * @param carriedArmoryIds - Optional list of carried Crew Armory item IDs (`system.load.carriedArmoryIds`).
 * @returns Total carried Load (`>= 0`).
 */
export function computeCarriedLoad(
  items: ReadonlyArray<{ readonly type: string; readonly system: Record<string, unknown> }>,
  armoryItems: ReadonlyArray<{ readonly id: string; readonly type: string; readonly system: Record<string, unknown> }> = [],
  carriedArmoryIds: readonly string[] = [],
): number {
  let total = 0;
  for (const item of items) {
    if (item.type !== "gear") continue;
    if (item.system.carried !== true) continue;
    const load = typeof item.system.load === "number" ? item.system.load : 0;
    total += Math.max(0, load);
  }
  if (armoryItems.length > 0 && carriedArmoryIds.length > 0) {
    const carriedSet = new Set(carriedArmoryIds);
    for (const item of armoryItems) {
      if (item.type !== "gear" || !carriedSet.has(item.id)) continue;
      const load = typeof item.system.load === "number" ? item.system.load : 0;
      total += Math.max(0, load);
    }
  }
  return total;
}

/**
 * Compute a character's Lifestyle rating (`Math.floor(stash / 10)`).
 *
 * @param stash - Current Stash value (`>= 0`).
 * @returns Lifestyle dice rating (`>= 0`).
 */
export function computeLifestyleRating(stash: number): number {
  return Math.floor(Math.max(0, stash) / 10);
}

/**
 * Visual classification tier for a single rolled d6 in chat output.
 */
export type DieTier = "success" | "partial" | "failure";

/**
 * Grouped display bucket of rolled dice for a single tier.
 */
export interface DieResultGroup {
  readonly tier: DieTier;
  readonly heading: string;
  readonly dice: readonly number[];
}

const DIE_TIER_DEFS: ReadonlyArray<{ readonly tier: DieTier; readonly heading: string }> = [
  { tier: "success", heading: "Success" },
  { tier: "partial", heading: "Mixed" },
  { tier: "failure", heading: "Failure" },
];

/**
 * Classify a single rolled d6 result into a visual tier.
 *
 * On normal rolls, `6` is a success, `4-5` is a mixed success, and `1-3` is a failure.
 * On Desperate Threat Rolls (`desperate === true`), `4-5` also counts as failure.
 *
 * @param value - Individual d6 roll result (`1..6`).
 * @param desperate - Whether the roll is Desperate (`4-5` shifts to failure).
 * @returns Visual tier (`"success" | "partial" | "failure"`).
 */
export function classifyDieResult(value: number, desperate: boolean): DieTier {
  if (value >= 6) return "success";
  if (value >= 4) return desperate ? "failure" : "partial";
  return "failure";
}

/**
 * Group rolled d6 results by tier for display, sorting descending and omitting empty tiers.
 *
 * @param dieResults - Raw rolled d6 results.
 * @param desperate - Whether `4-5` should be classified under Failure.
 * @returns Non-empty tier groups in display order (`Success`, `Mixed`, `Failure`).
 */
export function groupDieResults(
  dieResults: readonly number[],
  desperate: boolean,
): readonly DieResultGroup[] {
  const buckets: Record<DieTier, number[]> = {
    success: [],
    partial: [],
    failure: [],
  };
  for (const die of dieResults) {
    buckets[classifyDieResult(die, desperate)].push(die);
  }
  const groups: DieResultGroup[] = [];
  for (const def of DIE_TIER_DEFS) {
    const dice = buckets[def.tier];
    if (dice.length === 0) continue;
    dice.sort((a, b) => b - a);
    groups.push({ tier: def.tier, heading: def.heading, dice });
  }
  return groups;
}
