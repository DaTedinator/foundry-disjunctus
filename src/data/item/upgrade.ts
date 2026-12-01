import {
  ALL_UPGRADE_TYPES,
  UPGRADE_SCOPES,
  ZONE_UPGRADE_TYPES,
} from "../constants.js";

const fields = foundry.data.fields;

/**
 * TypeDataModel for unified `upgrade` Items covering both Ship Upgrades (`scope: "ship"`)
 * and Zone Upgrades (`scope: "zone"`).
 * Single-boolean `unlocked`, optional mutually exclusive `options`, multi-tier branching
 * `improvements`, and additive `enhancements`.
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
        choices: [...ALL_UPGRADE_TYPES],
      }),
      unlocked: new fields.BooleanField({ required: true, initial: false }),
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
      improvements: new fields.ArrayField(
        new fields.SchemaField({
          options: new fields.ArrayField(
            new fields.SchemaField({
              label: new fields.StringField({ required: true, blank: true, initial: "" }),
              effect: new fields.StringField({ required: true, blank: true, initial: "" }),
            }),
          ),
          selectedOption: new fields.NumberField({
            required: true,
            integer: true,
            min: -1,
            initial: -1,
          }),
          unlocked: new fields.BooleanField({ required: true, initial: false }),
        }),
      ),
      enhancements: new fields.ArrayField(
        new fields.SchemaField({
          label: new fields.StringField({ required: true, blank: true, initial: "" }),
          effect: new fields.StringField({ required: true, blank: true, initial: "" }),
          unlocked: new fields.BooleanField({ required: true, initial: false }),
        }),
      ),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    if (
      source.unlocked === undefined &&
      (typeof source.filledBoxes === "number" || typeof source.boxes === "number")
    ) {
      const boxes = Math.max(1, Number(source.boxes ?? 1));
      const filled = Math.max(0, Number(source.filledBoxes ?? 0));
      source.unlocked = filled >= boxes;
    }
    if (
      source.scope === "zone" &&
      (typeof source.upgradeType !== "string" ||
        !(ZONE_UPGRADE_TYPES as readonly string[]).includes(source.upgradeType))
    ) {
      source.upgradeType = "general";
    }
    if (source.selectedOption !== undefined) {
      const parsed = Number(source.selectedOption);
      source.selectedOption = Number.isFinite(parsed) ? Math.max(-1, Math.trunc(parsed)) : -1;
    }
    return source;
  }
}
