import { createStartingItemArrayField, createTenetField, migrateStartingItemsList } from "../fields.js";

const fields = foundry.data.fields;

/**
 * TypeDataModel for `heritage` Items, representing a Force Tradition
 * with its alignment, 3 tenets, starting powers, starting items/skills, and fulfillment ability.
 */
export class HeritageData extends foundry.abstract.TypeDataModel {
  static override defineSchema(): Record<string, foundry.data.fields.DataField<unknown>> {
    return {
      alignment: new fields.StringField({
        required: true,
        initial: "gray",
        choices: ["light", "dark", "gray"],
      }),
      tenets: new fields.ArrayField(createTenetField()),
      startingPowers: new fields.ArrayField(new fields.StringField({ blank: true })),
      startingItems: createStartingItemArrayField(),
      fulfilmentAbility: new fields.StringField({ required: true, blank: true, initial: "" }),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    if ("startingItems" in source) {
      source.startingItems = migrateStartingItemsList(source.startingItems);
    }
    if (Array.isArray(source.tenets)) {
      source.tenets = source.tenets.map((entry) => {
        if (typeof entry !== "object" || entry === null) return entry;
        const rec = entry as Record<string, unknown>;
        return rec.status === "replaced" ? { ...rec, status: "reforged" } : rec;
      });
    }
    return super.migrateData(source);
  }
}
