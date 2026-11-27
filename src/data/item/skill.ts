const fields = foundry.data.fields;

/**
 * TypeDataModel for `skill` Items (`Skills/*.md` in obsidian_vault, covering
 * both mundane Skills and Force Skills with `forceSkill: true`).
 */
export class SkillData extends foundry.abstract.TypeDataModel {
  static override defineSchema(): Record<string, foundry.data.fields.DataField<unknown>> {
    return {
      forceSkill: new fields.BooleanField({ required: true, initial: false }),
      fine: new fields.BooleanField({ required: true, initial: false }),
      summary: new fields.HTMLField({ required: true, blank: true, initial: "" }),
      longDesc: new fields.HTMLField({ required: true, blank: true, initial: "" }),
      itemTags: new fields.ArrayField(new fields.StringField({ blank: false })),
      rarity: new fields.StringField({
        required: true,
        initial: "common",
        choices: ["universal", "common", "uncommon", "rare", "unusual", "unique", "special", "mythic"],
      }),
    };
  }
}
