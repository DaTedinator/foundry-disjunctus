import { getGearSystem } from "../../types/system.js";
import { addStringTag, enrichRichTextField, removeStringTag } from "../sheet-helpers.js";
import { BaseDisjunctusItemSheet } from "./base-item-sheet.js";

/**
 * Item sheet for `gear` Items supporting Load selection, Rarity, Fine toggle,
 * Tags, and drag-and-drop `dependsOn` item prerequisites.
 */
export class GearSheet extends BaseDisjunctusItemSheet {
  static override DEFAULT_OPTIONS: foundry.applications.api.ApplicationConfiguration = {
    actions: {
      addTag: GearSheet.prototype._onAddTag,
      removeTag: GearSheet.prototype._onRemoveTag,
      clearDependsOn: GearSheet.prototype._onClearDependsOn,
    },
  };

  static override PARTS = {
    sheet: {
      template: "systems/disjunctus/templates/items/gear-sheet.hbs",
      scrollable: [".sheet-body"],
    },
  };

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const sys = getGearSystem(this.item);
    const [summaryField, longDescField, dependsOnLink] = await Promise.all([
      enrichRichTextField(sys.summary, this.item, this.isEditable),
      enrichRichTextField(sys.longDesc, this.item, this.isEditable),
      this.resolveSingleLink(sys.dependsOn, ["gear", "skill"]),
    ]);
    return {
      ...this.prepareBaseContext(),
      summaryField,
      longDescField,
      isCompactHeader: true,
      dependsOnLink,
    };
  }

  override async _onDropDocument(event: DragEvent, document: Actor | Item): Promise<unknown> {
    if (!this.isEditable || document.documentName !== "Item") {
      return super._onDropDocument?.(event, document) ?? null;
    }
    const dropped = document as Item;
    if (dropped.uuid === this.item.uuid) return null;
    if (dropped.type === "gear" || dropped.type === "skill") {
      await this.item.update({ "system.dependsOn": dropped.uuid });
      return dropped;
    }
    return null;
  }

  async _onAddTag(): Promise<void> {
    await addStringTag(this.item, "itemTags", "Add Item Tag", "e.g., weapon, armor");
  }

  async _onRemoveTag(_event: Event, target: HTMLElement): Promise<void> {
    await removeStringTag(this.item, "itemTags", Number(target.dataset.index ?? -1));
  }

  async _onClearDependsOn(): Promise<void> {
    await this.item.update({ "system.dependsOn": "" });
  }
}
