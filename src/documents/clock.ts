import {
  CLOCK_CATEGORY_META,
  SYSTEM_ID,
  type ClockCategory,
} from "../data/constants.js";
import { getWorldBooleanSetting, getWorldStringSetting } from "../logging/settings.js";
import { advanceClockValue, getTotalClockCapacity } from "../logic/clocks.js";
import type { EventBlueprint } from "../logic/events.js";
import { resolveFolderSegments } from "../logic/folders.js";
import { collectActorWhisperRecipients } from "../logic/rolls.js";
import { buildSupplyTickPromptHtml } from "../logic/supply.js";
import { getClockSystem } from "../types/system.js";
import type { DisjunctusActor } from "./actor.js";
import { cleanupTriggeringClock, handleClockCompleted } from "./events.js";
import { ensureAutoSortFolderForActor } from "./folders.js";
import { requestCreateClock, warnGmRequired } from "./gm-queries.js";

/**
 * Advance or rewind a world `clock` Actor by `delta` segments, firing any attached
 * `completionEvent` once when the clock transitions from incomplete to complete.
 *
 * @param clockActor - World Actor with `type === "clock"`.
 * @param delta - Segment delta (`+1`, `-1`, etc.).
 * @param triggeringUserId - Optional Foundry User ID that triggered the tick.
 */
export async function advanceWorldClock(
  clockActor: Actor,
  delta: number,
  triggeringUserId?: string,
): Promise<void> {
  if (clockActor.type !== "clock") return;

  const { value, max, count, completionEvent, completionTriggered, deleteOnComplete } = getClockSystem(clockActor);
  const totalMax = getTotalClockCapacity(max, count);
  const nextValue = advanceClockValue({ value, max, count }, delta);
  const updates: Record<string, unknown> = { "system.value": nextValue };

  const transitionedToFull = value < totalMax && nextValue >= totalMax;
  const shouldTrigger = transitionedToFull && !completionTriggered && completionEvent !== null;
  if (nextValue < totalMax && completionTriggered) {
    updates["system.completionTriggered"] = false;
  } else if (shouldTrigger) {
    updates["system.completionTriggered"] = true;
  }

  await clockActor.update(updates);

  if (shouldTrigger) {
    await handleClockCompleted(clockActor, triggeringUserId ?? game.user?.id);
  } else if (transitionedToFull && completionEvent === null && deleteOnComplete) {
    await cleanupTriggeringClock(clockActor.uuid, null);
  }
}

/**
 * Increment or decrement every `clock` Actor represented by currently controlled canvas
 * tokens (deduplicated per world Clock Actor if multiple tokens of the same Clock are selected).
 *
 * Designed for Foundry Script Macros (`game.disjunctus.adjustSelectedClocks(1)` / `(-1)`).
 *
 * @param delta - Segment delta (`+1`, `-1`, etc.).
 * @returns Number of unique Clock Actors updated.
 */
export async function adjustSelectedClocks(delta: number): Promise<number> {
  const controlled = typeof canvas !== "undefined" ? canvas?.tokens?.controlled ?? [] : [];
  const clocks = new Map<string, Actor>();

  for (const token of controlled) {
    const tokenActor =
      token.actor ?? (token.document?.actorId ? game.actors.get(token.document.actorId) : undefined);
    if (!tokenActor || tokenActor.type !== "clock") continue;
    if (!clocks.has(tokenActor.id)) {
      clocks.set(tokenActor.id, tokenActor);
    }
  }

  if (clocks.size === 0) {
    ui.notifications.warn("Select one or more Clock tokens first.");
    return 0;
  }

  let updated = 0;
  for (const clockActor of clocks.values()) {
    await advanceWorldClock(clockActor, delta);
    updated += 1;
  }
  return updated;
}

/**
 * Resolve and create the destination Folder ID for a Clock of `category` when
 * created directly from an owning Character/NPC sheet with `autoSortClocks` enabled.
 * Returns `null` for sidebar-created clocks or when auto-sorting is disabled.
 *
 * @param category - Clock category key.
 * @param ownerActor - Owning Actor (Character or NPC), or omitted for standalone sidebar clocks.
 * @returns Destination Folder ID, or `null` when unsorted/disabled.
 */
export async function resolveAutoClockFolder(
  category: ClockCategory,
  ownerActor?: Actor | null,
): Promise<string | null> {
  if (!ownerActor || ownerActor.system.autoSortClocks !== true) {
    return null;
  }

  const template = getWorldStringSetting("defaultClockFolder") || "@name/@clock.type";
  const meta = CLOCK_CATEGORY_META[category];
  const segments = resolveFolderSegments(template, {
    name: ownerActor.name ?? "",
    system: ownerActor.system ?? {},
    clock: { type: meta.folderType, subtype: meta.folderSubtype },
  });
  if (segments.length === 0) return null;

  return ensureAutoSortFolderForActor({
    ownerActor,
    segments,
    flags: { disjunctus: { tab: "clocks" } },
    kind: "clock",
    category,
  });
}

