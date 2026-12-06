import { SYSTEM_ID } from "../data/constants.js";
import { shouldEnforceActorLink } from "../logic/actor-links.js";
import {
  TOKEN_DISPLAY_NAME_ALWAYS,
  TOKEN_DISPLAY_NAME_NONE,
  TOKEN_DISPLAY_NAME_OWNER_HOVER,
  TOKEN_DISPOSITION_FRIENDLY,
  computeActorTokenDisposition,
  computeClockTokenDimensions,
  getDefaultCardMode,
  getNextClockDisplayMode,
  getNextTokenCardMode,
  getStatusCardDimensions,
  getTokenCardMode,
  getTokenClockDisplayMode,
  isTokenStatusCard,
  supportsStatusCard,
  type ClockDisplayMode,
  type TokenCardMode,
  type TokenDisposition,
  type TokenDispositionActorSnapshot,
  type TokenDispositionWorldSnapshot,
} from "../logic/tokens.js";
import {
  getCharacterSystem,
  getClockSystem,
  getCrewSystem,
  getFactionSystem,
  getNpcSystem,
} from "../types/system.js";

function isActiveGm(): boolean {
  if (!game.user) return false;
  if (typeof game.user.isActiveGM === "boolean") return game.user.isActiveGM;
  return game.user.isGM === true;
}

function toDispositionSnapshot(actor: Actor): TokenDispositionActorSnapshot {
  if (actor.type === "character") {
    const sys = getCharacterSystem(actor);
    return { id: actor.id, uuid: actor.uuid, type: actor.type, contacts: sys.contacts };
  }
  if (actor.type === "clock") {
    const sys = getClockSystem(actor);
    return { id: actor.id, uuid: actor.uuid, type: actor.type, clockCategory: sys.category };
  }
  if (actor.type === "crew") {
    const sys = getCrewSystem(actor);
    return { id: actor.id, uuid: actor.uuid, type: actor.type, relations: sys.relations };
  }
  if (actor.type === "faction") {
    const sys = getFactionSystem(actor);
    return {
      id: actor.id,
      uuid: actor.uuid,
      type: actor.type,
      relations: sys.relations,
    };
  }
  if (actor.type === "npc") {
    const sys = getNpcSystem(actor);
    return { id: actor.id, uuid: actor.uuid, type: actor.type, factionUuid: sys.factionUuid };
  }
  return { id: actor.id, uuid: actor.uuid, type: actor.type };
}

/**
 * Snapshot all world Characters, Crews, and Factions for token disposition calculation.
 *
 * @returns Immutable world snapshot.
 */
export function buildWorldDispositionSnapshot(): TokenDispositionWorldSnapshot {
  const characters: TokenDispositionActorSnapshot[] = [];
  const crews: TokenDispositionActorSnapshot[] = [];
  const factions: TokenDispositionActorSnapshot[] = [];

  for (const actor of game.actors.contents) {
    if (actor.type === "character") characters.push(toDispositionSnapshot(actor));
    else if (actor.type === "crew") crews.push(toDispositionSnapshot(actor));
    else if (actor.type === "faction") factions.push(toDispositionSnapshot(actor));
  }

  return { characters, crews, factions };
}

export interface DesiredTokenMetadata {
  readonly name?: string;
  readonly actorLink?: boolean;
  readonly displayName?: number;
  readonly width?: number;
  readonly height?: number;
  readonly disposition: TokenDisposition;
}

/**
 * Compute desired prototype/canvas token fields for `actor` (`actorLink`, synced `name` on linked
 * tokens, Clock size & mode-dependent nameplate display, and relation/category-derived `disposition`).
 *
 * @param actor - Target Actor document.
 * @param world - Optional prebuilt `TokenDispositionWorldSnapshot`.
 * @param tokenDoc - Optional placed TokenDocument to inspect `clockDisplayMode`.
 * @returns Canonical token metadata patch object.
 */
export function getDesiredTokenPatchForActor(
  actor: Actor,
  world?: TokenDispositionWorldSnapshot,
  tokenDoc?: { readonly flags?: Record<string, unknown> } | null,
): DesiredTokenMetadata {
  const effectiveWorld = world ?? buildWorldDispositionSnapshot();
  const disposition = computeActorTokenDisposition(toDispositionSnapshot(actor), effectiveWorld);
  const trimmedName = (actor.name ?? "").trim();

  if (actor.type === "clock") {
    const sys = getClockSystem(actor);
    const { width, height } = computeClockTokenDimensions(sys.type, sys.count);
    const clockMode = tokenDoc ? getTokenClockDisplayMode(tokenDoc) : "under";
    return {
      ...(trimmedName ? { name: trimmedName } : {}),
      actorLink: true,
      displayName: clockMode === "native" ? TOKEN_DISPLAY_NAME_ALWAYS : TOKEN_DISPLAY_NAME_NONE,
      width,
      height,
      disposition,
    };
  }

  if (shouldEnforceActorLink(actor.type)) {
    return {
      ...(trimmedName ? { name: trimmedName } : {}),
      actorLink: true,
      disposition,
    };
  }

  return { disposition };
}

