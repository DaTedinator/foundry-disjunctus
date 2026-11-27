import {
  SHIP_UPGRADE_TYPES,
  SHIP_UPGRADE_TYPE_LABELS,
  matchesActorRef,
  type ShipUpgradeType,
} from "../data/constants.js";

/**
 * Symmetric Faction/Crew relationship entry stored on `system.relations`.
 */
export interface FactionRelationEntry {
  readonly actorUuid: string;
  readonly status: number;
}

/**
 * Zone NPC association entry stored on `ZoneData.system.npcs`.
 */
export interface ZoneNpcEntry {
  readonly actorUuid: string;
  readonly role: string;
}

/**
 * Grouped Ship Upgrade display bucket keyed by `ShipUpgradeType`.
 */
export interface ShipUpgradeGroup<T> {
  readonly key: ShipUpgradeType;
  readonly label: string;
  readonly items: T[];
}

/**
 * Clamp a Faction relation status value to integer `-3..+3` (`0` for non-finite input).
 *
 * @param raw - Candidate relation value.
 * @returns Clamped integer `-3..3`.
 */
export function clampRelationStatus(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 0;
  return Math.max(-3, Math.min(3, Math.trunc(num)));
}

/**
 * Format a numeric Faction relation status (`-3..+3`) with explicit `+` for positive values.
 *
 * @param status - Relation status number.
 * @returns Formatted label (`"+3"`, `"0"`, `"-2"`, etc.).
 */
export function formatRelationStatus(status: number): string {
  const clamped = clampRelationStatus(status);
  return clamped > 0 ? `+${clamped}` : String(clamped);
}

function normalizeRelations(rawList: unknown): FactionRelationEntry[] {
  if (!Array.isArray(rawList)) return [];
  const list: FactionRelationEntry[] = [];
  for (const item of rawList) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as { actorUuid?: unknown; status?: unknown };
    if (typeof rec.actorUuid !== "string") continue;
    const actorUuid = rec.actorUuid.trim();
    if (!actorUuid) continue;
    list.push({
      actorUuid,
      status: clampRelationStatus(rec.status),
    });
  }
  return list;
}

/**
 * Immutably insert or update a Faction/Crew relation entry by Actor reference.
 *
 * @param relations - Existing `system.relations` array.
 * @param targetRef - Target Actor `uuid` and `id`.
 * @param status - Desired relation status (`-3..+3`).
 * @returns New normalized `relations` array and whether any change occurred.
 */
export function upsertFactionRelation(
  relations: unknown,
  targetRef: { readonly uuid: string; readonly id: string },
  status: number,
): { readonly relations: FactionRelationEntry[]; readonly changed: boolean } {
  const nextStatus = clampRelationStatus(status);
  const normalized = normalizeRelations(relations);
  const existingIdx = normalized.findIndex((r) => matchesActorRef(r.actorUuid, targetRef));

  if (existingIdx === -1) {
    return {
      relations: [...normalized, { actorUuid: targetRef.uuid, status: nextStatus }],
      changed: true,
    };
  }

  const current = normalized[existingIdx];
  if (current && current.status === nextStatus) {
    return { relations: normalized, changed: false };
  }

  return {
    relations: normalized.map((r, i) =>
      i === existingIdx ? { actorUuid: r.actorUuid, status: nextStatus } : r,
    ),
    changed: true,
  };
}

/**
 * Immutably remove a Faction/Crew relation entry matching `targetRef`.
 *
 * @param relations - Existing `system.relations` array.
 * @param targetRef - Target Actor `uuid` and `id`.
 * @returns Filtered `relations` array and whether an entry was removed.
 */
export function removeFactionRelation(
  relations: unknown,
  targetRef: { readonly uuid: string; readonly id: string },
): { readonly relations: FactionRelationEntry[]; readonly changed: boolean } {
  const normalized = normalizeRelations(relations);
  const filtered = normalized.filter((r) => !matchesActorRef(r.actorUuid, targetRef));
  return {
    relations: filtered,
    changed: filtered.length !== normalized.length,
  };
}

/**
 * Detect whether setting `candidateParentUuid` as the Parent of `factionUuid` would
 * introduce a self-reference or multi-hop hierarchy cycle.
 *
 * @param factionUuid - Child Faction UUID being updated.
 * @param candidateParentUuid - Proposed parent Faction UUID.
 * @param parentLookup - Map of `factionUuid -> parentUuid` across world Factions.
 * @returns `true` if a cycle would be created.
 */
export function wouldCreateParentCycle(
  factionUuid: string,
  candidateParentUuid: string,
  parentLookup: ReadonlyMap<string, string>,
): boolean {
  const child = factionUuid.trim();
  const candidate = candidateParentUuid.trim();
  if (!candidate) return false;
  if (candidate === child) return true;

  const visited = new Set<string>([child]);
  let curr = candidate;
  while (curr) {
    if (visited.has(curr)) return true;
    visited.add(curr);
    curr = parentLookup.get(curr)?.trim() ?? "";
  }
  return false;
}