/**
 * Create a new `clock` Actor with a given `ClockCategory`, sorted into the
 * configured folder path when auto-sorting is enabled, and optionally link it
 * to `ownerActor` (Character or NPC).
 *
 * @param category - Clock type/category (`"supply"`, `"project"`, `"npc"`, etc.).
 * @param ownerActor - Optional owning Character or NPC Actor to link the clock onto.
 * @param name - Optional initial clock name (defaults cleanly by category).
 * @returns Created `clock` Actor, or `undefined` if restricted/cancelled.
 */
export async function createCategorizedClock(
  category: ClockCategory,
  ownerActor?: DisjunctusActor | null,
  name?: string,
  options?: {
    readonly max?: number;
    readonly description?: string;
    readonly completionEvent?: EventBlueprint | null;
    readonly deleteOnComplete?: boolean;
    readonly bypassPlayerRestriction?: boolean;
  },
): Promise<Actor | undefined> {
  if (
    !options?.bypassPlayerRestriction &&
    game.user?.isGM !== true &&
    getWorldBooleanSetting("restrictPlayerClocks")
  ) {
    ui.notifications.warn("Only the GM can create new Clocks.");
    return undefined;
  }

  const canCreateActor =
    game.user?.isGM === true ||
    (typeof game.user?.hasPermission === "function"
      ? game.user.hasPermission("ACTOR_CREATE")
      : true);

  if (!canCreateActor) {
    if (ownerActor && ownerActor.isOwner) {
      const createdUuid = await requestCreateClock(category, ownerActor, name, options);
      if (!createdUuid) return undefined;
      const resolved =
        game.actors.contents.find((a) => a.type === "clock" && a.uuid === createdUuid) ??
        (await fromUuid(createdUuid));
      return resolved && "items" in resolved && resolved.type === "clock" ? resolved : undefined;
    }
    warnGmRequired();
    return undefined;
  }

  const folderId = await resolveAutoClockFolder(category, ownerActor);
  const defaultName =
    name?.trim() ||
    (category === "project"
      ? "New Project"
      : category === "supply"
        ? "New Supply"
        : category === "npc"
          ? `${ownerActor?.name ?? "NPC"} Clock`
          : category === "faction"
            ? `${ownerActor?.name ?? "Faction"} Clock`
            : "New Clock");

  const defaultMax = options?.max ? Math.max(1, Math.min(12, Math.trunc(options.max))) : category === "project" ? 8 : 4;

  const inheritOwnership =
    (ownerActor?.type === "character" || ownerActor?.type === "crew") && ownerActor.ownership
      ? { ownership: { ...ownerActor.ownership } }
      : {};

  const created = await Actor.create({
    name: defaultName,
    type: "clock",
    ...(folderId ? { folder: folderId } : {}),
    ...inheritOwnership,
    system: {
      value: 0,
      max: defaultMax,
      count: 1,
      type: "clock",
      category,
      description: options?.description ?? "",
      completionEvent: options?.completionEvent ?? null,
      completionTriggered: false,
      deleteOnComplete: options?.deleteOnComplete ?? (category === "supply" || category === "project"),
    },
  });

  if (created && ownerActor) {
    await ownerActor.linkClock(created.uuid);
  }
  return created;
}

/**
 * Post a private (whispered to GM and owning player(s)) ChatMessage prompting whether
 * to tick `clockDoc` (`+1`) after using an attached Supply item or NPC.
 *
 * @param clockDoc - Supply `clock` Actor being used.
 * @param actor - Acting Character or Crew Actor.
 * @param reason - Short human-readable usage note shown in the prompt.
 */
export async function postSupplyClockTickPrompt(
  clockDoc: Actor,
  actor: Actor,
  reason: string,
): Promise<void> {
  if (clockDoc.type !== "clock") return;
  const clkSys = getClockSystem(clockDoc);
  const totalMax = getTotalClockCapacity(clkSys.max, clkSys.count);
  const users = game.users?.contents ?? [];
  const whisperIds = collectActorWhisperRecipients(actor, users, game.user?.id);

  await ChatMessage.create({
    whisper: whisperIds,
    speaker: ChatMessage.getSpeaker({ actor }),
    flags: {
      [SYSTEM_ID]: {
        supplyTickPrompt: {
          clockUuid: clockDoc.uuid,
          ticked: false,
        },
      },
    },
    content: buildSupplyTickPromptHtml({
      clockUuid: clockDoc.uuid,
      clockName: clockDoc.name,
      clockValue: clkSys.value,
      clockMax: totalMax,
      reason,
    }),
  });
}
