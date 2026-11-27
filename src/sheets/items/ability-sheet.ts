import {
  ABILITY_CATEGORIES,
  FORCE_POWER_CATEGORIES,
  normalizeAbilityCategory,
} from "../../data/constants.js";
import { capitalizeLabel } from "../../logic/text.js";
import { BaseDisjunctusItemSheet, type SelectOptionView } from "./base-item-sheet.js";

type AbilityScope = "character" | "force" | "crew";

const ABILITY_TYPES_STANDARD: ReadonlyArray<{ readonly value: string; readonly label: string }> = [
  { value: "base", label: "Base" },
  { value: "upgrade", label: "Upgrade" },
  { value: "veteran", label: "Veteran" },
  { value: "unique", label: "Unique" },
];

const ABILITY_TYPES_FORCE: ReadonlyArray<{ readonly value: string; readonly label: string }> = [
  { value: "base", label: "Base" },
  { value: "upgrade", label: "Upgrade" },
  { value: "actualization", label: "Actualization" },
];

const STANDARD_RARITIES: readonly string[] = ["common", "uncommon", "rare", "unique", "special"];
const FORCE_RARITIES: readonly string[] = ["common", "uncommon", "rare", "mythic"];

function buildSelectOptionsWithFallback(
  choices: ReadonlyArray<{ readonly value: string; readonly label: string }>,
  currentValue: string,
  fallbackLabel: string,
  caseInsensitiveMatch = false,
): SelectOptionView[] {
  const options: SelectOptionView[] = choices.map((choice) => ({
    value: choice.value,
    label: choice.label,
    selected: caseInsensitiveMatch
      ? choice.value.toLowerCase() === currentValue.toLowerCase()
      : choice.value === currentValue,
  }));
  if (currentValue && !options.some((o) => o.selected)) {
    options.push({ value: currentValue, label: fallbackLabel, selected: true });
  }
  return options;
}

/**
 * Item sheet for `ability` Items (Class Abilities & Force Powers) supporting
 * Force Power toggle, discipline/category, ability type, subcategory, and rarity.
 */
export class AbilitySheet extends BaseDisjunctusItemSheet {
  static override PARTS = {
    sheet: {
      template: "systems/disjunctus/templates/items/ability-sheet.hbs",
      scrollable: [".sheet-body"],
    },
  };

  override get prettyType(): string {
    if (this.item.system.crewAbility === true) return "Crew Ability";
    if (this.item.system.forcePower === true) return "Force Power";
    return "Ability";
  }

  #buildCategoryOptions(isForcePower: boolean): SelectOptionView[] {
    const rawCat = typeof this.item.system.category === "string" ? this.item.system.category : "";
    const normalized = isForcePower ? rawCat.trim() : normalizeAbilityCategory(rawCat);
    const base = isForcePower ? FORCE_POWER_CATEGORIES : ABILITY_CATEGORIES;
    return buildSelectOptionsWithFallback(
      base.map((cat) => ({ value: cat, label: cat })),
      normalized,
      normalized,
      true,
    );
  }

  #buildAbilityTypeOptions(isForcePower: boolean): SelectOptionView[] {
    const current =
      typeof this.item.system.abilityType === "string" ? this.item.system.abilityType : "base";
    const base = isForcePower ? ABILITY_TYPES_FORCE : ABILITY_TYPES_STANDARD;
    return buildSelectOptionsWithFallback(base, current, capitalizeLabel(current));
  }

  #buildAbilityRarityOptions(isForcePower: boolean): SelectOptionView[] {
    const current = typeof this.item.system.rarity === "string" ? this.item.system.rarity : "common";
    const base = isForcePower ? FORCE_RARITIES : STANDARD_RARITIES;
    return buildSelectOptionsWithFallback(
      base.map((rarity) => ({ value: rarity, label: capitalizeLabel(rarity) })),
      current,
      capitalizeLabel(current),
    );
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const isCrewAbility = this.item.system.crewAbility === true;
    const isForce = !isCrewAbility && this.item.system.forcePower === true;
    const abilityScope: AbilityScope = isCrewAbility ? "crew" : isForce ? "force" : "character";
    return {
      ...this.prepareBaseContext(),
      isForcePower: isForce,
      isCrewAbility,
      abilityScopeOptions: [
        { value: "character", label: "Character Ability", selected: abilityScope === "character" },
        { value: "force", label: "Force Power", selected: abilityScope === "force" },
        { value: "crew", label: "Crew Ability", selected: abilityScope === "crew" },
      ],
      categoryOptions: this.#buildCategoryOptions(isForce),
      abilityTypeOptions: this.#buildAbilityTypeOptions(isForce),
      abilityRarityOptions: this.#buildAbilityRarityOptions(isForce),
    };
  }
}
