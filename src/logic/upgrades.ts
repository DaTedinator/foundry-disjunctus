/**
 * Option entry on an `upgrade` Item (`scope: "ship" | "zone"`), where selecting a
 * non-empty `effect` overrides the Upgrade's base `effects` HTML.
 */
export interface UpgradeOption {
  readonly label: string;
  readonly effect: string;
}

/**
 * Clamp Upgrade `boxes` to `1..6` and `filledBoxes` to `0..boxes`.
 *
 * @param boxes - Configured total install boxes.
 * @param filledBoxes - Currently filled install boxes.
 * @returns Clamped integer `{ boxes, filledBoxes }` pair.
 */
export function clampUpgradeBoxes(
  boxes: number,
  filledBoxes: number,
): { readonly boxes: number; readonly filledBoxes: number } {
  const clampedBoxes = Number.isFinite(boxes)
    ? Math.max(1, Math.min(6, Math.trunc(boxes)))
    : 1;
  const clampedFilled = Number.isFinite(filledBoxes)
    ? Math.max(0, Math.min(clampedBoxes, Math.trunc(filledBoxes)))
    : 0;
  return { boxes: clampedBoxes, filledBoxes: clampedFilled };
}

/**
 * Determine whether an `upgrade` Item has all required install boxes filled.
 *
 * @param boxes - Configured total install boxes (`1..6`).
 * @param filledBoxes - Currently filled install boxes (`0..boxes`).
 * @returns `true` when `filledBoxes >= boxes` after clamping.
 */
export function isUpgradeUnlocked(boxes: number, filledBoxes: number): boolean {
  const clamped = clampUpgradeBoxes(boxes, filledBoxes);
  return clamped.filledBoxes >= clamped.boxes;
}

/**
 * Resolve the active mechanical effect text for an `upgrade` Item.
 *
 * Returns the selected option's `effect` when `selectedOption` points to a valid
 * index in `options` with a non-empty `effect` string; otherwise falls back to `effects`.
 *
 * @param upgrade - Upgrade effect & option fields.
 * @returns Active effect string.
 */
export function getActiveUpgradeEffect(upgrade: {
  readonly effects?: string;
  readonly options?: ReadonlyArray<UpgradeOption>;
  readonly selectedOption?: number;
}): string {
  const options = Array.isArray(upgrade.options) ? upgrade.options : [];
  const idx =
    typeof upgrade.selectedOption === "number" && Number.isFinite(upgrade.selectedOption)
      ? Math.trunc(upgrade.selectedOption)
      : -1;
  const selected = idx >= 0 && idx < options.length ? options[idx] : undefined;
  if (selected && selected.effect.trim().length > 0) {
    return selected.effect;
  }
  return upgrade.effects ?? "";
}
