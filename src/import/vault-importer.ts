import {
  FACTION_CATEGORY_LABELS,
  SHIP_UPGRADE_TYPE_LABELS,
  ZONE_UPGRADE_TYPE_LABELS,
  normalizeFactionCategory,
} from "../data/constants.js";
import { ensureFolderPath } from "../documents/folders.js";
import {
  mergeAbilityPlayState,
  mergeFactionPlayState,
  mergeNpcPlayState,
  mergeUpgradePlayState,
  mergeZonePlayState,
} from "../logic/vault-merge.js";
import {
  getAbilitySystem,
  getFactionSystem,
  getNpcSystem,
  getUpgradeSystem,
  getZoneSystem,
} from "../types/system.js";

/**
 * Shape of a single serialized Foundry document entry in `vault-data.json`.
 */
interface VaultDocEntry {
  readonly name: string;
  readonly type: string;
  readonly img: string;
  readonly subfolder?: string;
  readonly parentFactionName?: string;
  readonly zoneUpgrades?: readonly string[];
  readonly zoneTutors?: readonly string[];
  readonly system: Record<string, unknown>;
}

/**
 * Shape of the compiled `systems/disjunctus/data/vault-data.json` bundle.
 */
interface VaultDataBundle {
  readonly abilities: VaultDocEntry[];
  readonly forcePowers: VaultDocEntry[];
  readonly crewAbilities?: VaultDocEntry[];
  readonly shipUpgrades?: VaultDocEntry[];
  readonly zoneUpgrades?: VaultDocEntry[];
  readonly classes: VaultDocEntry[];
  readonly heritages: VaultDocEntry[];
  readonly gear: VaultDocEntry[];
  readonly skills?: VaultDocEntry[];
  readonly factions?: VaultDocEntry[];
  readonly generalNpcs?: VaultDocEntry[];
  readonly tutors?: VaultDocEntry[];
  readonly zones?: VaultDocEntry[];
  readonly contacts: VaultDocEntry[];
}

/**
 * Summary counts returned by `importVaultData()`.
 */
export interface VaultImportSummary {
  readonly created: number;
  readonly updated: number;
}

/**
 * Capitalize a folder label cleanly.
 *
 * @param raw - Raw subfolder string.
 * @returns Title-cased folder name.
 */