function buildDiffUpdate(
  current: {
    readonly name?: unknown;
    readonly actorLink?: unknown;
    readonly displayName?: unknown;
    readonly width?: unknown;
    readonly height?: unknown;
    readonly disposition?: unknown;
  },
  desired: DesiredTokenMetadata,
  prefix = "",
  syncName = true,
): Record<string, unknown> {
  const diff: Record<string, unknown> = {};
  if (syncName && desired.name !== undefined && current.name !== desired.name) {
    diff[`${prefix}name`] = desired.name;
  }
  if (desired.actorLink !== undefined && current.actorLink !== desired.actorLink) {
    diff[`${prefix}actorLink`] = desired.actorLink;
  }
  if (desired.displayName !== undefined && current.displayName !== desired.displayName) {
    diff[`${prefix}displayName`] = desired.displayName;
  }
  if (desired.width !== undefined && current.width !== desired.width) {
    diff[`${prefix}width`] = desired.width;
  }
  if (desired.height !== undefined && current.height !== desired.height) {
    diff[`${prefix}height`] = desired.height;
  }
  if (current.disposition !== desired.disposition) {
    diff[`${prefix}disposition`] = desired.disposition;
  }
  return diff;
}

/**
 * Synchronize `actor.prototypeToken` and every placed scene `TokenDocument` linked to
 * `actor` with its canonical link, name (for linked tokens), size, nameplate, and disposition.
 * Runs only as the active GM; skips writes when all values already match.
 *
 * @param actor - World Actor to sync.
 * @param world - Optional shared `TokenDispositionWorldSnapshot`.
 * @returns Count of updated documents (`prototypeToken` + scene tokens).
 */
export async function syncActorTokenMetadata(
  actor: Actor,
  world?: TokenDispositionWorldSnapshot,
): Promise<number> {
  if (!isActiveGm()) return 0;

  const effectiveWorld = world ?? buildWorldDispositionSnapshot();
  const protoDesired = getDesiredTokenPatchForActor(actor, effectiveWorld, actor.prototypeToken);
  let updatedCount = 0;

  const protoDiff = buildDiffUpdate(actor.prototypeToken ?? {}, protoDesired, "prototypeToken.", true);
  if (Object.keys(protoDiff).length > 0) {
    await actor.update(protoDiff);
    updatedCount += 1;
  }

  for (const scene of game.scenes?.contents ?? []) {
    for (const token of scene.tokens.contents) {
      if (token.actorId !== actor.id) continue;
      const tokenDesired = getDesiredTokenPatchForActor(actor, effectiveWorld, token);
      const shouldSyncName = token.actorLink === true || tokenDesired.actorLink === true;
      const tokenDiff = buildDiffUpdate(token, tokenDesired, "", shouldSyncName);
      if (Object.keys(tokenDiff).length > 0) {
        await token.update(tokenDiff);
        updatedCount += 1;
      }
    }
  }

  return updatedCount;
}

/**
 * Active-GM synchronization across every world Actor's prototype token and all placed
 * scene tokens (Clock size/nameplate/disposition + Actor dispositions).
 *
 * @returns Total number of `Actor` and `TokenDocument` updates applied.
 */
export async function syncAllActorTokens(): Promise<number> {
  if (!isActiveGm()) return 0;

  const world = buildWorldDispositionSnapshot();
  let total = 0;
  for (const actor of game.actors.contents) {
    total += await syncActorTokenMetadata(actor, world);
  }
  return total;
}

/**
 * Cycle the Tabletop display mode for a single placed `TokenDocument`:
 * - `character`: `full (6×2) → compact (4×1) → downtime (4×2) → normal (1×1) → full`
 * - `faction` (with `parentUuid`): `default (4×1) → subfaction (4×1) → normal (1×1) → default`
 * - `npc` / `zone` (`5×1`), `crew` / root `faction` (`4×1`): `default → normal → default`
 * - `clock`: `under → overlay → native → under`
 *
 * @param tokenDoc - Placed scene `TokenDocument`.
 * @returns Resulting mode descriptor, or `null` if the Actor type does not support mode cycling.
 */
