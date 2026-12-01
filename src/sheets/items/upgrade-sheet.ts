import {
  SHIP_UPGRADE_TYPE_LABELS,
  SHIP_UPGRADE_TYPES,
  UPGRADE_SCOPE_LABELS,
  UPGRADE_SCOPES,
  ZONE_UPGRADE_TYPE_LABELS,
  ZONE_UPGRADE_TYPES,
} from "../../data/constants.js";
import { getActiveUpgradeEffect } from "../../logic/upgrades.js";
import { getUpgradeSystem } from "../../types/system.js";
import { enrichRichTextField, removeArrayEntry } from "../sheet-helpers.js";
import { BaseDisjunctusItemSheet, type SelectOptionView } from "./base-item-sheet.js";

/**
 * Item sheet for unified `upgrade` Items (`scope: "ship" | "zone"`).
 * Supports scope & Ship/Zone subtype selection, single boolean Installed toggle,
 * Fine toggle, Summary/Mechanical Effects/Description prose mirrors, selectable variant
 * options, multi-tier branching improvements, and additive enhancements.
 */
export class UpgradeSheet extends BaseDisjunctusItemSheet {
  static override DEFAULT_OPTIONS: foundry.applications.api.ApplicationConfiguration = {
    actions: {
      toggleUpgradeUnlocked: UpgradeSheet.prototype._onToggleUpgradeUnlocked,
      addUpgradeOption: UpgradeSheet.prototype._onAddUpgradeOption,
      removeUpgradeOption: UpgradeSheet.prototype._onRemoveUpgradeOption,
      addUpgradeImprovement: UpgradeSheet.prototype._onAddUpgradeImprovement,
      removeUpgradeImprovement: UpgradeSheet.prototype._onRemoveUpgradeImprovement,
      addImprovementChoice: UpgradeSheet.prototype._onAddImprovementChoice,
      removeImprovementChoice: UpgradeSheet.prototype._onRemoveImprovementChoice,
      addUpgradeEnhancement: UpgradeSheet.prototype._onAddUpgradeEnhancement,
      removeUpgradeEnhancement: UpgradeSheet.prototype._onRemoveUpgradeEnhancement,
    },
  };

  static override PARTS = {
    sheet: {
      template: "systems/disjunctus/templates/items/upgrade-sheet.hbs",
      scrollable: [".sheet-body"],
    },
  };

  override get prettyType(): string {
    return getUpgradeSystem(this.item).scope === "zone" ? "Zone Upgrade" : "Ship Upgrade";
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const sys = getUpgradeSystem(this.item);
    const {
      scope,
      upgradeType,
      unlocked,
      options: rawOptions,
      selectedOption,
      improvements: rawImprovements,
      enhancements: rawEnhancements,
      effects: baseEffects,
    } = sys;
    const isShip = scope === "ship";

    const scopeOptions: SelectOptionView[] = UPGRADE_SCOPES.map((val) => ({
      value: val,
      label: UPGRADE_SCOPE_LABELS[val],
      selected: val === scope,
    }));

    const upgradeTypeOptions: SelectOptionView[] = isShip
      ? SHIP_UPGRADE_TYPES.map((val) => ({
          value: val,
          label: SHIP_UPGRADE_TYPE_LABELS[val],
          selected: val === upgradeType,
        }))
      : ZONE_UPGRADE_TYPES.map((val) => ({
          value: val,
          label: ZONE_UPGRADE_TYPE_LABELS[val],
          selected: val === upgradeType,
        }));

    const optionsView = rawOptions.map((opt, index) => ({
      index,
      label: opt.label,
      effect: opt.effect,
      selected: selectedOption === index,
    }));

    const improvementsView = rawImprovements.map((tier, tierIndex) => ({
      tierIndex,
      tierNumber: tierIndex + 1,
      unlocked: tier.unlocked,
      selectedOption: tier.selectedOption,
      noneSelected: tier.selectedOption < 0,
      options: tier.options.map((opt, optIndex) => ({
        tierIndex,
        optIndex,
        label: opt.label,
        effect: opt.effect,
        selected: tier.selectedOption === optIndex,
      })),
    }));

    const enhancementsView = rawEnhancements.map((enh, index) => ({
      index,
      label: enh.label,
      effect: enh.effect,
      unlocked: enh.unlocked,
    }));

    const [summaryField, effectsField, descriptionField] = await Promise.all([
      enrichRichTextField(sys.summary, this.item, this.isEditable),
      enrichRichTextField(baseEffects, this.item, this.isEditable),
      enrichRichTextField(sys.description, this.item, this.isEditable),
    ]);

    return {
      ...this.prepareBaseContext(),
      summaryField,
      effectsField,
      descriptionField,
      scope,
      isShip,
      isZone: !isShip,
      unlocked,
      scopeOptions,
      upgradeTypeOptions,
      options: optionsView,
      selectedOption,
      noneSelected: selectedOption < 0,
      improvements: improvementsView,
      enhancements: enhancementsView,
      activeEffect: getActiveUpgradeEffect(sys),
    };
  }