function formatFolderLabel(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "General";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Resolve folder segments and upsert an Item batch via batched `createDocuments` /
 * `updateDocuments`, applying an optional non-destructive `mergeSystem` transform on updates.
 *
 * @param entries - Vault Item entries to import.
 * @param getFolderSegments - Optional function returning `[root, ...sub]` folder segments.
 * @param tabName - Optional sidebar tab tag for created folders.
 * @param subtabName - Optional subtab tag for created folders.
 * @param mergeSystem - Optional pure merge transform preserving live play state on existing Items.
 * @returns Counts of created and updated Items.
 */
async function upsertItems(
  entries: readonly VaultDocEntry[],
  getFolderSegments?: (entry: VaultDocEntry) => string[],
  tabName?: string,
  subtabName?: string,
  mergeSystem?: (existing: Item, incomingSystem: Record<string, unknown>) => Record<string, unknown>,
): Promise<VaultImportSummary> {
  const toCreate: Record<string, unknown>[] = [];
  const toUpdate: Record<string, unknown>[] = [];
  const flags = tabName
    ? { disjunctus: { tab: tabName, ...(subtabName ? { subtab: subtabName } : {}) } }
    : undefined;

  for (const entry of entries) {
    const segments = getFolderSegments ? getFolderSegments(entry) : [];
    const folderId = segments.length > 0 ? await ensureFolderPath(segments, "Item", flags) : null;
    const existing = game.items.contents.find(
      (item) => item.name === entry.name && item.type === entry.type,
    );
    if (existing) {
      const nextSystem = mergeSystem ? mergeSystem(existing, entry.system) : entry.system;
      toUpdate.push({
        _id: existing.id,
        img: entry.img,
        system: nextSystem,
        ...(folderId ? { folder: folderId } : {}),
      });
    } else {
      toCreate.push({
        name: entry.name,
        type: entry.type,
        img: entry.img,
        system: entry.system,
        ...(folderId ? { folder: folderId } : {}),
      });
    }
  }

  if (toUpdate.length > 0) await Item.updateDocuments(toUpdate);
  if (toCreate.length > 0) await Item.createDocuments(toCreate);

  return { created: toCreate.length, updated: toUpdate.length };
}

/**
 * Upsert a batch of Actor entries using batched `createDocuments` / `updateDocuments`
 * into `rootFolder / subfolder`, applying optional `resolveSystem` and non-destructive
 * `mergeSystem` callbacks on existing world Actors.
 *
 * @param entries - Vault Actor entries to import.
 * @param rootFolder - Top-level Actor folder name.
 * @param getSubfolder - Optional function deriving subfolder name from an entry.
 * @param tabName - Sidebar tab tag for created folders.
 * @param subtabName - Subtab tag for created folders.
 * @param resolveSystem - Optional transform resolving live UUID links before upsert.
 * @param mergeSystem - Optional pure merge transform preserving live play state on existing Actors.
 * @returns Counts of created and updated Actors.
 */
async function upsertActors(
  entries: readonly VaultDocEntry[],
  rootFolder: string,
  getSubfolder?: (entry: VaultDocEntry) => string,
  tabName?: string,
  subtabName?: string,
  resolveSystem?: (entry: VaultDocEntry) => Record<string, unknown>,
  mergeSystem?: (
    existing: Actor,
    resolvedIncoming: Record<string, unknown>,
    entry: VaultDocEntry,
  ) => Record<string, unknown>,
): Promise<VaultImportSummary> {
  const toCreate: Record<string, unknown>[] = [];
  const toUpdate: Record<string, unknown>[] = [];
  const flags = tabName
    ? { disjunctus: { tab: tabName, ...(subtabName ? { subtab: subtabName } : {}) } }
    : undefined;

  for (const entry of entries) {
    const sub = getSubfolder ? getSubfolder(entry) : "";
    const segments = sub ? [rootFolder, sub] : [rootFolder];
    const folderId = await ensureFolderPath(segments, "Actor", flags);
    const existing = game.actors.contents.find(
      (actor) => actor.name === entry.name && actor.type === entry.type,
    );
    const incomingSystem = resolveSystem ? resolveSystem(entry) : entry.system;
    if (existing) {
      const nextSystem = mergeSystem
        ? mergeSystem(existing, incomingSystem, entry)
        : incomingSystem;
      toUpdate.push({
        _id: existing.id,
        img: entry.img,
        system: nextSystem,
        ...(folderId ? { folder: folderId } : {}),
      });
    } else {
      toCreate.push({
        name: entry.name,
        type: entry.type,
        img: entry.img,
        system: incomingSystem,
        ...(folderId ? { folder: folderId } : {}),
      });
    }
  }

  if (toUpdate.length > 0) await Actor.updateDocuments(toUpdate);
  if (toCreate.length > 0) await Actor.createDocuments(toCreate);

  return { created: toCreate.length, updated: toUpdate.length };
}

/**
 * Resolve plain note names to live world Item UUIDs using a lookup map.
 *
 * @param names - Raw list of names or UUIDs.
 * @param uuidByName - Map of lowercase item name -> world `Item.uuid`.
 * @returns Array of resolved UUIDs (falling back to the original string if missing).
 */
function resolveWorldItemLinks(
  names: unknown,
  uuidByName: ReadonlyMap<string, string>,
): string[] {
  if (!Array.isArray(names)) return [];
  return names
    .filter((n): n is string => typeof n === "string" && n.trim().length > 0)
    .map((n) => uuidByName.get(n.trim().toLowerCase()) ?? n);
}

/**
 * Resolve starting item/skill `{ item, fine }` entries against world Gear and Skill UUIDs.
 *
 * @param rawItems - Raw starting items array from compiled vault JSON.
 * @param uuidByName - Map of lowercase gear/skill name -> world `Item.uuid`.
 * @returns Normalized `{ item, fine }[]` array with resolved UUIDs where found.
 */
function resolveStartingItemLinks(
  rawItems: unknown,
  uuidByName: ReadonlyMap<string, string>,
): Array<{ item: string; fine: boolean }> {
  if (!Array.isArray(rawItems)) return [];
  const result: Array<{ item: string; fine: boolean }> = [];
  for (const entry of rawItems) {
    if (typeof entry === "string" && entry.trim()) {
      const key = entry.trim();
      result.push({ item: uuidByName.get(key.toLowerCase()) ?? key, fine: false });
    } else if (typeof entry === "object" && entry !== null) {
      const rec = entry as { item?: unknown; fine?: unknown };
      if (typeof rec.item !== "string" || !rec.item.trim()) continue;
      const key = rec.item.trim();
      result.push({
        item: uuidByName.get(key.toLowerCase()) ?? key,
        fine: rec.fine === true,
      });
    }
  }
  return result;
}

/**
 * Resolve starting item links inside every Class kit.
 *
 * @param rawKits - Raw kits array from compiled vault JSON.
 * @param uuidByName - Map of lowercase gear/skill name -> world `Item.uuid`.
 * @returns Resolved kits array.
 */
function resolveKitItemLinks(
  rawKits: unknown,
  uuidByName: ReadonlyMap<string, string>,
): unknown[] {
  if (!Array.isArray(rawKits)) return [];
  return rawKits.map((kit) => {
    if (typeof kit !== "object" || kit === null) return kit;
    const rec = kit as Record<string, unknown>;
    return {
      ...rec,
      startingItems: resolveStartingItemLinks(rec.startingItems, uuidByName),
    };
  });
}

/**
 * Synchronize embedded locked Zone Upgrades (`Base`, `Vehicle`, `General`) on an imported
 * `zone` Actor non-destructively, preserving `unlocked` / options / improvements / enhancements
 * on already-embedded upgrades while embedding newly added Zone Upgrades from the vault.
 */
async function syncZoneEmbeddedUpgrades(
  zoneEntries: readonly VaultDocEntry[],
  zoneUpgradeByName: ReadonlyMap<string, Item>,
): Promise<void> {
  for (const entry of zoneEntries) {
    const rawNames = Array.isArray(entry.zoneUpgrades) ? entry.zoneUpgrades : [];
    if (rawNames.length === 0) continue;
    const zoneActor = game.actors.contents.find(
      (a) => a.type === "zone" && a.name === entry.name,
    );
    if (!zoneActor) continue;

    const toCreate: Record<string, unknown>[] = [];
    const toUpdate: Record<string, unknown>[] = [];

    for (const upgradeName of rawNames) {
      const worldTemplate = zoneUpgradeByName.get(upgradeName.trim().toLowerCase());
      if (!worldTemplate) continue;
      const templateObj = worldTemplate.toObject() as {
        name: string;
        type: string;
        img: string;
        system: Record<string, unknown>;
      };
      const existingEmbedded = zoneActor.items.contents.find(
        (i) => i.type === "upgrade" && i.name.toLowerCase() === worldTemplate.name.toLowerCase(),
      );
      if (existingEmbedded) {
        const mergedSys = mergeUpgradePlayState(
          getUpgradeSystem(existingEmbedded),
          templateObj.system,
        );
        toUpdate.push({
          _id: existingEmbedded.id,
          img: templateObj.img,
          system: mergedSys,
        });
      } else {
        toCreate.push({
          name: templateObj.name,
          type: "upgrade",
          img: templateObj.img,
          system: {
            ...templateObj.system,
            unlocked: false,
          },
        });
      }
    }

    if (toUpdate.length > 0) await zoneActor.updateEmbeddedDocuments("Item", toUpdate);
    if (toCreate.length > 0) await zoneActor.createEmbeddedDocuments("Item", toCreate);
  }
}

/**
 * Fetch `systems/disjunctus/data/vault-data.json` and import or non-destructively update
 * all vault Items (Abilities, Force Powers, Crew Abilities, Ship/Zone Upgrades, Gear, Skills,
 * Classes, Heritages) and Actors (Factions, General NPCs, Tutors, Zones/Systems) into
 * the current Foundry world.
 *
 * @returns Aggregate created/updated document counts.
 */
export async function importVaultData(): Promise<VaultImportSummary> {
  if (game.user?.isGM !== true) {
    ui.notifications.error("Only a GM can import Disjunctus vault data.");
    return { created: 0, updated: 0 };
  }

  const response = await fetch("systems/disjunctus/data/vault-data.json");
  if (!response.ok) {
    ui.notifications.error(`Failed to load vault-data.json (${response.status}).`);
    return { created: 0, updated: 0 };
  }

  const bundle = (await response.json()) as VaultDataBundle;
  let created = 0;
  let updated = 0;

  const add = (res: VaultImportSummary): void => {
    created += res.created;
    updated += res.updated;
  };

  // 1. Abilities, Force Powers, and Crew Abilities (preserve enhancement unlock states)
  add(
    await upsertItems(
      bundle.abilities,
      (e) => {
        const cat = typeof e.system.category === "string" ? e.system.category.trim() : "";
        return [cat || "General"];
      },
      "playbooks",
      "abilities",
      (existing, incoming) => mergeAbilityPlayState(getAbilitySystem(existing), incoming),
    ),
  );
  add(
    await upsertItems(
      bundle.forcePowers,
      (e) => {
        const cat =
          typeof e.system.category === "string" && e.system.category.trim()
            ? e.system.category
            : typeof e.system.discipline === "string"
              ? e.system.discipline
              : "other";
        return [formatFolderLabel(cat)];
      },
      "theForce",
      "forcePowers",
      (existing, incoming) => mergeAbilityPlayState(getAbilitySystem(existing), incoming),
    ),
  );
  add(
    await upsertItems(
      bundle.crewAbilities ?? [],
      () => ["Crew Abilities"],
      "playbooks",
      "crewAbilities",
      (existing, incoming) => mergeAbilityPlayState(getAbilitySystem(existing), incoming),
    ),
  );

  // 2. Ship Upgrades & Zone Upgrades (preserve unlocked / option / improvement / enhancement states)
  add(
    await upsertItems(
      bundle.shipUpgrades ?? [],
      (e) => {
        const uType = typeof e.system.upgradeType === "string" ? e.system.upgradeType : "upgrade";
        const subLabel =
          SHIP_UPGRADE_TYPE_LABELS[uType as keyof typeof SHIP_UPGRADE_TYPE_LABELS] ?? "Upgrades";
        return ["Ship Upgrades", `${subLabel}s`];
      },
      "upgrades",
      "ship",
      (existing, incoming) => mergeUpgradePlayState(getUpgradeSystem(existing), incoming),
    ),
  );
  add(
    await upsertItems(
      bundle.zoneUpgrades ?? [],
      (e) => {
        const uType = typeof e.system.upgradeType === "string" ? e.system.upgradeType : "general";
        const subLabel =
          ZONE_UPGRADE_TYPE_LABELS[uType as keyof typeof ZONE_UPGRADE_TYPE_LABELS] ?? "General";
        return ["Zone Upgrades", subLabel === "General" ? "General" : `${subLabel}s`];
      },
      "upgrades",
      "zone",
      (existing, incoming) => mergeUpgradePlayState(getUpgradeSystem(existing), incoming),
    ),
  );

  // 3. Gear & Skills
  add(await upsertItems(bundle.gear));
  add(await upsertItems(bundle.skills ?? []));

  const abilityUuidByName = new Map<string, string>();
  const itemUuidByName = new Map<string, string>();
  const zoneUpgradeByName = new Map<string, Item>();
  for (const item of game.items.contents) {
    if (item.type === "ability") {
      abilityUuidByName.set(item.name.toLowerCase(), item.uuid);
    } else if (item.type === "gear" || item.type === "skill") {
      itemUuidByName.set(item.name.toLowerCase(), item.uuid);
    } else if (item.type === "upgrade" && getUpgradeSystem(item).scope === "zone") {
      zoneUpgradeByName.set(item.name.toLowerCase(), item);
    }
  }

  // Second pass: resolve `gear.system.dependsOn` note names to live world Item UUIDs.
  const gearDepUpdates: Record<string, unknown>[] = [];
  for (const item of game.items.contents) {
    if (item.type !== "gear") continue;
    const rawDep = typeof item.system.dependsOn === "string" ? item.system.dependsOn.trim() : "";
    if (!rawDep || rawDep.includes(".")) continue;
    const resolvedDep = itemUuidByName.get(rawDep.toLowerCase());
    if (resolvedDep) {
      gearDepUpdates.push({ _id: item.id, "system.dependsOn": resolvedDep });
    }
  }
  if (gearDepUpdates.length > 0) {
    await Item.updateDocuments(gearDepUpdates);
  }

  // 4. Classes & Heritages
  const resolvedClasses: VaultDocEntry[] = bundle.classes.map((cls) => ({
    ...cls,
    system: {
      ...cls.system,
      startingAbilities: resolveWorldItemLinks(cls.system.startingAbilities, abilityUuidByName),
      startingItems: resolveStartingItemLinks(cls.system.startingItems, itemUuidByName),
      kits: resolveKitItemLinks(cls.system.kits, itemUuidByName),
    },
  }));

  const resolvedHeritages: VaultDocEntry[] = bundle.heritages.map((her) => {
    const rawFulfilment =
      typeof her.system.fulfilmentAbility === "string" ? her.system.fulfilmentAbility : "";
    const resolvedFulfilment = rawFulfilment
      ? (abilityUuidByName.get(rawFulfilment.toLowerCase()) ?? rawFulfilment)
      : "";
    return {
      ...her,
      system: {
        ...her.system,
        startingPowers: resolveWorldItemLinks(her.system.startingPowers, abilityUuidByName),
        startingItems: resolveStartingItemLinks(her.system.startingItems, itemUuidByName),
        fulfilmentAbility: resolvedFulfilment,
      },
    };
  });

  add(await upsertItems(resolvedClasses));
  add(await upsertItems(resolvedHeritages));

  // 5. Factions (upsert first, then resolve `parentFactionName` -> `parentUuid`)
  const factionEntries = bundle.factions ?? [];
  add(
    await upsertActors(
      factionEntries,
      "Factions",
      (e) => FACTION_CATEGORY_LABELS[normalizeFactionCategory(e.system.category)],
      "factions",
      "factions",
      undefined,
      (existing, incoming) => mergeFactionPlayState(getFactionSystem(existing), incoming),
    ),
  );

  const factionUuidByName = new Map<string, string>();
  for (const actor of game.actors.contents) {
    if (actor.type === "faction") {
      factionUuidByName.set(actor.name.toLowerCase(), actor.uuid);
    }
  }

  const parentFactionUpdates: Record<string, unknown>[] = [];
  for (const entry of factionEntries) {
    const parentName = entry.parentFactionName?.trim();
    if (!parentName) continue;
    const childActor = game.actors.contents.find(
      (a) => a.type === "faction" && a.name === entry.name,
    );
    const parentUuid = factionUuidByName.get(parentName.toLowerCase());
    if (childActor && parentUuid && childActor.uuid !== parentUuid) {
      parentFactionUpdates.push({ _id: childActor.id, "system.parentUuid": parentUuid });
    }
  }
  if (parentFactionUpdates.length > 0) {
    await Actor.updateDocuments(parentFactionUpdates);
  }

  // 6. General NPCs & Tutors
  add(
    await upsertActors(
      bundle.generalNpcs ?? [],
      "General NPCs",
      undefined,
      "people",
      "npcs",
      (entry) => {
        const fName =
          typeof entry.system.factionName === "string" ? entry.system.factionName.trim() : "";
        const resolvedFaction = fName ? (factionUuidByName.get(fName.toLowerCase()) ?? "") : "";
        return {
          ...entry.system,
          factionUuid: resolvedFaction,
        };
      },
      (existing, incoming) => mergeNpcPlayState(getNpcSystem(existing), incoming),
    ),
  );

  add(
    await upsertActors(
      bundle.tutors ?? [],
      "Tutors",
      undefined,
      "people",
      "npcs",
      (entry) => ({
        ...entry.system,
        tutorAbilities: resolveWorldItemLinks(entry.system.tutorAbilities, abilityUuidByName),
      }),
      (existing, incoming) => mergeNpcPlayState(getNpcSystem(existing), incoming),
    ),
  );

  const tutorUuidByName = new Map<string, string>();
  for (const actor of game.actors.contents) {
    if (actor.type === "npc" && getNpcSystem(actor).isTutor) {
      tutorUuidByName.set(actor.name.toLowerCase(), actor.uuid);
    }
  }

  // 7. Zones / Systems (linking Tutors + syncing embedded Zone Upgrades non-destructively)
  const zoneEntries = bundle.zones ?? [];
  add(
    await upsertActors(
      zoneEntries,
      "Zones",
      undefined,
      "zones",
      undefined,
      (entry) => {
        const tutorNames = Array.isArray(entry.zoneTutors) ? entry.zoneTutors : [];
        const tutors = tutorNames
          .map((name) => tutorUuidByName.get(name.trim().toLowerCase()))
          .filter((uuid): uuid is string => Boolean(uuid))
          .map((uuid) => ({ actorUuid: uuid, unlocked: false }));
        return {
          ...entry.system,
          tutors,
        };
      },
      (existing, incoming) => {
        const incomingTutorList = Array.isArray(incoming.tutors)
          ? (incoming.tutors as Array<{ actorUuid: string }>).map((t) => t.actorUuid)
          : [];
        return mergeZonePlayState(getZoneSystem(existing), incoming, incomingTutorList);
      },
    ),
  );
  await syncZoneEmbeddedUpgrades(zoneEntries, zoneUpgradeByName);

  // 8. Legacy Contacts (only if explicitly compiled with `--include-contacts`)
  if (bundle.contacts.length > 0) {
    add(await upsertActors(bundle.contacts, "Contacts", undefined, "people", "npcs"));
  }

  ui.notifications.info(`Disjunctus Vault Import complete: ${created} created, ${updated} updated.`);
  return { created, updated };
}

/**
 * Delete all world Actors, Items, and Folders immediately without confirmation.
 * Intended strictly for console testing of re-imports via `game.disjunctus.deleteEverything()`.
 */
export async function deleteEverything(): Promise<void> {
  const itemIds = game.items.contents.map((i) => i.id);
  const actorIds = game.actors.contents.map((a) => a.id);
  const folderIds = game.folders.contents.map((f) => f.id);

  if (itemIds.length > 0) await Item.deleteDocuments(itemIds);
  if (actorIds.length > 0) await Actor.deleteDocuments(actorIds);
  if (folderIds.length > 0) await Folder.deleteDocuments(folderIds);

  ui.notifications.info(
    `Deleted ${actorIds.length} actors, ${itemIds.length} items, ${folderIds.length} folders.`,
  );
}
