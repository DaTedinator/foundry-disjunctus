import {
  CREW_MAX_COIN,
  CREW_MAX_CRED,
  CREW_MAX_INFAMY_MOD,
  CREW_MIN_INFAMY_MOD,
  DEFAULT_CREW_XP_TRIGGERS,
} from "../constants.js";

const fields = foundry.data.fields;

function clampInt(raw: unknown, min: number, max?: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return min;
  const intVal = Math.trunc(num);
  if (max === undefined) return Math.max(min, intVal);
  return Math.max(min, Math.min(max, intVal));
}

/**
 * TypeDataModel for Player Crew (`crew`) Actors.
 * Tracks Tier, Ship identity, Reputation, Coin/Vault, Cred/Bank, active & unlocked Zones,
 * Contacts/Cohorts, linked Clocks, symmetric Faction relations, and 16-XP Advancement.
 */
export class CrewData extends foundry.abstract.TypeDataModel {
  static override defineSchema(): Record<string, foundry.data.fields.DataField<unknown>> {
    return {
      slug: new fields.StringField({ required: true, blank: true, initial: "" }),
      tier: new fields.NumberField({ required: true, integer: true, min: 0, max: 5, initial: 0 }),
      shipName: new fields.StringField({ required: true, blank: true, initial: "" }),
      shipClass: new fields.StringField({ required: true, blank: true, initial: "" }),
      reputation: new fields.StringField({ required: true, blank: true, initial: "" }),
      infamyModifier: new fields.NumberField({
        required: true,
        integer: true,
        min: CREW_MIN_INFAMY_MOD,
        max: CREW_MAX_INFAMY_MOD,
        initial: 0,
      }),
      coin: new fields.NumberField({
        required: true,
        integer: true,
        min: 0,
        max: CREW_MAX_COIN,
        initial: 0,
      }),
      vault: new fields.NumberField({ required: true, integer: true, min: 0, initial: 0 }),
      cred: new fields.NumberField({
        required: true,
        integer: true,
        min: 0,
        max: CREW_MAX_CRED,
        initial: 0,
      }),
      bank: new fields.NumberField({ required: true, integer: true, min: 0, initial: 0 }),
      activeZoneUuid: new fields.StringField({ required: true, blank: true, initial: "" }),
      zones: new fields.ArrayField(new fields.DocumentUUIDField({ type: "Actor" })),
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
      clocks: new fields.ArrayField(new fields.DocumentUUIDField({ type: "Actor" })),
      autoSortClocks: new fields.BooleanField({ required: true, initial: true }),
      relations: new fields.ArrayField(
        new fields.SchemaField({
          actorUuid: new fields.DocumentUUIDField({ type: "Actor" }),
          status: new fields.NumberField({ required: true, integer: true, min: -3, max: 3, initial: 0 }),
        }),
      ),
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
            initial: () => DEFAULT_CREW_XP_TRIGGERS.map((label) => ({ label, events: [] })),
          },
        ),
      }),
      description: new fields.HTMLField({ required: true, blank: true, initial: "" }),
      notes: new fields.HTMLField({ required: true, blank: true, initial: "" }),
      pendingEvents: new fields.ArrayField(new fields.ObjectField(), { initial: [] }),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    if (source.tier !== undefined) source.tier = clampInt(source.tier, 0, 5);
    if (source.infamyModifier !== undefined) {
      source.infamyModifier = clampInt(source.infamyModifier, CREW_MIN_INFAMY_MOD, CREW_MAX_INFAMY_MOD);
    }
    if (source.coin !== undefined) source.coin = clampInt(source.coin, 0, CREW_MAX_COIN);
    if (source.vault !== undefined) source.vault = clampInt(source.vault, 0);
    if (source.cred !== undefined) source.cred = clampInt(source.cred, 0, CREW_MAX_CRED);
    if (source.bank !== undefined) source.bank = clampInt(source.bank, 0);
    if (Array.isArray(source.contacts)) {
      const normalizedContacts: Array<{ actorUuid: string; standing: number }> = [];
      for (const entry of source.contacts) {
        if (typeof entry === "string") {
          const trimmed = entry.trim();
          if (trimmed) normalizedContacts.push({ actorUuid: trimmed, standing: 0 });
        } else if (typeof entry === "object" && entry !== null) {
          const rec = entry as { actorUuid?: unknown; standing?: unknown };
          const actorUuid = typeof rec.actorUuid === "string" ? rec.actorUuid.trim() : "";
          if (!actorUuid) continue;
          const rawStanding = Number(rec.standing);
          const standing = rawStanding === 1 ? 1 : rawStanding === -1 ? -1 : 0;
          normalizedContacts.push({ actorUuid, standing });
        }
      }
      source.contacts = normalizedContacts;
    }
    if (Array.isArray(source.relations)) {
      source.relations = source.relations.map((entry) => {
        if (typeof entry !== "object" || entry === null) return entry;
        const rec = entry as Record<string, unknown>;
        return {
          ...rec,
          status: clampInt(rec.status, -3, 3),
        };
      });
    }
    if (typeof source.levelUp === "object" && source.levelUp !== null) {
      const lvl = source.levelUp as Record<string, unknown>;
      if ("triggers" in lvl && (!Array.isArray(lvl.triggers) || lvl.triggers.length === 0)) {
        lvl.triggers = DEFAULT_CREW_XP_TRIGGERS.map((label) => ({ label, events: [] }));
      }
      if ("level" in lvl && (typeof lvl.level !== "number" || lvl.level < 1)) {
        lvl.level = 1;
      }
    }
    return super.migrateData(source);
  }
}
