import { ATTRIBUTE_ACTIONS, ATTRIBUTE_KEYS, type AttributeKey } from "../../data/constants.js";
import { capitalizeLabel } from "../../logic/text.js";
import { getClassSystem, type ClassKitEntry } from "../../types/system.js";
import {
  addStringTag,
  removeArrayEntry,
  removeStringTag,
  updateArrayEntry,
} from "../sheet-helpers.js";
import { BaseDisjunctusItemSheet } from "./base-item-sheet.js";

/**
 * Item sheet for `class` Items (Playbooks) supporting Main tab action selection,
 * per-Kit starting pips & items, Starting Abilities, Starting Items/Skills, and
 * Starting Contact Tags.
 */
export class ClassSheet extends BaseDisjunctusItemSheet {
  #activeClassTab = "main";

  static override DEFAULT_OPTIONS: foundry.applications.api.ApplicationConfiguration = {
    actions: {
      addContactTag: ClassSheet.prototype._onAddContactTag,
      removeContactTag: ClassSheet.prototype._onRemoveContactTag,
      switchClassTab: ClassSheet.prototype._onSwitchClassTab,
      addClassKit: ClassSheet.prototype._onAddClassKit,
      deleteClassKit: ClassSheet.prototype._onDeleteClassKit,
      toggleClassAction: ClassSheet.prototype._onToggleClassAction,
      setKitActionPip: ClassSheet.prototype._onSetKitActionPip,
      removeLinkedItem: ClassSheet.prototype._onRemoveLinkedItem,
      toggleStartingItemFine: ClassSheet.prototype._onToggleStartingItemFine,
      removeKitStartingItem: ClassSheet.prototype._onRemoveKitStartingItem,
      toggleKitStartingItemFine: ClassSheet.prototype._onToggleKitStartingItemFine,
    },
  };

  static override PARTS = {
    sheet: {
      template: "systems/disjunctus/templates/items/class-sheet.hbs",
      scrollable: [".sheet-body"],
    },
  };

