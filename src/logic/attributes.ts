import {
  TRADITION_ATTRIBUTES,
  type Alignment,
  type AttributeKey,
} from "../data/constants.js";

/**
 * Runtime shape of a single Action's pip state.
 */
export interface ActionState {
  readonly pips: number;
  readonly forcePips: number;
}

export type AttributeLabelMode = "heritage" | "original" | "custom";

/**
 * Runtime shape of an Attribute block.
 */
export interface AttributeState {
  readonly key: AttributeKey;
  readonly traditionLabel: string;
  readonly labelMode?: AttributeLabelMode;
  readonly customLabel?: string;
  readonly reclaimed: boolean;
  readonly bonus?: number;
  readonly pushBonus: number;
  readonly actions: Record<string, ActionState>;
}

/**
 * Action pip caps for a character based on Force sensitivity and Actualization.
 */
export interface ActionPipCaps {
  readonly maxNormalPips: number;
  readonly maxForcePips: number;
  readonly maxTotalPips: number;
}

/**
 * Compute the normal, Force, and combined pip caps for a character's actions.
 *
 * Non-Force-sensitive characters cap normal pips at 3 with 0 Force pips.
 * Force-sensitive characters cap normal pips at 2, with up to 1 Force pip
 * before Actualization and 2 Force pips after Actualization (total cap 4).
 *
 * @param forceSensitive - Whether the character is Force-sensitive.
 * @param actualized - Whether the character has completed all 3 Heritage tenets.
 * @returns Immutable pip cap limits for actions.
 */
export function getActionCaps(forceSensitive: boolean, actualized: boolean): ActionPipCaps {
  if (!forceSensitive) {
    return {
      maxNormalPips: 3,
      maxForcePips: 0,
      maxTotalPips: 3,
    };
  }

  const maxForcePips = actualized ? 2 : 1;
  return {
    maxNormalPips: 2,
    maxForcePips,
    maxTotalPips: 2 + maxForcePips,
  };
}

/**
 * Calculate an Attribute's rating for Resistance / Push rolls.
 *
 * Force pips are explicitly excluded so Force enhancement does not inflate
 * base Attribute ratings. Any Attribute bonus (`0..2`) is added on top.
 *
 * @param actions - Map of action keys to their current pip states.
 * @param bonus - Optional Attribute bonus (`0..2`).
 * @returns Attribute rating (`0..7`).
 */
export function computeAttributeRating(
  actions: Readonly<Record<string, ActionState>>,
  bonus = 0,
): number {
  let rating = 0;
  for (const action of Object.values(actions)) {
    if (action.pips > 0) {
      rating += 1;
    }
  }
  return rating + Math.max(0, bonus);
}

/**
 * Resolve the display label for an Attribute based on `labelMode`, `reclaimed`,
 * `traditionLabel`, and `customLabel`.
 *
 * @param attribute - The Attribute state.
 * @returns Display name such as `"Fear"`, `"Insight"`, or a custom label.
 */
export function getAttributeDisplayName(
  attribute: Pick<AttributeState, "key" | "traditionLabel" | "labelMode" | "customLabel" | "reclaimed">,
): string {
  const original = attribute.key.charAt(0).toUpperCase() + attribute.key.slice(1);
  if (attribute.labelMode === "custom" && attribute.customLabel?.trim()) {
    return attribute.customLabel.trim();
  }
  if (attribute.labelMode === "original" || attribute.reclaimed) {
    return original;
  }
  return attribute.traditionLabel.trim().length > 0 ? attribute.traditionLabel : original;
}

/**
 * Look up the Tradition replacement labels for a given Heritage alignment.
 *
 * @param alignment - Heritage alignment (`"light" | "dark" | "gray"`).
 * @returns New record mapping each `AttributeKey` to its Tradition label.
 */
export function mapTraditionAttributes(alignment: Alignment): Record<AttributeKey, string> {
  return { ...TRADITION_ATTRIBUTES[alignment] };
}