  async _onToggleUpgradeUnlocked(): Promise<void> {
    if (!this.isEditable) return;
    const current = getUpgradeSystem(this.item).unlocked;
    await this.item.update({ "system.unlocked": !current });
  }

  async _onAddUpgradeOption(): Promise<void> {
    if (!this.isEditable) return;
    const current = getUpgradeSystem(this.item).options;
    await this.item.update({
      "system.options": [...current, { label: "", effect: "" }],
    });
  }

  async _onRemoveUpgradeOption(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const idx = Number(target.dataset.index ?? -1);
    const { options: current, selectedOption: currentSel } = getUpgradeSystem(this.item);
    const next = removeArrayEntry(current, idx);
    if (!next) return;
    let nextSel = currentSel;
    if (currentSel === idx) {
      nextSel = -1;
    } else if (currentSel > idx) {
      nextSel = currentSel - 1;
    }
    nextSel = Math.max(-1, Math.min(next.length - 1, nextSel));
    await this.item.update({
      "system.options": next,
      "system.selectedOption": nextSel,
    });
  }

  async _onAddUpgradeImprovement(): Promise<void> {
    if (!this.isEditable) return;
    const current = getUpgradeSystem(this.item).improvements;
    await this.item.update({
      "system.improvements": [
        ...current,
        { options: [{ label: "", effect: "" }], selectedOption: -1, unlocked: false },
      ],
    });
  }

  async _onRemoveUpgradeImprovement(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const tierIdx = Number(target.dataset.tierIndex ?? -1);
    const next = removeArrayEntry(getUpgradeSystem(this.item).improvements, tierIdx);
    if (next) {
      await this.item.update({ "system.improvements": next });
    }
  }

  async _onAddImprovementChoice(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const tierIdx = Number(target.dataset.tierIndex ?? -1);
    const current = getUpgradeSystem(this.item).improvements;
    if (tierIdx < 0 || tierIdx >= current.length) return;
    const next = current.map((tier, i) =>
      i === tierIdx
        ? { ...tier, options: [...tier.options, { label: "", effect: "" }] }
        : tier,
    );
    await this.item.update({ "system.improvements": next });
  }

  async _onRemoveImprovementChoice(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const tierIdx = Number(target.dataset.tierIndex ?? -1);
    const optIdx = Number(target.dataset.optIndex ?? -1);
    const current = getUpgradeSystem(this.item).improvements;
    const tier = current[tierIdx];
    if (!tier) return;
    const nextOpts = removeArrayEntry(tier.options, optIdx);
    if (!nextOpts) return;
    let nextSel = tier.selectedOption;
    if (nextSel === optIdx) nextSel = -1;
    else if (nextSel > optIdx) nextSel = nextSel - 1;
    nextSel = Math.max(-1, Math.min(nextOpts.length - 1, nextSel));
    const next = current.map((t, i) =>
      i === tierIdx ? { ...t, options: nextOpts, selectedOption: nextSel } : t,
    );
    await this.item.update({ "system.improvements": next });
  }

  async _onAddUpgradeEnhancement(): Promise<void> {
    if (!this.isEditable) return;
    const current = getUpgradeSystem(this.item).enhancements;
    await this.item.update({
      "system.enhancements": [...current, { label: "", effect: "", unlocked: false }],
    });
  }

  async _onRemoveUpgradeEnhancement(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const idx = Number(target.dataset.index ?? -1);
    const next = removeArrayEntry(getUpgradeSystem(this.item).enhancements, idx);
    if (next) {
      await this.item.update({ "system.enhancements": next });
    }
  }
}
