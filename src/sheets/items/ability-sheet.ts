import {
  ABILITY_CATEGORIES,
  FORCE_POWER_CATEGORIES,
  normalizeAbilityCategory,
} from "../../data/constants.js";
import { capitalizeLabel } from "../../logic/text.js";
import { getAbilitySystem } from "../../types/system.js";
import { enrichRichTextField, removeArrayEntry } from "../sheet-helpers.js";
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
  static override DEFAULT_OPTIONS: foundry.applications.api.ApplicationConfiguration = {
    actions: {
      addAbilityEnhancement: AbilitySheet.prototype._onAddAbilityEnhancement,
      removeAbilityEnhancement: AbilitySheet.prototype._onRemoveAbilityEnhancement,
    },
  };

  static override PARTS = {
    sheet: {
      template: "systems/disjunctus/templates/items/ability-sheet.hbs",
      scrollable: [".sheet-body"],
    },
  };

  override get prettyType(): string {
    const sys = getAbilitySystem(this.item);
    if (sys.crewAbility) return "Crew Ability";
    if (sys.forcePower) return "Force Power";
    return "Ability";
  }

  #buildCategoryOptions(isForcePower: boolean, rawCat: string): SelectOptionView[] {
    const normalized = isForcePower ? rawCat.trim() : normalizeAbilityCategory(rawCat);
    const base = isForcePower ? FORCE_POWER_CATEGORIES : ABILITY_CATEGORIES;
    return buildSelectOptionsWithFallback(
      base.map((cat) => ({ value: cat, label: cat })),
      normalized,
      normalized,
      true,
    );
  }

  #buildAbilityTypeOptions(isForcePower: boolean, current: string): SelectOptionView[] {
    const base = isForcePower ? ABILITY_TYPES_FORCE : ABILITY_TYPES_STANDARD;
    return buildSelectOptionsWithFallback(base, current, capitalizeLabel(current));
  }

  #buildAbilityRarityOptions(isForcePower: boolean, current: string): SelectOptionView[] {
    const base = isForcePower ? FORCE_RARITIES : STANDARD_RARITIES;
    return buildSelectOptionsWithFallback(
      base.map((rarity) => ({ value: rarity, label: capitalizeLabel(rarity) })),
      current,
      capitalizeLabel(current),
    );
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const sys = getAbilitySystem(this.item);
    const isCrewAbility = sys.crewAbility;
    const isForce = !isCrewAbility && sys.forcePower;
    const abilityScope: AbilityScope = isCrewAbility ? "crew" : isForce ? "force" : "character";
    const [summaryField, longDescField] = await Promise.all([
      enrichRichTextField(sys.summary, this.item, this.isEditable),
      enrichRichTextField(sys.longDesc, this.item, this.isEditable),
    ]);
    const enhancements = sys.enhancements.map((e, index) => ({
      index,
      label: e.label,
      effect: e.effect,
      unlocked: e.unlocked,
    }));

    return {
      ...this.prepareBaseContext(),
      summaryField,
      longDescField,
      isForcePower: isForce,
      isCrewAbility,
      enhancements,
      abilityScopeOptions: [
        { value: "character", label: "Character Ability", selected: abilityScope === "character" },
        { value: "force", label: "Force Power", selected: abilityScope === "force" },
        { value: "crew", label: "Crew Ability", selected: abilityScope === "crew" },
      ],
      categoryOptions: this.#buildCategoryOptions(isForce, sys.category),
      abilityTypeOptions: this.#buildAbilityTypeOptions(isForce, sys.abilityType),
      abilityRarityOptions: this.#buildAbilityRarityOptions(isForce, sys.rarity),
    };
  }

  async _onAddAbilityEnhancement(): Promise<void> {
    if (!this.isEditable) return;
    const current = getAbilitySystem(this.item).enhancements;
    await this.item.update({
      "system.enhancements": [...current, { label: "", effect: "", unlocked: false }],
    });
  }

  async _onRemoveAbilityEnhancement(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const idx = Number(target.dataset.index ?? -1);
    const next = removeArrayEntry(getAbilitySystem(this.item).enhancements, idx);
    if (next) {
      await this.item.update({ "system.enhancements": next });
    }
  }
}
