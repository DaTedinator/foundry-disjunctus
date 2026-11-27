import { getSkillSystem } from "../../types/system.js";
import { addStringTag, enrichRichTextField, removeStringTag } from "../sheet-helpers.js";
import { BaseDisjunctusItemSheet } from "./base-item-sheet.js";

/**
 * Item sheet for `skill` Items (Skills & Force Skills) with compact header,
 * Fine / Force Skill toggles, Rarity, and Tags.
 */
export class SkillSheet extends BaseDisjunctusItemSheet {
  static override DEFAULT_OPTIONS: foundry.applications.api.ApplicationConfiguration = {
    actions: {
      addTag: SkillSheet.prototype._onAddTag,
      removeTag: SkillSheet.prototype._onRemoveTag,
    },
  };

  static override PARTS = {
    sheet: {
      template: "systems/disjunctus/templates/items/skill-sheet.hbs",
      scrollable: [".sheet-body"],
    },
  };

  override get prettyType(): string {
    return getSkillSystem(this.item).forceSkill ? "Force Skill" : "Skill";
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const sys = getSkillSystem(this.item);
    const [summaryField, longDescField] = await Promise.all([
      enrichRichTextField(sys.summary, this.item, this.isEditable),
      enrichRichTextField(sys.longDesc, this.item, this.isEditable),
    ]);
    return {
      ...this.prepareBaseContext(),
      summaryField,
      longDescField,
      isCompactHeader: true,
    };
  }

  async _onAddTag(): Promise<void> {
    await addStringTag(this.item, "itemTags", "Add Item Tag", "e.g., melee, technical", (tag) =>
      tag.trim().toLowerCase() === "skill"
        ? "Skills are now their own item type and don't need the 'skill' tag."
        : null,
    );
  }

  async _onRemoveTag(_event: Event, target: HTMLElement): Promise<void> {
    await removeStringTag(this.item, "itemTags", Number(target.dataset.index ?? -1));
  }
}
