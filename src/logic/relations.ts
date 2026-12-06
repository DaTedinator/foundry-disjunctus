import {
  CREW_MAX_INFAMY,
  CREW_MAX_INFAMY_MOD,
  CREW_MIN_INFAMY_MOD,
  SHIP_UPGRADE_TYPES,
  SHIP_UPGRADE_TYPE_LABELS,
  ZONE_MAX_HEAT,
  ZONE_UPGRADE_TYPES,
  ZONE_UPGRADE_TYPE_LABELS,
  matchesActorRef,
  type ShipUpgradeType,
  type ZoneUpgradeType,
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
 * Shared unlockable Zone NPC entry (`tutors` / `merchants`) stored on `ZoneData`.
 */
export interface ZoneUnlockableNpcEntry {
  readonly actorUuid: string;
  readonly unlocked: boolean;
}

/**
 * Zone Tutor association entry stored on `ZoneData.system.tutors`.
 */
export type ZoneTutorEntry = ZoneUnlockableNpcEntry;

/**
 * Zone Merchant association entry stored on `ZoneData.system.merchants`.
 */
export type ZoneMerchantEntry = ZoneUnlockableNpcEntry;

/**
 * Zone Medic association entry stored on `ZoneData.system.medics`.
 */
export type ZoneMedicEntry = ZoneUnlockableNpcEntry;

/**
 * Grouped Zone Upgrade display bucket keyed by `ZoneUpgradeType`.
 */
export interface ZoneUpgradeGroup<T> {
  readonly key: ZoneUpgradeType;
  readonly label: string;
  readonly items: T[];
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

const ORDERED_ZONE_UPGRADE_GROUPS: ReadonlyArray<{
  readonly key: ZoneUpgradeType;
  readonly label: string;
}> = [
  { key: "base", label: `${ZONE_UPGRADE_TYPE_LABELS.base}s` },
  { key: "general", label: "Upgrades" },
  { key: "vehicle", label: `${ZONE_UPGRADE_TYPE_LABELS.vehicle}s` },
] as const;

/**
 * Group Zone Upgrades into ordered buckets (`Bases`, `Upgrades`, `Vehicles`),
 * placing unlocked items before locked ones within each category.
 *
 * @param upgrades - Embedded Zone Upgrade view items.
 * @returns Ordered `ZoneUpgradeGroup` array.
 */
export function groupZoneUpgradesByType<
  T extends { readonly upgradeType: string; readonly unlocked: boolean },
>(upgrades: readonly T[]): Array<ZoneUpgradeGroup<T>> {
  const buckets = new Map<ZoneUpgradeType, T[]>(
    ZONE_UPGRADE_TYPES.map((typeKey) => [typeKey, []]),
  );
  for (const upgrade of upgrades) {
    const key: ZoneUpgradeType = (ZONE_UPGRADE_TYPES as readonly string[]).includes(
      upgrade.upgradeType,
    )
      ? (upgrade.upgradeType as ZoneUpgradeType)
      : "general";
    buckets.get(key)?.push(upgrade);
  }
  return ORDERED_ZONE_UPGRADE_GROUPS.map(({ key, label }) => {
    const items = buckets.get(key) ?? [];
    const sorted = [...items].sort((a, b) => Number(b.unlocked) - Number(a.unlocked));
    return { key, label, items: sorted };
  });
}

/**
 * Derive a Crew's Infamy (`0..4`) from the count of linked Zones marked `known`
 * plus the GM's `infamyModifier` (`-4..+4`), clamped to `0..4`.
 *
 * @param knownZoneCount - Number of linked Zones where `known === true`.
 * @param infamyModifier - Manual GM modifier (`-4..+4`).
 * @returns Derived Crew Infamy in `0..4`.
 */
export function computeCrewInfamy(knownZoneCount: number, infamyModifier: number): number {
  const count = Number.isFinite(knownZoneCount) ? Math.max(0, Math.trunc(knownZoneCount)) : 0;
  const rawMod = Number.isFinite(infamyModifier) ? Math.trunc(infamyModifier) : 0;
  const mod = Math.max(CREW_MIN_INFAMY_MOD, Math.min(CREW_MAX_INFAMY_MOD, rawMod));
  return Math.max(0, Math.min(CREW_MAX_INFAMY, count + mod));
}

/**
 * Compute the next Zone `heat` and `known` state when a Heat pip is clicked.
 * When Heat reaches `8` (`ZONE_MAX_HEAT`), `known` automatically flips to `true`
 * while keeping Heat at `8`. Manual `known` remains sticky when Heat decreases.
 *
 * @param currentHeat - Current Zone Heat (`0..8`).
 * @param clickedVal - Clicked Heat pip (`1..8`).
 * @param currentKnown - Current Zone `known` flag.
 * @returns Next `{ heat, known }` pair.
 */
export function computeZoneHeatUpdate(
  currentHeat: number,
  clickedVal: number,
  currentKnown: boolean,
): { readonly heat: number; readonly known: boolean } {
  const rawNext = clickedVal === currentHeat ? currentHeat - 1 : clickedVal;
  const heat = Number.isFinite(rawNext)
    ? Math.max(0, Math.min(ZONE_MAX_HEAT, Math.trunc(rawNext)))
    : 0;
  const known = heat >= ZONE_MAX_HEAT ? true : currentKnown;
  return { heat, known };
}

function normalizeZoneUnlockables(rawList: unknown): ZoneUnlockableNpcEntry[] {
  if (!Array.isArray(rawList)) return [];
  const entries: ZoneUnlockableNpcEntry[] = [];
  for (const entry of rawList) {
    if (typeof entry !== "object" || entry === null) continue;
    const rec = entry as { actorUuid?: unknown; unlocked?: unknown };
    if (typeof rec.actorUuid !== "string") continue;
    const actorUuid = rec.actorUuid.trim();
    if (!actorUuid) continue;
    entries.push({
      actorUuid,
      unlocked: rec.unlocked === true,
    });
  }
  return entries;
}

function upsertZoneUnlockable(
  list: unknown,
  targetRef: { readonly uuid: string; readonly id: string },
  unlocked = false,
): ZoneUnlockableNpcEntry[] {
  const normalized = normalizeZoneUnlockables(list);
  if (normalized.some((t) => matchesActorRef(t.actorUuid, targetRef))) {
    return normalized;
  }
  return [...normalized, { actorUuid: targetRef.uuid, unlocked }];
}

function removeZoneUnlockable(
  list: unknown,
  targetRef: { readonly uuid: string; readonly id: string },
): ZoneUnlockableNpcEntry[] {
  return normalizeZoneUnlockables(list).filter((t) => !matchesActorRef(t.actorUuid, targetRef));
}

function toggleZoneUnlockable(
  list: unknown,
  targetRef: { readonly uuid: string; readonly id: string },
): { readonly entries: ZoneUnlockableNpcEntry[]; readonly changed: boolean; readonly unlocked: boolean } {
  const normalized = normalizeZoneUnlockables(list);
  const idx = normalized.findIndex((t) => matchesActorRef(t.actorUuid, targetRef));
  if (idx === -1) {
    return { entries: normalized, changed: false, unlocked: false };
  }
  const current = normalized[idx];
  const nextUnlocked = !(current?.unlocked === true);
  return {
    entries: normalized.map((t, i) => (i === idx ? { ...t, unlocked: nextUnlocked } : t)),
    changed: true,
    unlocked: nextUnlocked,
  };
}

/**
 * Immutably add an NPC Tutor association to `ZoneData.tutors` (idempotent; preserves
 * existing `unlocked` state if already linked).
 *
 * @param tutors - Existing `system.tutors` array.
 * @param targetRef - Target Tutor NPC `uuid` and `id`.
 * @param unlocked - Initial unlocked state when inserting a new Tutor (default `false`).
 * @returns New `ZoneTutorEntry[]` array.
 */
export function upsertZoneTutor(
  tutors: unknown,
  targetRef: { readonly uuid: string; readonly id: string },
  unlocked = false,
): ZoneTutorEntry[] {
  return upsertZoneUnlockable(tutors, targetRef, unlocked);
}

/**
 * Immutably remove a Tutor entry matching `targetRef` from `ZoneData.tutors`.
 *
 * @param tutors - Existing `system.tutors` array.
 * @param targetRef - Target Tutor NPC `uuid` and `id`.
 * @returns Filtered `ZoneTutorEntry[]` array.
 */
export function removeZoneTutor(
  tutors: unknown,
  targetRef: { readonly uuid: string; readonly id: string },
): ZoneTutorEntry[] {
  return removeZoneUnlockable(tutors, targetRef);
}

/**
 * Immutably toggle a Tutor's `unlocked` state in `ZoneData.tutors`.
 *
 * @param tutors - Existing `system.tutors` array.
 * @param targetRef - Target Tutor NPC `uuid` and `id`.
 * @returns Updated `tutors` array, whether a match changed, and resulting `unlocked` value.
 */
export function toggleZoneTutorUnlocked(
  tutors: unknown,
  targetRef: { readonly uuid: string; readonly id: string },
): { readonly tutors: ZoneTutorEntry[]; readonly changed: boolean; readonly unlocked: boolean } {
  const res = toggleZoneUnlockable(tutors, targetRef);
  return { tutors: res.entries, changed: res.changed, unlocked: res.unlocked };
}

/**
 * Immutably add an NPC Merchant association to `ZoneData.merchants` (idempotent; preserves
 * existing `unlocked` state if already linked).
 *
 * @param merchants - Existing `system.merchants` array.
 * @param targetRef - Target Merchant NPC `uuid` and `id`.
 * @param unlocked - Initial unlocked state when inserting a new Merchant (default `false`).
 * @returns New `ZoneMerchantEntry[]` array.
 */
export function upsertZoneMerchant(
  merchants: unknown,
  targetRef: { readonly uuid: string; readonly id: string },
  unlocked = false,
): ZoneMerchantEntry[] {
  return upsertZoneUnlockable(merchants, targetRef, unlocked);
}

/**
 * Immutably remove a Merchant entry matching `targetRef` from `ZoneData.merchants`.
 *
 * @param merchants - Existing `system.merchants` array.
 * @param targetRef - Target Merchant NPC `uuid` and `id`.
 * @returns Filtered `ZoneMerchantEntry[]` array.
 */
export function removeZoneMerchant(
  merchants: unknown,
  targetRef: { readonly uuid: string; readonly id: string },
): ZoneMerchantEntry[] {
  return removeZoneUnlockable(merchants, targetRef);
}

/**
 * Immutably toggle a Merchant's `unlocked` state in `ZoneData.merchants`.
 *
 * @param merchants - Existing `system.merchants` array.
 * @param targetRef - Target Merchant NPC `uuid` and `id`.
 * @returns Updated `merchants` array, whether a match changed, and resulting `unlocked` value.
 */
export function toggleZoneMerchantUnlocked(
  merchants: unknown,
  targetRef: { readonly uuid: string; readonly id: string },
): { readonly merchants: ZoneMerchantEntry[]; readonly changed: boolean; readonly unlocked: boolean } {
  const res = toggleZoneUnlockable(merchants, targetRef);
  return { merchants: res.entries, changed: res.changed, unlocked: res.unlocked };
}

/**
 * Collect unlocked Tutor UUIDs available for PC training from the Crew's linked Zones.
 * When `activeZoneUuid` resolves to one of the linked Zones, filters strictly to unlocked
 * Tutors in that active Zone; otherwise falls back to all unlocked Tutors across all linked Zones.
 *
 * @param activeZoneUuid - Crew's `system.activeZoneUuid` (may be empty).
 * @param zones - Resolved Crew Zones with their Tutor lists.
 * @returns Deduplicated array of `{ tutorUuid, zoneName }`.
 */
export function collectAvailableTutorUuids(
  activeZoneUuid: string,
  zones: ReadonlyArray<{
    readonly uuid: string;
    readonly id: string;
    readonly name: string;
    readonly tutors: readonly ZoneTutorEntry[];
  }>,
): Array<{ readonly tutorUuid: string; readonly zoneName: string }> {
  const trimmedActive = activeZoneUuid.trim();
  const activeZone = trimmedActive
    ? zones.find((z) => matchesActorRef(trimmedActive, { uuid: z.uuid, id: z.id }))
    : undefined;
  const scopeZones = activeZone ? [activeZone] : zones;

  const seen = new Set<string>();
  const result: Array<{ readonly tutorUuid: string; readonly zoneName: string }> = [];
  for (const zone of scopeZones) {
    for (const tutor of zone.tutors) {
      if (!tutor.unlocked || !tutor.actorUuid.trim()) continue;
      if (seen.has(tutor.actorUuid)) continue;
      seen.add(tutor.actorUuid);
      result.push({ tutorUuid: tutor.actorUuid, zoneName: zone.name });
    }
  }
  return result;
}

/**
 * Immutably add an NPC Medic association to `ZoneData.medics` (idempotent; preserves
 * existing `unlocked` state if already linked).
 *
 * @param medics - Existing `system.medics` array.
 * @param targetRef - Target Medic NPC `uuid` and `id`.
 * @param unlocked - Initial unlocked state when inserting a new Medic (default `false`).
 * @returns New `ZoneMedicEntry[]` array.
 */
export function upsertZoneMedic(
  medics: unknown,
  targetRef: { readonly uuid: string; readonly id: string },
  unlocked = false,
): ZoneMedicEntry[] {
  return upsertZoneUnlockable(medics, targetRef, unlocked);
}

/**
 * Immutably remove a Medic entry matching `targetRef` from `ZoneData.medics`.
 *
 * @param medics - Existing `system.medics` array.
 * @param targetRef - Target Medic NPC `uuid` and `id`.
 * @returns Filtered `ZoneMedicEntry[]` array.
 */
export function removeZoneMedic(
  medics: unknown,
  targetRef: { readonly uuid: string; readonly id: string },
): ZoneMedicEntry[] {
  return removeZoneUnlockable(medics, targetRef);
}

/**
 * Immutably toggle a Medic's `unlocked` state in `ZoneData.medics`.
 *
 * @param medics - Existing `system.medics` array.
 * @param targetRef - Target Medic NPC `uuid` and `id`.
 * @returns Updated `medics` array, whether a match changed, and resulting `unlocked` value.
 */
export function toggleZoneMedicUnlocked(
  medics: unknown,
  targetRef: { readonly uuid: string; readonly id: string },
): { readonly medics: ZoneMedicEntry[]; readonly changed: boolean; readonly unlocked: boolean } {
  const res = toggleZoneUnlockable(medics, targetRef);
  return { medics: res.entries, changed: res.changed, unlocked: res.unlocked };
}

/**
 * Collect unlocked Medic UUIDs available for PC recovery from the Crew's linked Zones.
 * When `activeZoneUuid` resolves to one of the linked Zones, filters strictly to unlocked
 * Medics in that active Zone; otherwise falls back to all unlocked Medics across all linked Zones.
 *
 * @param activeZoneUuid - Crew's `system.activeZoneUuid` (may be empty).
 * @param zones - Resolved Crew Zones with their Medic lists.
 * @returns Deduplicated array of `{ medicUuid, zoneName }`.
 */
export function collectAvailableMedicUuids(
  activeZoneUuid: string,
  zones: ReadonlyArray<{
    readonly uuid: string;
    readonly id: string;
    readonly name: string;
    readonly medics: readonly ZoneMedicEntry[];
  }>,
): Array<{ readonly medicUuid: string; readonly zoneName: string }> {
  const trimmedActive = activeZoneUuid.trim();
  const activeZone = trimmedActive
    ? zones.find((z) => matchesActorRef(trimmedActive, { uuid: z.uuid, id: z.id }))
    : undefined;
  const scopeZones = activeZone ? [activeZone] : zones;

  const seen = new Set<string>();
  const result: Array<{ readonly medicUuid: string; readonly zoneName: string }> = [];
  for (const zone of scopeZones) {
    for (const medic of zone.medics) {
      if (!medic.unlocked || !medic.actorUuid.trim()) continue;
      if (seen.has(medic.actorUuid)) continue;
      seen.add(medic.actorUuid);
      result.push({ medicUuid: medic.actorUuid, zoneName: zone.name });
    }
  }
  return result;
}
