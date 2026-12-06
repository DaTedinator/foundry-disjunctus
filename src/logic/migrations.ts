import { parseGeneratedNpcDescription } from "./npc-generator/traits.js";

/**
 * Latest automatic world data migration schema version.
 */
export const CURRENT_MIGRATION_VERSION = 2;

/**
 * Minimal snapshot of a world `gear` item template eligible for Crew Armory seeding.
 */
export interface UniversalGearTemplate {
  readonly name: string;
  readonly rarity: string;
  readonly data: Record<string, unknown>;
}

/**
 * Minimal snapshot of an existing Crew Actor for migration planning.
 */
export interface CrewMigrationSnapshot {
  readonly id: string;
  readonly name: string;
  readonly gearNames: readonly string[];
}

/**
 * Minimal snapshot of an existing Character Actor for migration planning.
 */
export interface CharacterMigrationSnapshot {
  readonly id: string;
  readonly name: string;
  readonly items: ReadonlyArray<{
    readonly id: string;
    readonly type: string;
    readonly name: string;
    readonly rarity: string;
    readonly fine: boolean;
  }>;
}

/**
 * Planned immutable migration operations produced by `planUniversalGearMigration`.
 */
export interface UniversalGearMigrationPlan {
  readonly crewAdditions: ReadonlyArray<{
    readonly crewId: string;
    readonly crewName: string;
    readonly itemsToCreate: Record<string, unknown>[];
  }>;
  readonly characterRemovals: ReadonlyArray<{
    readonly characterId: string;
    readonly characterName: string;
    readonly itemIdsToDelete: string[];
  }>;
  readonly hasChanges: boolean;
}

/**
 * Compute idempotent migration changes moving `universal`-rarity gear from individual
 * Characters to Crew Armories (preserving any customized `fine: true` Character gear items).
 *
 * @param universalTemplates - World `gear` items whose `rarity === "universal"`.
 * @param crews - Existing world `crew` snapshots.
 * @param characters - Existing world `character` snapshots.
 * @returns Immutable migration plan for `runSystemMigrations`.
 */
export function planUniversalGearMigration(
  universalTemplates: readonly UniversalGearTemplate[],
  crews: readonly CrewMigrationSnapshot[],
  characters: readonly CharacterMigrationSnapshot[],
): UniversalGearMigrationPlan {
  const templates = universalTemplates.filter(
    (t) => t.rarity === "universal" && t.name.trim().length > 0,
  );

  const crewAdditions: Array<{
    readonly crewId: string;
    readonly crewName: string;
    readonly itemsToCreate: Record<string, unknown>[];
  }> = [];

  for (const crew of crews) {
    const ownedLower = new Set(crew.gearNames.map((n) => n.trim().toLowerCase()));
    const itemsToCreate: Record<string, unknown>[] = [];
    for (const tpl of templates) {
      const lower = tpl.name.trim().toLowerCase();
      if (ownedLower.has(lower)) continue;
      ownedLower.add(lower);
      const rawSys =
        typeof tpl.data.system === "object" && tpl.data.system !== null
          ? (tpl.data.system as Record<string, unknown>)
          : {};
      itemsToCreate.push({
        ...tpl.data,
        system: {
          ...rawSys,
          carried: false,
        },
      });
    }
    if (itemsToCreate.length > 0) {
      crewAdditions.push({
        crewId: crew.id,
        crewName: crew.name,
        itemsToCreate,
      });
    }
  }

  const characterRemovals: Array<{
    readonly characterId: string;
    readonly characterName: string;
    readonly itemIdsToDelete: string[];
  }> = [];

  for (const char of characters) {
    const itemIdsToDelete = char.items
      .filter((it) => it.type === "gear" && it.rarity === "universal" && !it.fine && it.id)
      .map((it) => it.id);
    if (itemIdsToDelete.length > 0) {
      characterRemovals.push({
        characterId: char.id,
        characterName: char.name,
        itemIdsToDelete,
      });
    }
  }

  return {
    crewAdditions,
    characterRemovals,
    hasChanges: crewAdditions.length > 0 || characterRemovals.length > 0,
  };
}

/**
 * Minimal snapshot of an existing `npc` Actor for v2 description-to-traits migration planning.
 */
export interface NpcDescriptionMigrationSnapshot {
  readonly id: string;
  readonly name: string;
  readonly species: string;
  readonly gender: string;
  readonly homeworld: string;
  readonly height: string;
  readonly skinLabel: string;
  readonly skinColor: string;
  readonly featureLabel: string;
  readonly featureDesc: string;
  readonly eyeColor: string;
  readonly firstLook: string;
  readonly demeanor: string;
  readonly description: string;
}

/**
 * Planned `Actor.update(...)` payload for migrating a single NPC's HTML description.
 */
export interface NpcDescriptionMigrationUpdate {
  readonly npcId: string;
  readonly npcName: string;
  readonly patch: Record<string, unknown>;
}

/**
 * Plan idempotent v2 migration moving generated HTML summary paragraphs from `npc.system.description`
 * into structured trait fields (`gender`, `homeworld`, `height`, `skinLabel`, `skinColor`,
 * `featureLabel`, `featureDesc`, `eyeColor`, `firstLook`, `demeanor`), never overwriting
 * non-empty fields and preserving any custom or unparseable description text.
 *
 * @param npcs - Existing world `npc` Actor snapshots.
 * @returns List of `NpcDescriptionMigrationUpdate` patches to apply.
 */
export function planNpcDescriptionMigration(
  npcs: readonly NpcDescriptionMigrationSnapshot[],
): NpcDescriptionMigrationUpdate[] {
  const updates: NpcDescriptionMigrationUpdate[] = [];

  for (const npc of npcs) {
    if (!npc.description.trim()) continue;
    const parsed = parseGeneratedNpcDescription(npc.description);
    if (!parsed.didMigrate) continue;

    const patch: Record<string, unknown> = {};
    const fieldPairs: ReadonlyArray<
      readonly [keyof NpcDescriptionMigrationSnapshot, keyof typeof parsed.extracted]
    > = [
      ["species", "species"],
      ["gender", "gender"],
      ["homeworld", "homeworld"],
      ["height", "height"],
      ["skinLabel", "skinLabel"],
      ["skinColor", "skinColor"],
      ["featureLabel", "featureLabel"],
      ["featureDesc", "featureDesc"],
      ["eyeColor", "eyeColor"],
      ["firstLook", "firstLook"],
      ["demeanor", "demeanor"],
    ];

    for (const [npcKey, extKey] of fieldPairs) {
      const incomingVal = parsed.extracted[extKey];
      const existingVal = npc[npcKey];
      if (typeof incomingVal === "string" && incomingVal.trim() && !existingVal.trim()) {
        patch[`system.${npcKey}`] = incomingVal;
      }
    }
    patch["system.description"] = parsed.remainingHtml;

    updates.push({
      npcId: npc.id,
      npcName: npc.name,
      patch,
    });
  }

  return updates;
}
