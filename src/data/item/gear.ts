const fields = foundry.data.fields;

/**
 * TypeDataModel for `gear` Items (`Items/*.md` in obsidian_vault).
 */
export class GearData extends foundry.abstract.TypeDataModel {
  static override defineSchema(): Record<string, foundry.data.fields.DataField<unknown>> {
    return {
      fine: new fields.BooleanField({ required: true, initial: false }),
      load: new fields.NumberField({ required: true, integer: true, min: 0, initial: 1 }),
      summary: new fields.HTMLField({ required: true, blank: true, initial: "" }),
      longDesc: new fields.HTMLField({ required: true, blank: true, initial: "" }),
      dependsOn: new fields.StringField({ required: true, blank: true, initial: "" }),
      itemTags: new fields.ArrayField(new fields.StringField({ blank: false })),
      rarity: new fields.StringField({
        required: true,
        initial: "common",
        choices: ["universal", "common", "uncommon", "rare", "unusual", "unique", "special", "mythic"],
      }),
      cost: new fields.NumberField({ required: false, nullable: true, integer: true, min: 0, initial: null }),
      carried: new fields.BooleanField({ required: true, initial: false }),
    };
  }
}
