import { ZONE_MAX_HEAT, ZONE_MAX_REP } from "../constants.js";

const fields = foundry.data.fields;

function clampInt(raw: unknown, min: number, max: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.min(max, Math.trunc(num)));
}

/**
 * TypeDataModel for `zone` Actors (Option A single-world Zone state).
 * Tracks Zone Heat (0–8), Known toggle, Reputation (0–6), optional Point of Contact NPC link,
 * unlockable Zone Tutors, linked Factions/NPCs/Clocks, and rich-text Description & Notes.
 */
export class ZoneData extends foundry.abstract.TypeDataModel {
  static override defineSchema(): Record<string, foundry.data.fields.DataField<unknown>> {
    return {
      slug: new fields.StringField({ required: true, blank: true, initial: "" }),
      location: new fields.StringField({ required: true, blank: true, initial: "" }),
      heat: new fields.NumberField({
        required: true,
        integer: true,
        min: 0,
        max: ZONE_MAX_HEAT,
        initial: 0,
      }),
      known: new fields.BooleanField({ required: true, initial: false }),
      rep: new fields.NumberField({
        required: true,
        integer: true,
        min: 0,
        max: ZONE_MAX_REP,
        initial: 0,
      }),
      pointOfContactUuid: new fields.StringField({ required: true, blank: true, initial: "" }),
      factions: new fields.ArrayField(new fields.DocumentUUIDField({ type: "Actor" })),
      npcs: new fields.ArrayField(
        new fields.SchemaField({
          actorUuid: new fields.DocumentUUIDField({ type: "Actor" }),
          role: new fields.StringField({ required: true, blank: true, initial: "" }),
        }),
      ),
      tutors: new fields.ArrayField(
        new fields.SchemaField({
          actorUuid: new fields.DocumentUUIDField({ type: "Actor" }),
          unlocked: new fields.BooleanField({ required: true, initial: false }),
        }),
      ),
      merchants: new fields.ArrayField(
        new fields.SchemaField({
          actorUuid: new fields.DocumentUUIDField({ type: "Actor" }),
          unlocked: new fields.BooleanField({ required: true, initial: false }),
        }),
      ),
      medics: new fields.ArrayField(
        new fields.SchemaField({
          actorUuid: new fields.DocumentUUIDField({ type: "Actor" }),
          unlocked: new fields.BooleanField({ required: true, initial: false }),
        }),
      ),
      clocks: new fields.ArrayField(new fields.DocumentUUIDField({ type: "Actor" })),
      autoSortClocks: new fields.BooleanField({ required: true, initial: true }),
      description: new fields.HTMLField({ required: true, blank: true, initial: "" }),
      notes: new fields.HTMLField({ required: true, blank: true, initial: "" }),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    if (source.heat !== undefined) {
      source.heat = clampInt(source.heat, 0, ZONE_MAX_HEAT);
    }
    if (source.rep !== undefined) {
      source.rep = clampInt(source.rep, 0, ZONE_MAX_REP);
    }
    return super.migrateData(source);
  }
}
