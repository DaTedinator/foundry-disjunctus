import { SYSTEM_ID } from "../data/constants.js";
import {
  CURRENT_MIGRATION_VERSION,
  planNpcDescriptionMigration,
  planUniversalGearMigration,
} from "../logic/migrations.js";
import { getGearSystem, getNpcSystem } from "../types/system.js";

function readMigrationVersion(): number {
  try {
    const raw = game.settings.get(SYSTEM_ID, "migrationVersion");
    return typeof raw === "number" && Number.isFinite(raw) ? Math.trunc(raw) : 0;
  } catch {
    return 0;
  }
}

/**
 * Run pending world data migrations as the Active GM on `ready` (or manually via
 * `game.disjunctus.runMigrations()`), updating `migrationVersion` upon completion.
 *
 * @param force - When `true`, re-runs idempotent migration steps regardless of stored version.
 */
export async function runSystemMigrations(force = false): Promise<void> {
  if (game.user?.isActiveGM !== true) return;
  const currentVersion = readMigrationVersion();
  if (!force && currentVersion >= CURRENT_MIGRATION_VERSION) return;

  if (force || currentVersion < 1) {
    const universalTemplates = game.items.contents
      .filter((i) => i.type === "gear" && getGearSystem(i).rarity === "universal")
      .map((i) => ({
        name: i.name,
        rarity: getGearSystem(i).rarity,
        data: i.toObject(),
      }));

    const crews = game.actors.contents
      .filter((a) => a.type === "crew")
      .map((c) => ({
        id: c.id,
        name: c.name,
        gearNames: c.items.contents.filter((i) => i.type === "gear").map((i) => i.name),
      }));

    const characters = game.actors.contents
      .filter((a) => a.type === "character")
      .map((pc) => ({
        id: pc.id,
        name: pc.name,
        items: pc.items.contents.map((it) => {
          const gSys = it.type === "gear" ? getGearSystem(it) : null;
          return {
            id: it.id,
            type: it.type,
            name: it.name,
            rarity: gSys?.rarity ?? "",
            fine: gSys?.fine ?? false,
          };
        }),
      }));

    const plan = planUniversalGearMigration(universalTemplates, crews, characters);

    for (const add of plan.crewAdditions) {
      const crewActor = game.actors.get(add.crewId);
      if (crewActor) {
        await crewActor.createEmbeddedDocuments("Item", add.itemsToCreate);
      }
    }

    for (const rem of plan.characterRemovals) {
      const pcActor = game.actors.get(rem.characterId);
      if (pcActor) {
        await pcActor.deleteEmbeddedDocuments("Item", rem.itemIdsToDelete);
      }
    }

    if (plan.hasChanges) {
      ui.notifications.info(
        `Disjunctus Migration v1: Seeded Armory on ${plan.crewAdditions.length} Crew(s), cleaned standard universal gear on ${plan.characterRemovals.length} Character(s).`,
      );
    }
  }

  if (force || currentVersion < 2) {
    const npcSnapshots = game.actors.contents
      .filter((a) => a.type === "npc")
      .map((npc) => {
        const nSys = getNpcSystem(npc);
        return {
          id: npc.id,
          name: npc.name,
          species: nSys.species,
          gender: nSys.gender,
          homeworld: nSys.homeworld,
          height: nSys.height,
          skinLabel: nSys.skinLabel,
          skinColor: nSys.skinColor,
          featureLabel: nSys.featureLabel,
          featureDesc: nSys.featureDesc,
          eyeColor: nSys.eyeColor,
          firstLook: nSys.firstLook,
          demeanor: nSys.demeanor,
          description: nSys.description,
        };
      });

    const npcUpdates = planNpcDescriptionMigration(npcSnapshots);
    for (const upd of npcUpdates) {
      const npcActor = game.actors.get(upd.npcId);
      if (npcActor) {
        await npcActor.update(upd.patch);
      }
    }

    if (npcUpdates.length > 0) {
      ui.notifications.info(
        `Disjunctus Migration v2: Migrated structured appearance traits on ${npcUpdates.length} NPC(s).`,
      );
    }
  }

  await game.settings.set(SYSTEM_ID, "migrationVersion", CURRENT_MIGRATION_VERSION);
}