  #getKits(): readonly ClassKitEntry[] {
    return getClassSystem(this.item).kits;
  }

  protected override getActiveKitIndex(): number | null {
    return this.#resolveActiveKitIndex(this.#getKits());
  }

  #resolveActiveKitIndex(kits: readonly ClassKitEntry[]): number | null {
    if (!this.#activeClassTab.startsWith("kit-")) return null;
    const idx = Number(this.#activeClassTab.slice(4));
    if (!Number.isInteger(idx) || idx < 0 || idx >= kits.length) {
      this.#activeClassTab = "main";
      return null;
    }
    return idx;
  }

  #buildClassMainAttributes(): Array<Record<string, unknown>> {
    const sys = getClassSystem(this.item);
    return ATTRIBUTE_KEYS.map((attrKey) => {
      const list = sys[attrKey];
      const actions = ATTRIBUTE_ACTIONS[attrKey].map((actionKey) => ({
        key: actionKey,
        label: capitalizeLabel(actionKey),
        included: list.some((e) => e.action.trim().toLowerCase() === actionKey),
      }));
      return {
        key: attrKey,
        label: capitalizeLabel(attrKey),
        actions,
      };
    });
  }

  #buildKitAttributes(kit: ClassKitEntry): Array<Record<string, unknown>> {
    const sys = getClassSystem(this.item);
    return ATTRIBUTE_KEYS.map((attrKey) => {
      const list = sys[attrKey];
      const actions = ATTRIBUTE_ACTIONS[attrKey]
        .filter((actionKey) => list.some((e) => e.action.trim().toLowerCase() === actionKey))
        .map((actionKey) => {
          const kitEntry = kit.actions.find((e) => e.action.trim().toLowerCase() === actionKey);
          const pips = kitEntry?.pips ?? 0;
          return {
            key: actionKey,
            label: capitalizeLabel(actionKey),
            pips,
            boxes: [1, 2].map((val) => ({ value: val, filled: val <= pips })),
          };
        });
      return {
        key: attrKey,
        label: capitalizeLabel(attrKey),
        actions,
      };
    }).filter((col) => col.actions.length > 0);
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const sys = getClassSystem(this.item);
    const kits = sys.kits;
    const activeKitIdx = this.#resolveActiveKitIndex(kits);
    const activeKit = activeKitIdx !== null ? (kits[activeKitIdx] ?? null) : null;
    const activeKitView = activeKit
      ? {
          index: activeKitIdx,
          name: activeKit.name,
          attributes: this.#buildKitAttributes(activeKit),
          startingItems: await this.resolveStartingItemChips(activeKit.startingItems),
        }
      : null;

    const natureFirst = sys.nature[0] ?? "";
    const natureSecond = sys.nature[1] ?? "";
    const hasAnyNature = Boolean(natureFirst.trim() || natureSecond.trim());

    return {
      ...this.prepareBaseContext(),
      natureText: sys.nature.join(" & "),
      natureFirst,
      natureSecond,
      hasAnyNature,
      classMainAttributes: this.#buildClassMainAttributes(),
      activeClassTab: this.#activeClassTab,
      isClassMainTab: this.#activeClassTab === "main",
      classKits: kits.map((k, idx) => ({
        index: idx,
        tabKey: `kit-${idx}`,
        name: k.name || `Kit ${idx + 1}`,
        active: this.#activeClassTab === `kit-${idx}`,
      })),
      activeKitView,
      startingAbilities: await this.resolveChipList(sys.startingAbilities),
      startingItems: await this.resolveStartingItemChips(sys.startingItems),
    };
  }

  override async _onDropDocument(event: DragEvent, document: Actor | Item): Promise<unknown> {
    if (!this.isEditable || document.documentName !== "Item") {
      return super._onDropDocument?.(event, document) ?? null;
    }

    const dropped = document as Item;
    if (dropped.uuid === this.item.uuid) return null;
    const sys = getClassSystem(this.item);

    if (dropped.type === "ability") {
      const chips = await this.resolveChipList(sys.startingAbilities);
      const current = sys.startingAbilities;
      if (!chips.some((c) => c.raw === dropped.uuid || c.uuid === dropped.uuid)) {
        await this.item.update({ "system.startingAbilities": [...current, dropped.uuid] });
      }
      return dropped;
    }

    if (dropped.type === "gear" || dropped.type === "skill") {
      const kits = sys.kits;
      const kitIdx = this.#resolveActiveKitIndex(kits);
      if (kitIdx !== null && kits[kitIdx]) {
        const targetKit = kits[kitIdx];
        const chips = await this.resolveStartingItemChips(targetKit.startingItems);
        if (!chips.some((c) => c.raw === dropped.uuid || c.uuid === dropped.uuid)) {
          const nextKits = kits.map((k, i) =>
            i === kitIdx
              ? { ...k, startingItems: [...k.startingItems, { item: dropped.uuid, fine: false }] }
              : k,
          );
          await this.item.update({ "system.kits": nextKits });
        }
      } else {
        const chips = await this.resolveStartingItemChips(sys.startingItems);
        const current = sys.startingItems;
        if (!chips.some((c) => c.raw === dropped.uuid || c.uuid === dropped.uuid)) {
          await this.item.update({
            "system.startingItems": [...current, { item: dropped.uuid, fine: false }],
          });
        }
      }
      return dropped;
    }

    return null;
  }

  async _onAddContactTag(): Promise<void> {
    await addStringTag(this.item, "contactTags", "Add Contact Tag", "e.g., criminal, tech");
  }

  async _onRemoveContactTag(_event: Event, target: HTMLElement): Promise<void> {
    await removeStringTag(this.item, "contactTags", Number(target.dataset.index ?? -1));
  }

  async _onSwitchClassTab(_event: Event, target: HTMLElement): Promise<void> {
    const tabKey = target.dataset.classTab;
    if (!tabKey) return;
    this.#activeClassTab = tabKey;
    await this.render();
  }

  async _onAddClassKit(): Promise<void> {
    const kits = this.#getKits();
    const nextKits: ClassKitEntry[] = [
      ...kits,
      { name: `Kit ${kits.length + 1}`, actions: [], startingItems: [] },
    ];
    this.#activeClassTab = `kit-${kits.length}`;
    await this.item.update({ "system.kits": nextKits });
  }

  async _onDeleteClassKit(): Promise<void> {
    const kits = this.#getKits();
    const kitIdx = this.#resolveActiveKitIndex(kits);
    if (kitIdx === null) return;
    const nextKits = removeArrayEntry(kits, kitIdx);
    this.#activeClassTab = "main";
    if (nextKits) await this.item.update({ "system.kits": nextKits });
  }

  async _onToggleClassAction(_event: Event, target: HTMLElement): Promise<void> {
    const attrKey = target.dataset.attribute as AttributeKey | undefined;
    const actionKey = target.dataset.actionKey;
    if (!attrKey || !actionKey || !ATTRIBUTE_KEYS.includes(attrKey)) return;

    const current = getClassSystem(this.item)[attrKey];
    const exists = current.some((e) => e.action.trim().toLowerCase() === actionKey);
    const next = exists
      ? current.filter((e) => e.action.trim().toLowerCase() !== actionKey)
      : [...current, { action: capitalizeLabel(actionKey), pips: 0 }];
    await this.item.update({ [`system.${attrKey}`]: next });
  }

  async _onSetKitActionPip(_event: Event, target: HTMLElement): Promise<void> {
    const actionKey = target.dataset.actionKey;
    const clickedVal = Number(target.dataset.value ?? 0);
    const kits = this.#getKits();
    const kitIdx = this.#resolveActiveKitIndex(kits);
    if (!actionKey || !clickedVal || kitIdx === null || !kits[kitIdx]) return;

    const kit = kits[kitIdx];
    const existing = kit.actions.find((e) => e.action.trim().toLowerCase() === actionKey);
    const currentPips = existing?.pips ?? 0;
    const nextPips = clickedVal === 1 && currentPips === 1 ? 0 : clickedVal;

    const nextActions = existing
      ? kit.actions
          .map((e) => (e.action.trim().toLowerCase() === actionKey ? { ...e, pips: nextPips } : e))
          .filter((e) => e.pips > 0)
      : [...kit.actions, { action: capitalizeLabel(actionKey), pips: nextPips }];

    const nextKits = kits.map((k, i) => (i === kitIdx ? { ...k, actions: nextActions } : k));
    await this.item.update({ "system.kits": nextKits });
  }

  async _onRemoveLinkedItem(_event: Event, target: HTMLElement): Promise<void> {
    const field = target.dataset.field;
    if (!field) return;
    await this.removeLinkedItemAt(field, Number(target.dataset.index ?? -1));
  }

  async _onToggleStartingItemFine(_event: Event, target: HTMLElement): Promise<void> {
    await this.toggleStartingItemFineAt(Number(target.dataset.index ?? -1));
  }

  async _onRemoveKitStartingItem(_event: Event, target: HTMLElement): Promise<void> {
    const idx = Number(target.dataset.index ?? -1);
    const kits = this.#getKits();
    const kitIdx = this.#resolveActiveKitIndex(kits);
    if (kitIdx === null || !kits[kitIdx]) return;
    const nextItems = removeArrayEntry(kits[kitIdx].startingItems, idx);
    if (!nextItems) return;
    const nextKits = kits.map((k, i) => (i === kitIdx ? { ...k, startingItems: nextItems } : k));
    await this.item.update({ "system.kits": nextKits });
  }

  async _onToggleKitStartingItemFine(_event: Event, target: HTMLElement): Promise<void> {
    const idx = Number(target.dataset.index ?? -1);
    const kits = this.#getKits();
    const kitIdx = this.#resolveActiveKitIndex(kits);
    if (kitIdx === null || !kits[kitIdx]) return;
    const nextItems = updateArrayEntry(kits[kitIdx].startingItems, idx, (entry) => ({
      ...entry,
      fine: !entry.fine,
    }));
    if (!nextItems) return;
    const nextKits = kits.map((k, i) => (i === kitIdx ? { ...k, startingItems: nextItems } : k));
    await this.item.update({ "system.kits": nextKits });
  }
}