export async function cycleTokenDisplayMode(
  tokenDoc: TokenDocument,
): Promise<{ readonly kind: "card"; readonly mode: TokenCardMode } | { readonly kind: "clock"; readonly mode: ClockDisplayMode } | null> {
  const tokenActor =
    tokenDoc.actor ?? (tokenDoc.actorId ? game.actors.get(tokenDoc.actorId) : undefined);
  if (!tokenActor) return null;

  if (tokenActor.type === "clock") {
    const current = getTokenClockDisplayMode(tokenDoc);
    const next = getNextClockDisplayMode(current);
    await tokenDoc.update({
      [`flags.${SYSTEM_ID}.clockDisplayMode`]: next,
      displayName: next === "native" ? TOKEN_DISPLAY_NAME_ALWAYS : TOKEN_DISPLAY_NAME_NONE,
    });
    return { kind: "clock", mode: next };
  }

  if (!supportsStatusCard(tokenActor.type)) return null;

  const hasParent =
    tokenActor.type === "faction" && getFactionSystem(tokenActor).parentUuid.trim().length > 0;
  const current = getTokenCardMode(tokenDoc, tokenActor.type, hasParent);
  const next = getNextTokenCardMode(tokenActor.type, current, hasParent);
  const dims = getStatusCardDimensions(tokenActor.type, next);

  if (next === "normal") {
    await tokenDoc.update({
      [`flags.${SYSTEM_ID}.cardMode`]: "normal",
      [`flags.${SYSTEM_ID}.statusCard`]: false,
      width: 1,
      height: 1,
      displayName: TOKEN_DISPLAY_NAME_OWNER_HOVER,
    });
  } else {
    const desiredDisposition = getDesiredTokenPatchForActor(tokenActor).disposition;
    await tokenDoc.update({
      [`flags.${SYSTEM_ID}.cardMode`]: next,
      [`flags.${SYSTEM_ID}.statusCard`]: true,
      width: dims.width,
      height: dims.height,
      displayName: TOKEN_DISPLAY_NAME_NONE,
      actorLink: true,
      disposition: desiredDisposition,
    });
  }

  return { kind: "card", mode: next };
}

/**
 * Toggle Tabletop Status Card mode on a single `TokenDocument` between its default card
 * mode (`full` for `character`, `default` for others) and standard `1×1` (`"normal"`).
 *
 * @param tokenDoc - Placed scene `TokenDocument` linked to a status-card Actor.
 * @returns New `statusCard` boolean state.
 */
export async function toggleTokenStatusCard(tokenDoc: TokenDocument): Promise<boolean> {
  const nextEnabled = !isTokenStatusCard(tokenDoc);
  const tokenActor =
    tokenDoc.actor ?? (tokenDoc.actorId ? game.actors.get(tokenDoc.actorId) : undefined);

  if (nextEnabled) {
    const actorType = tokenActor?.type ?? "character";
    const defaultMode = getDefaultCardMode(actorType);
    const dims = getStatusCardDimensions(actorType, defaultMode);
    const desiredDisposition = tokenActor
      ? getDesiredTokenPatchForActor(tokenActor).disposition
      : TOKEN_DISPOSITION_FRIENDLY;
    await tokenDoc.update({
      [`flags.${SYSTEM_ID}.statusCard`]: true,
      [`flags.${SYSTEM_ID}.cardMode`]: defaultMode,
      width: dims.width,
      height: dims.height,
      displayName: TOKEN_DISPLAY_NAME_NONE,
      actorLink: true,
      disposition: desiredDisposition,
    });
  } else {
    await tokenDoc.update({
      [`flags.${SYSTEM_ID}.statusCard`]: false,
      [`flags.${SYSTEM_ID}.cardMode`]: "normal",
      width: 1,
      height: 1,
      displayName: TOKEN_DISPLAY_NAME_OWNER_HOVER,
    });
  }
  return nextEnabled;
}

/**
 * Toggle Tabletop Status Card mode across every currently selected supported Actor token
 * on the active Foundry canvas (exposed via `game.disjunctus.toggleStatusCardTokens()`).
 *
 * @returns Number of status-card-compatible tokens toggled.
 */
export async function toggleStatusCardTokens(): Promise<number> {
  const controlled = typeof canvas !== "undefined" ? canvas?.tokens?.controlled ?? [] : [];
  let toggled = 0;
  for (const token of controlled) {
    const tokenDoc = token.document;
    const tokenActor =
      token.actor ?? (tokenDoc?.actorId ? game.actors.get(tokenDoc.actorId) : undefined);
    if (!tokenDoc || !tokenActor || !supportsStatusCard(tokenActor.type)) continue;
    await toggleTokenStatusCard(tokenDoc);
    toggled += 1;
  }

  if (toggled === 0) {
    ui.notifications.warn("Select one or more Character, NPC, Crew, Faction, or Zone tokens first.");
  }
  return toggled;
}
