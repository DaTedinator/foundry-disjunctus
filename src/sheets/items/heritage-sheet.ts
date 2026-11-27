import { BaseDisjunctusItemSheet } from "./base-item-sheet.js";

/**
 * Item sheet for `heritage` Items (Force Traditions) managing alignment, Tenets,
 * Starting Force Powers, Starting Items/Skills, and GM-only Fulfillment Ability.
 */
export class HeritageSheet extends BaseDisjunctusItemSheet {
  static override DEFAULT_OPTIONS: foundry.applications.api.ApplicationConfiguration = {
    actions: {
      removeLinkedItem: HeritageSheet.prototype._onRemoveLinkedItem,
      toggleStartingItemFine: HeritageSheet.prototype._onToggleStartingItemFine,
      clearFulfilmentAbility: HeritageSheet.prototype._onClearFulfilmentAbility,
    },
  };

  static override PARTS = {
    sheet: {
      template: "systems/disjunctus/templates/items/heritage-sheet.hbs",
      scrollable: [".sheet-body"],
    },
  };

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return {
      ...this.prepareBaseContext(),
      startingPowers: await this.resolveChipList(this.item.system.startingPowers),
      startingItems: await this.resolveStartingItemChips(this.item.system.startingItems),
      fulfilmentLink: await this.resolveSingleLink(this.item.system.fulfilmentAbility, ["ability"]),
    };
  }

  override async _onDropDocument(event: DragEvent, document: Actor | Item): Promise<unknown> {
    if (!this.isEditable || document.documentName !== "Item") {
      return super._onDropDocument?.(event, document) ?? null;
    }

    const dropped = document as Item;
    if (dropped.uuid === this.item.uuid) return null;

    const dropTarget = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-drop-zone]");
    const zone = dropTarget?.dataset.dropZone ?? "";

    if (zone === "fulfilment" && dropped.type === "ability") {
      await this.item.update({ "system.fulfilmentAbility": dropped.uuid });
      return dropped;
    }

    if (dropped.type === "ability") {
      const chips = await this.resolveChipList(this.item.system.startingPowers);
      const current = Array.isArray(this.item.system.startingPowers)
        ? (this.item.system.startingPowers as string[])
        : [];
      if (!chips.some((c) => c.raw === dropped.uuid || c.uuid === dropped.uuid)) {
        await this.item.update({ "system.startingPowers": [...current, dropped.uuid] });
      }
      return dropped;
    }

    if (dropped.type === "gear" || dropped.type === "skill") {
      const current = await this.resolveStartingItemChips(this.item.system.startingItems);
      const rawArr = Array.isArray(this.item.system.startingItems)
        ? (this.item.system.startingItems as Array<{ item: string; fine: boolean }>)
        : [];
      if (!current.some((c) => c.raw === dropped.uuid || c.uuid === dropped.uuid)) {
        await this.item.update({
          "system.startingItems": [...rawArr, { item: dropped.uuid, fine: false }],
        });
      }
      return dropped;
    }

    return null;
  }

  async _onRemoveLinkedItem(_event: Event, target: HTMLElement): Promise<void> {
    const field = target.dataset.field;
    if (!field) return;
    await this.removeLinkedItemAt(field, Number(target.dataset.index ?? -1));
  }

  async _onToggleStartingItemFine(_event: Event, target: HTMLElement): Promise<void> {
    await this.toggleStartingItemFineAt(Number(target.dataset.index ?? -1));
  }

  async _onClearFulfilmentAbility(): Promise<void> {
    await this.item.update({ "system.fulfilmentAbility": "" });
  }
}
