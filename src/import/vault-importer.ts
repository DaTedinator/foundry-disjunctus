import { ensureFolderPath } from "../documents/folders.js";

/**
 * Shape of a single serialized Foundry document entry in `vault-data.json`.
 */
interface VaultDocEntry {
  readonly name: string;
  readonly type: string;
  readonly img: string;
  readonly subfolder?: string;
  readonly system: Record<string, unknown>;
}

/**
 * Shape of the compiled `systems/disjunctus/data/vault-data.json` bundle.
 */
interface VaultDataBundle {
  readonly abilities: VaultDocEntry[];
  readonly forcePowers: VaultDocEntry[];
  readonly classes: VaultDocEntry[];
  readonly heritages: VaultDocEntry[];
  readonly gear: VaultDocEntry[];
  readonly skills?: VaultDocEntry[];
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
 * Upsert a batch of Item entries using batched `createDocuments` / `updateDocuments`,
 * optionally placing them into a subtype folder tagged for a sidebar tab.
 *
 * @param entries - Vault Item entries to import.
 * @param getFolder - Optional function returning the subtype folder name.
 * @param tabName - Optional sidebar tab tag for created folders.
 * @param subtabName - Optional subtab tag for created folders.
 * @returns Counts of created and updated Items.
 */
async function upsertItems(
  entries: readonly VaultDocEntry[],
  getFolder?: (entry: VaultDocEntry) => string,
  tabName?: string,
  subtabName?: string,
): Promise<VaultImportSummary> {
  const toCreate: Record<string, unknown>[] = [];
  const toUpdate: Record<string, unknown>[] = [];
  const flags = tabName
    ? { disjunctus: { tab: tabName, ...(subtabName ? { subtab: subtabName } : {}) } }
    : undefined;

  for (const entry of entries) {
    const folderName = getFolder ? getFolder(entry) : undefined;
    const folderId = folderName ? await ensureFolderPath([folderName], "Item", flags) : null;
    const existing = game.items.contents.find(
      (item) => item.name === entry.name && item.type === entry.type,
    );
    if (existing) {
      toUpdate.push({
        _id: existing.id,
        img: entry.img,
        system: entry.system,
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
 * into `rootFolder / subfolder` tagged for a sidebar tab.
 *
 * @param entries - Vault Actor entries to import.
 * @param rootFolder - Top-level Actor folder name.
 * @param getSubfolder - Function deriving subfolder name from an entry.
 * @param tabName - Sidebar tab tag for created folders.
 * @param subtabName - Subtab tag for created folders.
 * @returns Counts of created and updated Actors.
 */
async function upsertActors(
  entries: readonly VaultDocEntry[],
  rootFolder: string,
  getSubfolder?: (entry: VaultDocEntry) => string,
  tabName?: string,
  subtabName?: string,
): Promise<VaultImportSummary> {
  const toCreate: Record<string, unknown>[] = [];
  const toUpdate: Record<string, unknown>[] = [];
  const flags = tabName
    ? { disjunctus: { tab: tabName, ...(subtabName ? { subtab: subtabName } : {}) } }
    : undefined;

  for (const entry of entries) {
    const sub = getSubfolder ? getSubfolder(entry) : undefined;
    const segments = sub ? [rootFolder, sub] : [rootFolder];
    const folderId = await ensureFolderPath(segments, "Actor", flags);
    const existing = game.actors.contents.find(
      (actor) => actor.name === entry.name && actor.type === entry.type,
    );
    if (existing) {
      toUpdate.push({
        _id: existing.id,
        img: entry.img,
        system: entry.system,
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
 * Fetch `systems/disjunctus/data/vault-data.json` and import or update all
 * Abilities, Force Powers, Classes, Heritages, Gear, Skills, and Contacts into the
 * current Foundry world.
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

  add(
    await upsertItems(
      bundle.abilities,
      (e) => {
        const cat = typeof e.system.category === "string" ? e.system.category.trim() : "";
        return cat || "General";
      },
      "playbooks",
      "abilities",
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
        return formatFolderLabel(cat);
      },
      "theForce",
      "forcePowers",
    ),
  );

  add(await upsertItems(bundle.gear));
  add(await upsertItems(bundle.skills ?? []));

  const abilityUuidByName = new Map<string, string>();
  const itemUuidByName = new Map<string, string>();
  for (const item of game.items.contents) {
    if (item.type === "ability") {
      abilityUuidByName.set(item.name.toLowerCase(), item.uuid);
    } else if (item.type === "gear" || item.type === "skill") {
      itemUuidByName.set(item.name.toLowerCase(), item.uuid);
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
  add(await upsertActors(bundle.contacts, "Contacts", undefined, "people", "npcs"));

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
