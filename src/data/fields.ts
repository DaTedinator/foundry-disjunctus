import { ATTRIBUTE_ACTIONS, type AttributeKey } from "./constants.js";

const fields = foundry.data.fields;

/**
 * Create a SchemaField representing a single Action's normal pips, Force pips,
 * and whether the action is currently visible on the character's sheet.
 *
 * @returns SchemaField with `pips` (`0..3`), `forcePips` (`0..2`), and `visible`.
 */
export function createActionField(): foundry.data.fields.SchemaField<Record<string, foundry.data.fields.DataField<unknown>>> {
  return new fields.SchemaField({
    pips: new fields.NumberField({ required: true, integer: true, min: 0, max: 3, initial: 0 }),
    forcePips: new fields.NumberField({ required: true, integer: true, min: 0, max: 2, initial: 0 }),
    visible: new fields.BooleanField({ required: true, initial: false }),
  });
}

/**
 * Create a SchemaField representing one of the three core Attributes
 * (`insight`, `prowess`, or `resolve`) and its 5 child Actions.
 *
 * @param key - Canonical Attribute key.
 * @returns SchemaField containing `key`, `traditionLabel`, `labelMode`, `customLabel`,
 * `reclaimed`, `bonus`, `pushBonus`, and `actions`.
 */
export function createAttributeField(
  key: AttributeKey,
): foundry.data.fields.SchemaField<Record<string, foundry.data.fields.DataField<unknown>>> {
  const actionFields: Record<string, foundry.data.fields.DataField<unknown>> = {};
  for (const actionKey of ATTRIBUTE_ACTIONS[key]) {
    actionFields[actionKey] = createActionField();
  }

  return new fields.SchemaField({
    key: new fields.StringField({
      required: true,
      initial: key,
      choices: ["insight", "prowess", "resolve"],
    }),
    traditionLabel: new fields.StringField({ required: true, blank: true, initial: "" }),
    labelMode: new fields.StringField({
      required: true,
      initial: "heritage",
      choices: ["heritage", "original", "custom"],
    }),
    customLabel: new fields.StringField({ required: true, blank: true, initial: "" }),
    reclaimed: new fields.BooleanField({ required: true, initial: false }),
    bonus: new fields.NumberField({ required: true, integer: true, min: 0, max: 2, initial: 0 }),
    pushBonus: new fields.NumberField({ required: true, integer: true, min: 0, initial: 0 }),
    actions: new fields.SchemaField(actionFields),
  });
}

/**
 * Create a SchemaField representing a single Heritage Tenet and its modification state.
 *
 * @returns SchemaField with `original`, `current`, and `status`.
 */
export function createTenetField(): foundry.data.fields.SchemaField<Record<string, foundry.data.fields.DataField<unknown>>> {
  return new fields.SchemaField({
    original: new fields.StringField({ required: true, blank: true, initial: "" }),
    current: new fields.StringField({ required: true, blank: true, initial: "" }),
    status: new fields.StringField({
      required: true,
      initial: "intact",
      choices: ["intact", "reinterpreted", "rejected", "replaced"],
    }),
  });
}

/**
 * Create an ArrayField of `{ item, fine }` references shared by `ClassData` and `HeritageData`.
 *
 * @returns ArrayField of starting-item schema entries.
 */
export function createStartingItemArrayField(): foundry.data.fields.ArrayField<
  foundry.data.fields.SchemaField<Record<string, foundry.data.fields.DataField<unknown>>>
> {
  return new fields.ArrayField(
    new fields.SchemaField({
      item: new fields.StringField({ required: true, blank: true, initial: "" }),
      fine: new fields.BooleanField({ required: true, initial: false }),
    }),
  );
}

/**
 * Normalize legacy `string[]` starting-item arrays into `{ item, fine }[]` entries.
 *
 * @param raw - Candidate `startingItems` value from persisted source data.
 * @returns Normalized `{ item, fine }[]` array.
 */
export function migrateStartingItemsList(raw: unknown): Array<{ item: string; fine: boolean }> {
  if (!Array.isArray(raw)) return [];
  const result: Array<{ item: string; fine: boolean }> = [];
  for (const entry of raw) {
    if (typeof entry === "string") {
      const trimmed = entry.trim();
      if (trimmed) result.push({ item: trimmed, fine: false });
    } else if (typeof entry === "object" && entry !== null) {
      const rec = entry as Record<string, unknown>;
      const itemVal = typeof rec.item === "string" ? rec.item.trim() : "";
      if (itemVal) {
        result.push({ item: itemVal, fine: rec.fine === true });
      }
    }
  }
  return result;
}