/**
 * Format a Crew reputation word/phrase as `"A <rep> Crew"` or `"An <rep> Crew"`.
 *
 * @param reputation - Raw reputation word (e.g., `"Strange"`, `"Elite"`).
 * @returns Formatted Crew header subtitle.
 */
export function formatReputationPhrase(reputation: string): string {
  const trimmed = reputation.trim();
  if (!trimmed) return "A ... Crew";
  const article = /^[aeiou]/i.test(trimmed) ? "An" : "A";
  return `${article} ${trimmed} Crew`;
}

function normalizeZoneNpcs(rawList: unknown): ZoneNpcEntry[] {
  if (!Array.isArray(rawList)) return [];
  const entries: ZoneNpcEntry[] = [];
  for (const entry of rawList) {
    if (typeof entry !== "object" || entry === null) continue;
    const rec = entry as { actorUuid?: unknown; role?: unknown };
    if (typeof rec.actorUuid !== "string") continue;
    const actorUuid = rec.actorUuid.trim();
    if (!actorUuid) continue;
    entries.push({
      actorUuid,
      role: typeof rec.role === "string" ? rec.role.trim() : "",
    });
  }
  return entries;
}

/**
 * Immutably add or update an NPC association and optional Zone role on `ZoneData.npcs`.
 *
 * @param npcs - Existing `system.npcs` array.
 * @param targetRef - Target NPC Actor `uuid` and `id`.
 * @param role - Optional Zone-specific role string (omitted preserves existing role).
 * @returns New `ZoneNpcEntry[]` array.
 */
export function upsertZoneNpc(
  npcs: unknown,
  targetRef: { readonly uuid: string; readonly id: string },
  role?: string,
): ZoneNpcEntry[] {
  const normalized = normalizeZoneNpcs(npcs);
  const existingIdx = normalized.findIndex((n) => matchesActorRef(n.actorUuid, targetRef));
  if (existingIdx === -1) {
    return [...normalized, { actorUuid: targetRef.uuid, role: (role ?? "").trim() }];
  }
  if (role === undefined) return normalized;
  const nextRole = role.trim();
  return normalized.map((n, i) =>
    i === existingIdx ? { actorUuid: n.actorUuid, role: nextRole } : n,
  );
}

/**
 * Immutably remove an NPC entry matching `targetRef` from `ZoneData.npcs`.
 *
 * @param npcs - Existing `system.npcs` array.
 * @param targetRef - Target NPC Actor `uuid` and `id`.
 * @returns Filtered `ZoneNpcEntry[]` array.
 */
export function removeZoneNpc(
  npcs: unknown,
  targetRef: { readonly uuid: string; readonly id: string },
): ZoneNpcEntry[] {
  return normalizeZoneNpcs(npcs).filter((n) => !matchesActorRef(n.actorUuid, targetRef));
}

/**
 * Group Ship Upgrades into ordered buckets by `SHIP_UPGRADE_TYPES`.
 *
 * @param upgrades - Embedded Ship Upgrade view items.
 * @returns Ordered `ShipUpgradeGroup` array (including empty buckets or filtered cleanly by UI).
 */
export function groupShipUpgradesByType<T extends { readonly upgradeType: string }>(
  upgrades: ReadonlyArray<T>,
): Array<ShipUpgradeGroup<T>> {
  const buckets = new Map<ShipUpgradeType, T[]>(
    SHIP_UPGRADE_TYPES.map((typeKey) => [typeKey, []]),
  );
  for (const upgrade of upgrades) {
    const key: ShipUpgradeType = (SHIP_UPGRADE_TYPES as readonly string[]).includes(
      upgrade.upgradeType,
    )
      ? (upgrade.upgradeType as ShipUpgradeType)
      : "upgrade";
    buckets.get(key)?.push(upgrade);
  }
  return SHIP_UPGRADE_TYPES.map((key) => ({
    key,
    label: SHIP_UPGRADE_TYPE_LABELS[key],
    items: buckets.get(key) ?? [],
  }));
}

/**
 * Partition Zone Upgrades into unlocked (`filledBoxes >= boxes`) and locked buckets.
 *
 * @param upgrades - Embedded Zone Upgrade view items.
 * @returns `{ unlocked, locked }` partition preserving item order.
 */
export function partitionZoneUpgrades<T extends { readonly unlocked: boolean }>(
  upgrades: ReadonlyArray<T>,
): { readonly unlocked: T[]; readonly locked: T[] } {
  const unlocked: T[] = [];
  const locked: T[] = [];
  for (const upgrade of upgrades) {
    if (upgrade.unlocked) unlocked.push(upgrade);
    else locked.push(upgrade);
  }
  return { unlocked, locked };
}
