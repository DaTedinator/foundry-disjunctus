import { createStartingItemArrayField, migrateStartingItemsList } from "../fields.js";

const fields = foundry.data.fields;

function createClassActionArrayField(): foundry.data.fields.ArrayField<
  foundry.data.fields.SchemaField<Record<string, foundry.data.fields.DataField<unknown>>>
> {
  return new fields.ArrayField(
    new fields.SchemaField({
      action: new fields.StringField({ required: true, blank: false }),
      pips: new fields.NumberField({ required: true, integer: true, min: 0, max: 3, initial: 0 }),
    }),
  );
}

/**
 * TypeDataModel for `class` Items, defining a playbook's available actions,
 * natures, starting abilities, shared starting items/skills, contact tags, and kits.
 */
export class ClassData extends foundry.abstract.TypeDataModel {
  static override defineSchema(): Record<string, foundry.data.fields.DataField<unknown>> {
    return {
      insight: createClassActionArrayField(),
      prowess: createClassActionArrayField(),
      resolve: createClassActionArrayField(),
      nature: new fields.ArrayField(new fields.StringField({ blank: false })),
      startingAbilities: new fields.ArrayField(new fields.StringField({ blank: true })),
      startingItems: createStartingItemArrayField(),
      contactTags: new fields.ArrayField(new fields.StringField({ blank: false })),
      kits: new fields.ArrayField(
        new fields.SchemaField({
          name: new fields.StringField({ required: true, blank: true, initial: "" }),
          actions: createClassActionArrayField(),
          startingItems: createStartingItemArrayField(),
        }),
      ),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    if ("startingItems" in source) {
      source.startingItems = migrateStartingItemsList(source.startingItems);
    }
    if (Array.isArray(source.kits)) {
      source.kits = source.kits.map((kit) => {
        if (typeof kit !== "object" || kit === null) return kit;
        const rec = kit as Record<string, unknown>;
        return "startingItems" in rec
          ? {
              ...rec,
              startingItems: migrateStartingItemsList(rec.startingItems),
            }
          : rec;
      });
    }
    return super.migrateData(source);
  }
}
