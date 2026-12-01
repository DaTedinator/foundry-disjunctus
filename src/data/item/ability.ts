const fields = foundry.data.fields;

/**
 * TypeDataModel for unified `ability` Items, covering both class abilities
 * (`forcePower: false`) and Force powers (`forcePower: true`).
 */
export class AbilityData extends foundry.abstract.TypeDataModel {
  static override defineSchema(): Record<string, foundry.data.fields.DataField<unknown>> {
    return {
      forcePower: new fields.BooleanField({ required: true, initial: false }),
      crewAbility: new fields.BooleanField({ required: true, initial: false }),
      abilityType: new fields.StringField({
        required: true,
        initial: "base",
        choices: ["base", "actualization", "veteran", "upgrade", "unique"],
      }),
      category: new fields.StringField({ required: true, blank: true, initial: "" }),
      subcategory: new fields.StringField({ required: true, blank: true, initial: "" }),
      rarity: new fields.StringField({
        required: true,
        initial: "common",
        choices: ["universal", "common", "uncommon", "rare", "unusual", "unique", "special", "mythic"],
      }),
      summary: new fields.HTMLField({ required: true, blank: true, initial: "" }),
      longDesc: new fields.HTMLField({ required: true, blank: true, initial: "" }),
      enhancements: new fields.ArrayField(
        new fields.SchemaField({
          label: new fields.StringField({ required: true, blank: true, initial: "" }),
          effect: new fields.StringField({ required: true, blank: true, initial: "" }),
          unlocked: new fields.BooleanField({ required: true, initial: false }),
        }),
      ),
    };
  }
}
