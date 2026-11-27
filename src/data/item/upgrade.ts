import { SHIP_UPGRADE_TYPES, UPGRADE_SCOPES } from "../constants.js";

const fields = foundry.data.fields;

function clampInt(raw: unknown, min: number, max: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.min(max, Math.trunc(num)));
}

/**
 * TypeDataModel for unified `upgrade` Items covering both Ship Upgrades (`scope: "ship"`)
 * and Zone Upgrades (`scope: "zone"`).
 * Mechanical `effects` is overridden when `selectedOption` selects a valid non-empty entry in `options`.
 */
export class UpgradeData extends foundry.abstract.TypeDataModel {
  static override defineSchema(): Record<string, foundry.data.fields.DataField<unknown>> {
    return {
      scope: new fields.StringField({
        required: true,
        blank: false,
        initial: "ship",
        choices: UPGRADE_SCOPES,
      }),
      upgradeType: new fields.StringField({
        required: true,
        blank: false,
        initial: "upgrade",
        choices: SHIP_UPGRADE_TYPES,
      }),
      boxes: new fields.NumberField({ required: true, integer: true, min: 1, max: 6, initial: 1 }),
      filledBoxes: new fields.NumberField({ required: true, integer: true, min: 0, max: 6, initial: 0 }),
      fine: new fields.BooleanField({ required: true, initial: false }),
      summary: new fields.HTMLField({ required: true, blank: true, initial: "" }),
      effects: new fields.HTMLField({ required: true, blank: true, initial: "" }),
      description: new fields.HTMLField({ required: true, blank: true, initial: "" }),
      options: new fields.ArrayField(
        new fields.SchemaField({
          label: new fields.StringField({ required: true, blank: true, initial: "" }),
          effect: new fields.StringField({ required: true, blank: true, initial: "" }),
        }),
      ),
      selectedOption: new fields.NumberField({ required: true, integer: true, min: -1, initial: -1 }),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    if (source.boxes !== undefined) {
      source.boxes = clampInt(source.boxes, 1, 6);
    }
    if (source.filledBoxes !== undefined) {
      const maxBoxes = typeof source.boxes === "number" ? source.boxes : 6;
      source.filledBoxes = clampInt(source.filledBoxes, 0, maxBoxes);
    }
    if (source.selectedOption !== undefined) {
      const parsed = Number(source.selectedOption);
      source.selectedOption = Number.isFinite(parsed) ? Math.max(-1, Math.trunc(parsed)) : -1;
    }
    return source;
  }
}
