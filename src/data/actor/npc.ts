const fields = foundry.data.fields;

/**
 * TypeDataModel for `npc` Actors (Contacts & NPCs).
 * Standing is tracked per-character-per-NPC on `CharacterData.contacts`.
 * Supports linked Factions (overriding `factionName` when `factionUuid` resolves),
 * Species, rich-text Description and Notes, Tags, and linked Clocks.
 */
export class NpcData extends foundry.abstract.TypeDataModel {
  static override defineSchema(): Record<string, foundry.data.fields.DataField<unknown>> {
    return {
      slug: new fields.StringField({ required: true, blank: true, initial: "" }),
      species: new fields.StringField({ required: true, blank: true, initial: "" }),
      gender: new fields.StringField({ required: true, blank: true, initial: "" }),
      homeworld: new fields.StringField({ required: true, blank: true, initial: "" }),
      height: new fields.StringField({ required: true, blank: true, initial: "" }),
      skinLabel: new fields.StringField({ required: true, blank: true, initial: "" }),
      skinColor: new fields.StringField({ required: true, blank: true, initial: "" }),
      featureLabel: new fields.StringField({ required: true, blank: true, initial: "" }),
      featureDesc: new fields.StringField({ required: true, blank: true, initial: "" }),
      eyeColor: new fields.StringField({ required: true, blank: true, initial: "" }),
      firstLook: new fields.StringField({ required: true, blank: true, initial: "" }),
      demeanor: new fields.StringField({ required: true, blank: true, initial: "" }),
      showTraits: new fields.BooleanField({ required: true, initial: true }),
      factionName: new fields.StringField({ required: true, blank: true, initial: "" }),
      factionUuid: new fields.StringField({ required: true, blank: true, initial: "" }),
      factionRole: new fields.StringField({ required: true, blank: true, initial: "" }),
      isContact: new fields.BooleanField({ required: true, initial: true }),
      showClocks: new fields.BooleanField({ required: true, initial: true }),
      isCohort: new fields.BooleanField({ required: true, initial: false }),
      isTutor: new fields.BooleanField({ required: true, initial: false }),
      isMerchant: new fields.BooleanField({ required: true, initial: false }),
      isMedic: new fields.BooleanField({ required: true, initial: false }),
      medicTier: new fields.NumberField({ required: true, integer: true, min: 1, max: 4, initial: 1 }),
      isVicePurveyor: new fields.BooleanField({ required: true, initial: false }),
      vicePurveyorType: new fields.StringField({ required: true, blank: true, initial: "" }),
      tutorAbilities: new fields.ArrayField(new fields.StringField({ required: true, blank: false })),
      tutorActions: new fields.ArrayField(new fields.StringField({ required: true, blank: false })),
      cohortKind: new fields.StringField({
        required: true,
        blank: false,
        initial: "gang",
        choices: ["gang", "expert"],
      }),
      cohortType: new fields.StringField({ required: true, blank: true, initial: "" }),
      cohortHarm: new fields.NumberField({ required: true, integer: true, min: 0, max: 2, initial: 0 }),
      cohortArmor: new fields.BooleanField({ required: true, initial: false }),
      description: new fields.HTMLField({ required: true, blank: true, initial: "" }),
      contactTags: new fields.ArrayField(new fields.StringField({ blank: false })),
      clocks: new fields.ArrayField(new fields.DocumentUUIDField({ type: "Actor" })),
      autoSortClocks: new fields.BooleanField({ required: true, initial: true }),
      notes: new fields.HTMLField({ required: true, blank: true, initial: "" }),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    if (source.cohortHarm !== undefined) {
      const parsed = Number(source.cohortHarm);
      if (Number.isFinite(parsed)) {
        source.cohortHarm = Math.max(0, Math.min(2, Math.trunc(parsed)));
      }
    }
    if (source.medicTier !== undefined) {
      const parsed = Number(source.medicTier);
      if (Number.isFinite(parsed)) {
        source.medicTier = Math.max(1, Math.min(4, Math.trunc(parsed)));
      }
    }
    return source;
  }
}
