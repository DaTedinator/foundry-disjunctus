import { SYSTEM_ID, matchesActorRef } from "../data/constants.js";
import type { ZoneNpcEntry, ZoneUnlockableNpcEntry } from "./relations.js";
import { escapeHtml } from "./text.js";

/**
 * Minimal Zone metadata snapshot required for Supply NPC Zone-restriction checks.
 */
export interface SupplyZoneSnapshot {
  readonly uuid: string;
  readonly id: string;
  readonly name: string;
  readonly pointOfContactUuid: string;
  readonly npcs: readonly ZoneNpcEntry[];
  readonly tutors: readonly ZoneUnlockableNpcEntry[];
  readonly merchants: readonly ZoneUnlockableNpcEntry[];
  readonly medics: readonly ZoneUnlockableNpcEntry[];
}

/**
 * Find every world Zone whose Point of Contact, NPCs, Tutors, Merchants, or Medics
 * references `npcRef`.
 *
 * @param npcRef - Target NPC Actor `uuid` and `id`.
 * @param allZones - All Zone snapshots in the world.
 * @returns Matching `SupplyZoneSnapshot` entries.
 */
export function findNpcAssociatedZones(
  npcRef: { readonly uuid: string; readonly id: string },
  allZones: readonly SupplyZoneSnapshot[],
): SupplyZoneSnapshot[] {
  return allZones.filter(
    (z) =>
      matchesActorRef(z.pointOfContactUuid, npcRef) ||
      z.npcs.some((n) => matchesActorRef(n.actorUuid, npcRef)) ||
      z.tutors.some((t) => matchesActorRef(t.actorUuid, npcRef)) ||
      z.merchants.some((m) => matchesActorRef(m.actorUuid, npcRef)) ||
      z.medics.some((m) => matchesActorRef(m.actorUuid, npcRef)),
  );
}

/**
 * Determine whether an NPC attached to a Supply Clock is currently usable.
 *
 * - Unaffiliated NPCs (`associatedZones.length === 0`) are always usable.
 * - Zone-associated NPCs are usable only when `activeZoneUuid` matches one of their
 *   associated Zones (or when no `activeZoneUuid` is currently selected).
 *
 * @param npcRef - Target NPC `uuid` and `id`.
 * @param activeZoneUuid - Linked Crew's `system.activeZoneUuid` (may be empty).
 * @param allZones - All Zone snapshots in the world.
 * @returns Usability boolean plus names of any restricting Zones.
 */
export function isSupplyNpcUsableInActiveZone(
  npcRef: { readonly uuid: string; readonly id: string },
  activeZoneUuid: string,
  allZones: readonly SupplyZoneSnapshot[],
): { readonly usable: boolean; readonly restrictedZoneNames: readonly string[] } {
  const associated = findNpcAssociatedZones(npcRef, allZones);
  const restrictedZoneNames = associated.map((z) => z.name);
  if (associated.length === 0) {
    return { usable: true, restrictedZoneNames };
  }
  const trimmedActive = activeZoneUuid.trim();
  if (!trimmedActive) {
    return { usable: true, restrictedZoneNames };
  }
  return {
    usable: associated.some((z) => matchesActorRef(trimmedActive, z)),
    restrictedZoneNames,
  };
}

/**
 * Build the canonical carry key stored in `CharacterData.load.carriedSupplyKeys`.
 *
 * @param clockUuid - Supply Clock Actor UUID.
 * @param itemId - Embedded Gear Item ID inside the Supply Clock.
 * @returns Canonical `${clockUuid}::${itemId}` key.
 */
export function makeSupplyCarryKey(clockUuid: string, itemId: string): string {
  return `${clockUuid.trim()}::${itemId.trim()}`;
}

/**
 * Build HTML content for the private ChatMessage prompting to tick a Supply Clock.
 *
 * @param options - Supply Clock metadata and usage reason.
 * @returns HTML string for `ChatMessage.create`.
 */
export function buildSupplyTickPromptHtml(options: {
  readonly clockUuid: string;
  readonly clockName: string;
  readonly clockValue: number;
  readonly clockMax: number;
  readonly reason: string;
}): string {
  return `
    <div class="disjunctus-chat-card" data-system-id="${SYSTEM_ID}">
      <h3>Supply Clock: ${escapeHtml(options.clockName)} (${options.clockValue}/${options.clockMax})</h3>
      <p>${escapeHtml(options.reason)}</p>
      <p class="muted">Tick this Supply clock if it was used up or expended:</p>
      <div class="disjunctus-chat-actions">
        <button
          type="button"
          class="disjunctus-chat-btn"
          data-action="tick-supply-clock"
          data-clock-uuid="${escapeHtml(options.clockUuid)}"
        >
          Tick &ldquo;${escapeHtml(options.clockName)}&rdquo; (+1)
        </button>
      </div>
    </div>
  `;
}
