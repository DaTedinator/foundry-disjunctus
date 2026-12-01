/**
 * Option entry on an `upgrade` Item (`scope: "ship" | "zone"`), where selecting a
 * non-empty `effect` overrides the Upgrade's base `effects` HTML.
 */
export interface UpgradeOption {
  readonly label: string;
  readonly effect: string;
}

/**
 * Additive, independently unlockable enhancement on an Ability, Force Power, or Upgrade.
 */
export interface EnhancementEntry {
  readonly label: string;
  readonly effect: string;
  readonly unlocked: boolean;
}

/**
 * A single upgrade Improvement tier containing 1+ mutually exclusive choices.
 * When unlocked with a valid `selectedOption`, the highest unlocked tier overrides
 * base effects and base options.
 */
export interface UpgradeImprovementTier {
  readonly options: readonly UpgradeOption[];
  readonly selectedOption: number;
  readonly unlocked: boolean;
}

/**
 * Resolve the highest unlocked `UpgradeImprovementTier` with a selected option.
 *
 * @param improvements - Ordered array of upgrade Improvement tiers (lowest to highest).
 * @returns Highest active improvement tier selection, or `null` if none is unlocked & selected.
 */
export function getActiveUpgradeImprovement(
  improvements: readonly UpgradeImprovementTier[],
): { readonly tierIndex: number; readonly label: string; readonly effect: string } | null {
  for (let i = improvements.length - 1; i >= 0; i--) {
    const tier = improvements[i];
    if (!tier || !tier.unlocked) continue;
    const idx = Number.isFinite(tier.selectedOption) ? Math.trunc(tier.selectedOption) : -1;
    const chosen = idx >= 0 && idx < tier.options.length ? tier.options[idx] : undefined;
    if (chosen && (chosen.effect.trim().length > 0 || chosen.label.trim().length > 0)) {
      return {
        tierIndex: i,
        label: chosen.label,
        effect: chosen.effect,
      };
    }
  }
  return null;
}

/**
 * Resolve the active mechanical effect text for an `upgrade` Item.
 *
 * Precedence:
 * 1. Highest unlocked improvement tier's selected choice effect (if non-empty).
 * 2. Selected base option's `effect` (if non-empty).
 * 3. Base `summary` fallback.
 *
 * @param upgrade - Upgrade summary, option, and improvement tier fields.
 * @returns Active effect string.
 */
export function getActiveUpgradeEffect(upgrade: {
  readonly summary?: string;
  readonly options?: readonly UpgradeOption[];
  readonly selectedOption?: number;
  readonly improvements?: readonly UpgradeImprovementTier[];
}): string {
  const improvements = Array.isArray(upgrade.improvements) ? upgrade.improvements : [];
  const activeImprovement = getActiveUpgradeImprovement(improvements);
  if (activeImprovement && activeImprovement.effect.trim().length > 0) {
    return activeImprovement.effect;
  }

  const options = Array.isArray(upgrade.options) ? upgrade.options : [];
  const idx =
    typeof upgrade.selectedOption === "number" && Number.isFinite(upgrade.selectedOption)
      ? Math.trunc(upgrade.selectedOption)
      : -1;
  const selected = idx >= 0 && idx < options.length ? options[idx] : undefined;
  if (selected && selected.effect.trim().length > 0) {
    return selected.effect;
  }
  return upgrade.summary ?? "";
}

/**
 * Resolve the active selected label for an `upgrade` Item card header (`Name (Label)`),
 * preferring the highest unlocked improvement's chosen label over base `selectedOption`.
 *
 * @param upgrade - Upgrade option and improvement tier fields.
 * @returns Selected option/improvement label, or `""` if none active.
 */
export function getActiveUpgradeLabel(upgrade: {
  readonly options?: readonly UpgradeOption[];
  readonly selectedOption?: number;
  readonly improvements?: readonly UpgradeImprovementTier[];
}): string {
  const improvements = Array.isArray(upgrade.improvements) ? upgrade.improvements : [];
  const activeImprovement = getActiveUpgradeImprovement(improvements);
  if (activeImprovement && activeImprovement.label.trim().length > 0) {
    return activeImprovement.label;
  }

  const options = Array.isArray(upgrade.options) ? upgrade.options : [];
  const idx =
    typeof upgrade.selectedOption === "number" && Number.isFinite(upgrade.selectedOption)
      ? Math.trunc(upgrade.selectedOption)
      : -1;
  return idx >= 0 && idx < options.length ? (options[idx]?.label ?? "") : "";
}

/**
 * Return only unlocked enhancements from an Ability or Upgrade `enhancements` array.
 *
 * @param enhancements - Configured `EnhancementEntry` list.
 * @returns New array containing only unlocked enhancements.
 */
export function getUnlockedEnhancements(
  enhancements: readonly EnhancementEntry[],
): EnhancementEntry[] {
  return enhancements.filter((e) => e.unlocked);
}
