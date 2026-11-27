import {
  SHIP_UPGRADE_TYPE_LABELS,
  SHIP_UPGRADE_TYPES,
  UPGRADE_SCOPE_LABELS,
  UPGRADE_SCOPES,
} from "../../data/constants.js";
import {
  clampUpgradeBoxes,
  getActiveUpgradeEffect,
  isUpgradeUnlocked,
  type UpgradeOption,
} from "../../logic/upgrades.js";
import { removeArrayEntry } from "../sheet-helpers.js";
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
    return this.item.system.scope === "zone" ? "Zone Upgrade" : "Ship Upgrade";
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const scope = this.item.system.scope === "zone" ? "zone" : "ship";
    const isShip = scope === "ship";
    const upgradeType =
      typeof this.item.system.upgradeType === "string" ? this.item.system.upgradeType : "upgrade";
    const { boxes, filledBoxes } = clampUpgradeBoxes(
      Number(this.item.system.boxes ?? 1),
      Number(this.item.system.filledBoxes ?? 0),
    );
    const installBoxes = Array.from({ length: boxes }, (_, i) => ({
      value: i + 1,
      filled: i < filledBoxes,
    }));

    const rawOptions: UpgradeOption[] = Array.isArray(this.item.system.options)
      ? this.item.system.options.map((entry) => {
          const rec = (typeof entry === "object" && entry !== null ? entry : {}) as {
            label?: unknown;
            effect?: unknown;
          };
          return {
            label: typeof rec.label === "string" ? rec.label : "",
            effect: typeof rec.effect === "string" ? rec.effect : "",
          };
        })
      : [];

    const rawSelected = Number(this.item.system.selectedOption ?? -1);
    const selectedOption =
      Number.isFinite(rawSelected) && rawSelected >= 0 && rawSelected < rawOptions.length
        ? Math.trunc(rawSelected)
        : -1;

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

    const baseEffects = typeof this.item.system.effects === "string" ? this.item.system.effects : "";
    return {
      ...this.prepareBaseContext(),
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
    const { boxes, filledBoxes } = clampUpgradeBoxes(
      Number(this.item.system.boxes ?? 1),
      Number(this.item.system.filledBoxes ?? 0),
    );
    const nextFilled = clickedVal === filledBoxes ? filledBoxes - 1 : clickedVal;
    const clamped = clampUpgradeBoxes(boxes, nextFilled);
    await this.item.update({ "system.filledBoxes": clamped.filledBoxes });
  }

  async _onAddUpgradeOption(): Promise<void> {
    if (!this.isEditable) return;
    const current = Array.isArray(this.item.system.options)
      ? (this.item.system.options as UpgradeOption[])
      : [];
    await this.item.update({
      "system.options": [...current, { label: "", effect: "" }],
    });
  }

  async _onRemoveUpgradeOption(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const idx = Number(target.dataset.index ?? -1);
    const current = Array.isArray(this.item.system.options)
      ? (this.item.system.options as UpgradeOption[])
      : [];
    const next = removeArrayEntry(current, idx);
    if (!next) return;
    const rawSel = Number(this.item.system.selectedOption ?? -1);
    const currentSel = Number.isFinite(rawSel) ? Math.trunc(rawSel) : -1;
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
