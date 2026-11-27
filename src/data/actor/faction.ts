import { FACTION_CATEGORIES, normalizeFactionCategory } from "../constants.js";

const fields = foundry.data.fields;

function clampFactionStatus(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 0;
  return Math.max(-3, Math.min(3, Math.trunc(num)));
}

/**
 * TypeDataModel for `faction` Actors.
 * Tracks Tier (1–5), Category (`inquisitors | isb | criminal | other`),
 * optional Parent Faction link, symmetric Faction/Crew relations (-3..+3),
 * linked Clocks, and rich-text Description & Notes.
 */
export class FactionData extends foundry.abstract.TypeDataModel {
  static override defineSchema(): Record<string, foundry.data.fields.DataField<unknown>> {
    return {
      slug: new fields.StringField({ required: true, blank: true, initial: "" }),
      tier: new fields.NumberField({ required: true, integer: true, min: 1, max: 5, initial: 1 }),
      category: new fields.StringField({
        required: true,
        blank: false,
        initial: "other",
        choices: FACTION_CATEGORIES,
      }),
      parentUuid: new fields.StringField({ required: true, blank: true, initial: "" }),
      clocks: new fields.ArrayField(new fields.DocumentUUIDField({ type: "Actor" })),
      autoSortClocks: new fields.BooleanField({ required: true, initial: true }),
      relations: new fields.ArrayField(
        new fields.SchemaField({
          actorUuid: new fields.DocumentUUIDField({ type: "Actor" }),
          status: new fields.NumberField({ required: true, integer: true, min: -3, max: 3, initial: 0 }),
        }),
      ),
      description: new fields.HTMLField({ required: true, blank: true, initial: "" }),
      notes: new fields.HTMLField({ required: true, blank: true, initial: "" }),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    if (source.tier !== undefined) {
      const parsed = Number(source.tier);
      source.tier = Number.isFinite(parsed) ? Math.max(1, Math.min(5, Math.trunc(parsed))) : 1;
    }
    if (source.category !== undefined) {
      source.category = normalizeFactionCategory(source.category);
    }
    if (Array.isArray(source.relations)) {
      source.relations = source.relations.map((entry) => {
        if (typeof entry !== "object" || entry === null) return entry;
        const rec = entry as Record<string, unknown>;
        return {
          ...rec,
          status: clampFactionStatus(rec.status),
        };
      });
    }
    return source;
  }
}
