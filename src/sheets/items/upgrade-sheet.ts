import {
  SHIP_UPGRADE_TYPE_LABELS,
  SHIP_UPGRADE_TYPES,
  UPGRADE_SCOPE_LABELS,
  UPGRADE_SCOPES,
} from "../../data/constants.js";
import {
  getActiveUpgradeEffect,
  isUpgradeUnlocked,
} from "../../logic/upgrades.js";
import { getUpgradeSystem } from "../../types/system.js";
import { enrichRichTextField, removeArrayEntry } from "../sheet-helpers.js";
import { BaseDisjunctusItemSheet, type SelectOptionView } from "./base-item-sheet.js";

/**
 * Item sheet for unified `upgrade` Items (`scope: "ship" | "zone"`).
 * Supports scope & Ship subtype selection, 1–6 install boxes with clickable progress pips,
 * Fine toggle, Summary/Mechanical Effects/Description prose mirrors, and selectable
 * variant options that override base mechanical effects when chosen.
 */
export class UpgradeSheet extends BaseDisjunctusItemSheet {
  static override DEFAULT_OPTIONS: foundry.applications.api.ApplicationConfiguration = {
    actions: {
      setUpgradePip: UpgradeSheet.prototype._onSetUpgradePip,
      addUpgradeOption: UpgradeSheet.prototype._onAddUpgradeOption,
      removeUpgradeOption: UpgradeSheet.prototype._onRemoveUpgradeOption,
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
      boxes,
      filledBoxes,
      options: rawOptions,
      selectedOption,
      effects: baseEffects,
    } = sys;
    const isShip = scope === "ship";
    const installBoxes = Array.from({ length: boxes }, (_, i) => ({
      value: i + 1,
      filled: i < filledBoxes,
    }));

    const scopeOptions: SelectOptionView[] = UPGRADE_SCOPES.map((val) => ({
      value: val,
      label: UPGRADE_SCOPE_LABELS[val],
      selected: val === scope,
    }));

    const upgradeTypeOptions: SelectOptionView[] = SHIP_UPGRADE_TYPES.map((val) => ({
      value: val,
      label: SHIP_UPGRADE_TYPE_LABELS[val],
      selected: val === upgradeType,
    }));

    const boxCountOptions = [1, 2, 3, 4, 5, 6].map((n) => ({
      value: n,
      label: String(n),
      selected: n === boxes,
    }));

    const optionsView = rawOptions.map((opt, index) => ({
      index,
      label: opt.label,
      effect: opt.effect,
      selected: selectedOption === index,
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
      boxes,
      filledBoxes,
      installBoxes,
      unlocked: isUpgradeUnlocked(boxes, filledBoxes),
      scopeOptions,
      upgradeTypeOptions,
      boxCountOptions,
      options: optionsView,
      selectedOption,
      noneSelected: selectedOption < 0,
      activeEffect: getActiveUpgradeEffect({
        effects: baseEffects,
        options: rawOptions,
        selectedOption,
      }),
    };
  }

  async _onSetUpgradePip(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const clickedVal = Number(target.dataset.value ?? 0);
    if (!clickedVal) return;
    const { boxes, filledBoxes } = getUpgradeSystem(this.item);
    const nextFilled = clickedVal === filledBoxes ? filledBoxes - 1 : clickedVal;
    const clampedFilled = Math.max(0, Math.min(boxes, nextFilled));
    await this.item.update({ "system.filledBoxes": clampedFilled });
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
}
