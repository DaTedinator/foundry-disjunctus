import {
  CLOCK_CATEGORIES,
  MAX_CLOCK_SEGMENTS,
  normalizeClockCategory,
} from "../constants.js";

const fields = foundry.data.fields;

/**
 * TypeDataModel for standalone `clock` Actors.
 *
 * Clocks are backed by an Actor subtype so they can live in a dedicated
 * Clocks sidebar tab, be dragged onto the Canvas as tokens, and be linked
 * to Character or NPC sheets by UUID for Long-Term Projects and Healing.
 */
export class ClockData extends foundry.abstract.TypeDataModel {
  static override defineSchema(): Record<string, foundry.data.fields.DataField<unknown>> {
    return {
      description: new fields.HTMLField({ required: true, blank: true, initial: "" }),
      value: new fields.NumberField({ required: true, integer: true, min: 0, initial: 0 }),
      max: new fields.NumberField({
        required: true,
        integer: true,
        min: 1,
        max: MAX_CLOCK_SEGMENTS,
        initial: 4,
      }),
      count: new fields.NumberField({
        required: true,
        integer: true,
        initial: 1,
        choices: [1, 2, 3, 4],
      }),
      type: new fields.StringField({
        required: true,
        initial: "clock",
        choices: ["clock", "track"],
      }),
      category: new fields.StringField({
        required: true,
        initial: "other",
        choices: CLOCK_CATEGORIES,
      }),
      completionEvent: new fields.ObjectField({ required: false, nullable: true, initial: null }),
      completionTriggered: new fields.BooleanField({ required: true, initial: false }),
      deleteOnComplete: new fields.BooleanField({ required: true, initial: false }),
      supplyNpcs: new fields.ArrayField(new fields.DocumentUUIDField({ type: "Actor" })),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    if (typeof source.max === "number") {
      source.max = Math.max(1, Math.min(MAX_CLOCK_SEGMENTS, Math.round(source.max)));
    }
    if ("category" in source) {
      source.category = normalizeClockCategory(source.category);
    }
    if (
      source.deleteOnComplete === undefined &&
      typeof source.completionEvent === "object" &&
      source.completionEvent !== null &&
      (source.completionEvent as { deleteSourceClock?: unknown }).deleteSourceClock === true
    ) {
      source.deleteOnComplete = true;
    }
    return super.migrateData(source);
  }
}
