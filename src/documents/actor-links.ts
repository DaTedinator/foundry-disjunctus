import { SYSTEM_ID } from "../data/constants.js";
import { mergeContactLinks, shouldEnforceActorLink } from "../logic/actor-links.js";

/**
 * Foundry V14 `CONFIG.queries` key used by non-GM players when linking a Contact
 * NPC so the active GM can ensure default Observer (`2`) ownership on the NPC.
 */
export const GRANT_CONTACT_OBSERVER_QUERY = `${SYSTEM_ID}.grantContactObserver` as const;

/**
 * Determine whether the current client is the active GM (falling back to
 * `isGM === true` when running under unit test mocks where `isActiveGM` is omitted).
 */
function isActiveGm(): boolean {
  if (!game.user) return false;
  if (typeof game.user.isActiveGM === "boolean") return game.user.isActiveGM;
  return game.user.isGM === true;
}

/**
 * Ensure all `character`, `npc`, and `clock` world Actors have
 * `prototypeToken.actorLink = true` and migrate any existing unlinked canvas tokens
 * back to their canonical world Actors (preserving unlinked PC contact links first).
 *
 * Runs as a single-client GM migration (on world `ready` or manually via
 * `game.disjunctus.syncLinkedTokens()`).
 *
 * @returns Number of unlinked scene tokens switched to `actorLink: true`.
 */
export async function ensureLinkedActorTokens(): Promise<number> {
  if (!isActiveGm()) return 0;

  for (const actor of game.actors.contents) {
    if (!shouldEnforceActorLink(actor.type)) continue;
    if (actor.prototypeToken?.actorLink !== true) {
      await actor.update({ "prototypeToken.actorLink": true });
    }
  }

  let linkedTokenCount = 0;
  for (const scene of game.scenes?.contents ?? []) {
    for (const token of scene.tokens.contents) {
      if (token.actorLink === true) continue;
      const baseActor = token.actorId ? game.actors.get(token.actorId) : undefined;
      if (!baseActor || !shouldEnforceActorLink(baseActor.type)) continue;

      // Preserve contacts/standings written onto an unlinked PC token delta before relinking.
      if (baseActor.type === "character" && token.actor) {
        const { merged, changed } = mergeContactLinks(
          baseActor.system.contacts,
          token.actor.system.contacts,
        );
        if (changed) {
          await baseActor.update({ "system.contacts": merged });
        }
      }

      await token.update({ actorLink: true });
      linkedTokenCount += 1;
    }
  }

  if (linkedTokenCount > 0) {
    const noun = linkedTokenCount === 1 ? "token" : "tokens";
    ui.notifications.info(
      `Disjunctus: Linked ${linkedTokenCount} unlinked scene ${noun} back to canonical world Actors.`,
    );
  }

  return linkedTokenCount;
}

/**
 * GM query handler (`CONFIG.queries[GRANT_CONTACT_OBSERVER_QUERY]`) invoked by
 * non-GM players when linking a Contact NPC whose default ownership is below Observer (`2`).
 *
 * @param payload - Query payload expected to contain `{ uuid: string }`.
 * @returns `true` if handled as active GM for a valid `npc` Actor; `false` otherwise.
 */
export async function handleGrantContactObserverQuery(payload: unknown): Promise<boolean> {
  if (game.user?.isActiveGM !== true) return false;
  if (typeof payload !== "object" || payload === null) return false;

  const rawUuid = (payload as { uuid?: unknown }).uuid;
  if (typeof rawUuid !== "string" || !rawUuid.trim()) return false;

  const npcDoc = await fromUuid(rawUuid.trim());
  if (!npcDoc || !("items" in npcDoc) || npcDoc.type !== "npc") return false;

  const currentDefault = npcDoc.ownership?.default ?? 0;
  if (currentDefault < 2) {
    await npcDoc.update({ "ownership.default": 2 });
  }
  return true;
}
