import { BASE_MAX_STRESS, DEFAULT_XP_TRIGGERS, MAX_TRAUMA } from "../constants.js";
import { createAttributeField } from "../fields.js";

const fields = foundry.data.fields;

/**
 * TypeDataModel for Player Character (`character`) Actors.
 *
 * Implements Star Wars Blades in the Dark / Deep Cuts rules:
 * - Tradition-replaced Attributes that reclaim to Insight/Prowess/Resolve
 * - Force pips excluded from Attribute ratings
 * - Stress & Temptation reversal + Actualization
 * - Dynamic Harm (1–4) & Armor lists, Discreet/Conspicuous Load, Coin/Stash/Lifestyle
 * - Per-character Contact standing & Clock UUID links
 */
export class CharacterData extends foundry.abstract.TypeDataModel {
  static override defineSchema(): Record<string, foundry.data.fields.DataField<unknown>> {
    return {
      trueName: new fields.StringField({ required: true, blank: true, initial: "" }),
      alias: new fields.StringField({ required: true, blank: true, initial: "" }),
      showAlias: new fields.BooleanField({ required: true, initial: false }),
      useAliasAsName: new fields.BooleanField({ required: true, initial: false }),
      look: new fields.StringField({ required: true, blank: true, initial: "" }),
      vice: new fields.StringField({ required: true, blank: true, initial: "" }),
      notes: new fields.HTMLField({ required: true, blank: true, initial: "" }),
      biography: new fields.HTMLField({ required: true, blank: true, initial: "" }),

      classId: new fields.StringField({ required: true, blank: true, initial: "" }),
      heritageId: new fields.StringField({ required: true, blank: true, initial: "" }),
      crewUuid: new fields.StringField({ required: true, blank: true, initial: "" }),

      // Controlled on the Character Settings tab; determines action pip caps and Force pip access.
      forceSensitive: new fields.BooleanField({ required: true, initial: false }),
      autoSortClocks: new fields.BooleanField({ required: true, initial: true }),
      autoSortContacts: new fields.BooleanField({ required: true, initial: true }),

      attributes: new fields.SchemaField({
        insight: createAttributeField("insight"),
        prowess: createAttributeField("prowess"),
        resolve: createAttributeField("resolve"),
      }),

      stress: new fields.SchemaField({
        value: new fields.NumberField({ required: true, integer: true, min: 0, initial: 0 }),
        max: new fields.NumberField({
          required: true,
          integer: true,
          min: 1,
          initial: BASE_MAX_STRESS,
        }),
      }),
      tempted: new fields.BooleanField({ required: true, initial: false }),
      actualized: new fields.BooleanField({ required: true, initial: false }),

      trauma: new fields.SchemaField({
        value: new fields.NumberField({ required: true, integer: true, min: 0, initial: 0 }),
        max: new fields.NumberField({ required: true, integer: true, min: 1, initial: MAX_TRAUMA }),
        conditions: new fields.ArrayField(new fields.StringField({ blank: false })),
      }),

      edge: new fields.SchemaField({
        value: new fields.NumberField({ required: true, integer: true, min: 0, initial: 0 }),
      }),

      focus: new fields.SchemaField({
        active: new fields.BooleanField({ required: true, initial: false }),
        label: new fields.StringField({ required: true, blank: true, initial: "" }),
        powerUuid: new fields.StringField({ required: true, blank: true, initial: "" }),
      }),

      concentrating: new fields.SchemaField({
        active: new fields.BooleanField({ required: true, initial: false }),
        label: new fields.StringField({ required: true, blank: true, initial: "" }),
        powerUuid: new fields.StringField({ required: true, blank: true, initial: "" }),
      }),

      harm: new fields.SchemaField({
        entries: new fields.ArrayField(
          new fields.SchemaField({
            level: new fields.NumberField({
              required: true,
              integer: true,
              initial: 1,
              choices: [1, 2, 3, 4],
            }),
            label: new fields.StringField({ required: true, blank: true, initial: "" }),
            toughedOut: new fields.BooleanField({ required: true, initial: false }),
          }),
        ),
        healingClockId: new fields.StringField({ required: true, blank: true, initial: "" }),
        healingValue: new fields.NumberField({ required: true, integer: true, min: 0, max: 4, initial: 0 }),
      }),

      armor: new fields.SchemaField({
        entries: new fields.ArrayField(
          new fields.SchemaField({
            label: new fields.StringField({ required: true, blank: true, initial: "" }),
            used: new fields.BooleanField({ required: true, initial: false }),
          }),
          {
            initial: [
              { label: "Armor", used: false },
              { label: "Special Armor", used: false },
            ],
          },
        ),
      }),

      load: new fields.SchemaField({
        selected: new fields.StringField({
          required: true,
          blank: true,
          initial: "",
          choices: ["", "discreet", "conspicuous"],
        }),
        discreetMax: new fields.NumberField({ required: true, integer: true, min: 0, initial: 4 }),
        conspicuousMax: new fields.NumberField({ required: true, integer: true, min: 0, initial: 6 }),
      }),

      clocks: new fields.ArrayField(new fields.DocumentUUIDField({ type: "Actor" })),

      contacts: new fields.ArrayField(
        new fields.SchemaField({
          actorUuid: new fields.DocumentUUIDField({ type: "Actor" }),
          standing: new fields.NumberField({
            required: true,
            integer: true,
            initial: 0,
            choices: [-1, 0, 1],
          }),
        }),
      ),

      coin: new fields.NumberField({ required: true, integer: true, min: 0, initial: 0 }),
      stash: new fields.NumberField({ required: true, integer: true, min: 0, initial: 0 }),

      downtime: new fields.SchemaField({
        actionsTaken: new fields.NumberField({ required: true, integer: true, min: 0, initial: 0 }),
        spendCoin: new fields.BooleanField({ required: true, initial: false }),
      }),

      levelUp: new fields.SchemaField({
        level: new fields.NumberField({ required: true, integer: true, min: 1, initial: 1 }),
        xp: new fields.NumberField({ required: true, integer: true, min: 0, initial: 0 }),
        pendingDraws: new fields.NumberField({ required: true, integer: true, min: 0, initial: 0 }),
        triggers: new fields.ArrayField(
          new fields.SchemaField({
            label: new fields.StringField({ required: true, blank: true, initial: "" }),
            events: new fields.ArrayField(new fields.StringField({ blank: false })),
          }),
          {
            initial: () => DEFAULT_XP_TRIGGERS.map((label) => ({ label, events: [] })),
          },
        ),
      }),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    if (typeof source.levelUp === "object" && source.levelUp !== null) {
      const lvl = source.levelUp as Record<string, unknown>;
      if ("triggers" in lvl && (!Array.isArray(lvl.triggers) || lvl.triggers.length === 0)) {
        lvl.triggers = DEFAULT_XP_TRIGGERS.map((label) => ({ label, events: [] }));
      }
      if ("level" in lvl && (typeof lvl.level !== "number" || lvl.level < 1)) {
        lvl.level = 1;
      }
    }
    return super.migrateData(source);
  }
}
