import { matchesActorRef, type Standing } from "../data/constants.js";

/**
 * Actor types whose canvas tokens should always link back to their canonical world Actor
 * (`prototypeToken.actorLink = true` / `TokenDocument.actorLink = true`).
 */
export const LINKED_ACTOR_TYPES = ["character", "npc", "clock", "faction", "crew", "zone"] as const;

/**
 * Normalized contact reference stored on a Character Actor's `system.contacts` array.
 */
export interface ContactLinkEntry {
  readonly actorUuid: string;
  readonly standing: Standing;
}

/**
 * Determine whether canvas tokens for an Actor of `actorType` must always link
 * to the canonical world Actor rather than spawning unlinked synthetic deltas.
 *
 * @param actorType - Actor document `type` string.
 * @returns `true` if `actorType` is one of `LINKED_ACTOR_TYPES`.
 */
export function shouldEnforceActorLink(actorType: string): boolean {
  return (LINKED_ACTOR_TYPES as readonly string[]).includes(actorType);
}

function normalizeStanding(raw: unknown): Standing {
  const num = Number(raw);
  if (num === 1) return 1;
  if (num === -1) return -1;
  return 0;
}

function normalizeContactList(rawList: unknown): ContactLinkEntry[] {
  if (!Array.isArray(rawList)) return [];
  const entries: ContactLinkEntry[] = [];
  for (const item of rawList) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as { actorUuid?: unknown; standing?: unknown };
    if (typeof rec.actorUuid !== "string") continue;
    const actorUuid = rec.actorUuid.trim();
    if (!actorUuid) continue;
    entries.push({
      actorUuid,
      standing: normalizeStanding(rec.standing),
    });
  }
  return entries;
}

function toActorRef(uuid: string): { readonly uuid: string; readonly id: string } {
  const id = uuid.split(".").pop() ?? uuid;
  return { uuid, id };
}

/**
 * Merge contact links accumulated on an unlinked synthetic Token Actor back into
 * the canonical base world Character Actor's `system.contacts` list before
 * switching `actorLink` to `true`.
 *
 * - Preserves base contact ordering and existing non-neutral standings.
 * - Appends contacts present only on the synthetic token.
 * - Upgrades a base contact's neutral (`0`) standing when the token holds `-1` or `1`.
 *
 * @param baseContacts - `system.contacts` from the base world `character` Actor.
 * @param tokenContacts - `system.contacts` from the unlinked synthetic Token Actor.
 * @returns Merged immutable contact array plus `changed` flag indicating whether base needs an update.
 */
export function mergeContactLinks(
  baseContacts: unknown,
  tokenContacts: unknown,
): { readonly merged: ContactLinkEntry[]; readonly changed: boolean } {
  const merged = normalizeContactList(baseContacts).map((entry) => ({ ...entry }));
  const incoming = normalizeContactList(tokenContacts);
  let changed = false;

  for (const tokEntry of incoming) {
    const ref = toActorRef(tokEntry.actorUuid);
    const existingIdx = merged.findIndex((b) => matchesActorRef(b.actorUuid, ref));
    if (existingIdx === -1) {
      merged.push({ ...tokEntry });
      changed = true;
      continue;
    }

    const existing = merged[existingIdx];
    if (existing && existing.standing === 0 && tokEntry.standing !== 0) {
      merged[existingIdx] = { actorUuid: existing.actorUuid, standing: tokEntry.standing };
      changed = true;
    }
  }

  return {
    merged,
    changed,
  };
}

/**
 * Resolution mode for a cross-Actor control rendered on a sheet.
 * - `"direct"`: Current user owns the target Actor and can update it directly.
 * - `"gm-query"`: Current user lacks ownership, but an active GM is online for `CONFIG.queries`.
 * - `"gm-offline"`: Current user lacks ownership and no active GM (or query permission) is available.
 */
export type CrossActorEditState = "direct" | "gm-query" | "gm-offline";

export const GM_REQUIRED_MESSAGE = "An active GM must be logged in to edit this.";
export const GM_OFFLINE_TITLE = "Requires an active GM online";

/**
 * Determine whether a control mutating `targetActor` should execute directly,
 * delegate to the active GM via `CONFIG.queries`, or present as GM-offline.
 *
 * @param isTargetOwner - Whether the current user has Owner permission on the target Actor.
 * @param hasActiveGm - Whether `game.users?.activeGM` is currently connected.
 * @param canQueryUsers - Whether the current user holds Foundry's `QUERY_USER` permission.
 * @returns Edit mode (`"direct" | "gm-query" | "gm-offline"`).
 */
export function getCrossActorEditState(
  isTargetOwner: boolean,
  hasActiveGm: boolean,
  canQueryUsers = true,
): CrossActorEditState {
  if (isTargetOwner) return "direct";
  return hasActiveGm && canQueryUsers ? "gm-query" : "gm-offline";
}
