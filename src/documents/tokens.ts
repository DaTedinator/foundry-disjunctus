import { SYSTEM_ID } from "../data/constants.js";
import { shouldEnforceActorLink } from "../logic/actor-links.js";
import {
  STATUS_CARD_HEIGHT,
  STATUS_CARD_WIDTH,
  TOKEN_DISPLAY_NAME_ALWAYS,
  TOKEN_DISPLAY_NAME_NONE,
  TOKEN_DISPLAY_NAME_OWNER_HOVER,
  TOKEN_DISPOSITION_FRIENDLY,
  computeActorTokenDisposition,
  computeClockTokenDimensions,
  isTokenStatusCard,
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
  readonly actorLink?: boolean;
  readonly displayName?: number;
  readonly width?: number;
  readonly height?: number;
  readonly disposition: TokenDisposition;
}

/**
 * Compute desired prototype/canvas token fields for `actor` (`actorLink`, Clock size &
 * permanent nameplate display, and relation/category-derived `disposition`).
 *
 * @param actor - Target Actor document.
 * @param world - Optional prebuilt `TokenDispositionWorldSnapshot`.
 * @returns Canonical token metadata patch object.
 */
export function getDesiredTokenPatchForActor(
  actor: Actor,
  world?: TokenDispositionWorldSnapshot,
): DesiredTokenMetadata {
  const effectiveWorld = world ?? buildWorldDispositionSnapshot();
  const disposition = computeActorTokenDisposition(toDispositionSnapshot(actor), effectiveWorld);

  if (actor.type === "clock") {
    const sys = getClockSystem(actor);
    const { width, height } = computeClockTokenDimensions(sys.type, sys.count);
    return {
      actorLink: true,
      displayName: TOKEN_DISPLAY_NAME_ALWAYS,
      width,
      height,
      disposition,
    };
  }

  if (shouldEnforceActorLink(actor.type)) {
    return {
      actorLink: true,
      disposition,
    };
  }

  return { disposition };
}

function buildDiffUpdate(
  current: {
    readonly actorLink?: unknown;
    readonly displayName?: unknown;
    readonly width?: unknown;
    readonly height?: unknown;
    readonly disposition?: unknown;
  },
  desired: DesiredTokenMetadata,
  prefix = "",
): Record<string, unknown> {
  const diff: Record<string, unknown> = {};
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
 * `actor` with its canonical link, size, nameplate, and disposition settings.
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

  const desired = getDesiredTokenPatchForActor(actor, world);
  let updatedCount = 0;

  const protoDiff = buildDiffUpdate(actor.prototypeToken ?? {}, desired, "prototypeToken.");
  if (Object.keys(protoDiff).length > 0) {
    await actor.update(protoDiff);
    updatedCount += 1;
  }

  for (const scene of game.scenes?.contents ?? []) {
    for (const token of scene.tokens.contents) {
      if (token.actorId !== actor.id) continue;
      const tokenDiff = buildDiffUpdate(token, desired);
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
 * scene tokens (Clock size/nameplate/disposition + PC/NPC/Faction dispositions).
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
 * Toggle Tabletop PC Status Card mode on a single `TokenDocument`.
 *
 * Turning ON sets `flags.disjunctus.statusCard = true`, resizes the token to `3×1`,
 * hides Foundry's external nameplate (`displayName = 0`), and enforces `actorLink: true`
 * + Friendly disposition. Turning OFF restores a standard `1×1` token with `OWNER_HOVER` (`20`) nameplate.
 *
 * @param tokenDoc - Placed scene `TokenDocument` linked to a `character` Actor.
 * @returns New `statusCard` boolean state.
 */
export async function toggleTokenStatusCard(tokenDoc: TokenDocument): Promise<boolean> {
  const nextEnabled = !isTokenStatusCard(tokenDoc);
  if (nextEnabled) {
    await tokenDoc.update({
      [`flags.${SYSTEM_ID}.statusCard`]: true,
      width: STATUS_CARD_WIDTH,
      height: STATUS_CARD_HEIGHT,
      displayName: TOKEN_DISPLAY_NAME_NONE,
      actorLink: true,
      disposition: TOKEN_DISPOSITION_FRIENDLY,
    });
  } else {
    await tokenDoc.update({
      [`flags.${SYSTEM_ID}.statusCard`]: false,
      width: 1,
      height: 1,
      displayName: TOKEN_DISPLAY_NAME_OWNER_HOVER,
    });
  }
  return nextEnabled;
}

/**
 * Toggle Tabletop PC Status Card mode across every currently selected `character` token
 * on the active Foundry canvas (exposed via `game.disjunctus.toggleStatusCardTokens()`).
 *
 * @returns Number of character tokens toggled.
 */
export async function toggleStatusCardTokens(): Promise<number> {
  const controlled = typeof canvas !== "undefined" ? canvas?.tokens?.controlled ?? [] : [];
  let toggled = 0;
  for (const token of controlled) {
    const tokenDoc = token.document;
    const tokenActor =
      token.actor ?? (tokenDoc?.actorId ? game.actors.get(tokenDoc.actorId) : undefined);
    if (!tokenDoc || !tokenActor || tokenActor.type !== "character") continue;
    await toggleTokenStatusCard(tokenDoc);
    toggled += 1;
  }

  if (toggled === 0) {
    ui.notifications.warn("Select one or more Character tokens first.");
  }
  return toggled;
}
