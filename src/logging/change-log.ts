import { SYSTEM_ID, matchesActorRef } from "../data/constants.js";
import {
  DELETE_PUBLIC_LOG_QUERY,
  DELETE_TRIGGERING_CLOCK_QUERY_NAME,
  coalescePatchOps,
  normalizeRecipientIds,
  sameRecipientSet,
  type ChangeLogPatchOp,
} from "../logic/change-log.js";
import { buildPublicLogHtml, type PublicLogPayload } from "../logic/public-logs.js";
import { collectActorWhisperRecipients } from "../logic/rolls.js";
import { escapeHtml } from "../logic/text.js";
import { getDisjunctusChatFlags, getHeritageSystem } from "../types/system.js";
import { isLogCategoryEnabled, type LogCategory } from "./settings.js";

/**
 * Snapshot of a created public display `ChatMessage` payload so Redo can re-post it.
 */
export interface PublicMessageCreateSnapshot {
  readonly content: string;
  readonly speaker?: Record<string, unknown>;
  readonly flags?: Record<string, unknown>;
}

/**
 * Single undoable/redoable edit entry stored inside a Change Log ChatMessage.
 */
export interface ChangeLogEntry {
  readonly id: string;
  readonly actorUuid: string;
  readonly actorName: string;
  readonly label: string;
  /**
   * Dot-path on the target Actor (or embedded Item via `itemId`) for single-field edits.
   */
  readonly path: string;
  readonly itemId?: string;
  readonly before: unknown;
  readonly after: unknown;
  readonly undone: boolean;
  readonly noteOnly?: boolean;
  /**
   * Optional ordered list of reversible patch operations for compound edits (e.g., Events).
   */
  readonly ops?: readonly ChangeLogPatchOp[];
  /**
   * ID of the linked public display `ChatMessage` in main chat, if one was posted.
   */
  readonly publicMessageId?: string;
  /**
   * Snapshot used to re-post the linked public display card if the entry is Redone.
   */
  readonly publicMessagePayload?: PublicMessageCreateSnapshot;
}

/**
 * Flag payload stored on `message.flags.disjunctus.changeLog`.
 */
export interface ChangeLogFlag {
  readonly isChangeLog: true;
  readonly authorId: string;
  readonly recipientIds?: readonly string[];
  readonly entries: ChangeLogEntry[];
}

/**
 * Optional settings for `recordSheetChange`, `recordCompoundSheetChange`, and `recordLogNote`.
 */
export interface RecordChangeOptions {
  readonly publicLog?: PublicLogPayload;
  readonly extraRecipientIds?: readonly string[];
}

/**
 * Deep equality check for primitive/JSON-serializable values used by sanity checks.
 *
 * @param a - First value.
 * @param b - Second value.
 * @returns `true` if JSON-equivalent.
 */
function jsonEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function resolveActorByUuid(actorUuid: string): Promise<Actor | null> {
  const fromStore = game.actors?.contents?.find((a) => a.uuid === actorUuid);
  if (fromStore && "items" in fromStore) return fromStore;
  const doc = await fromUuid(actorUuid);
  return doc && "items" in doc ? doc : null;
}

/**
 * Resolve the target Document (Actor or embedded Item) for a field update.
 *
 * @param actorUuid - Owning Actor UUID.
 * @param itemId - Optional embedded Item ID.
 * @returns Target Document, or `null` if deleted/missing.
 */
async function resolveTargetDocument(actorUuid: string, itemId?: string): Promise<Actor | Item | null> {
  const actor = await resolveActorByUuid(actorUuid);
  if (!actor) return null;
  if (itemId) {
    return actor.items.get(itemId) ?? null;
  }
  return actor;
}

async function resolveClockByUuid(clockUuid: string): Promise<Actor | null> {
  const fromStore = game.actors?.contents?.find(
    (a) => a.type === "clock" && matchesActorRef(clockUuid, a),
  );
  if (fromStore) return fromStore;
  const doc = await fromUuid(clockUuid);
  return doc && "items" in doc && doc.type === "clock" ? doc : null;
}

async function canApplyOp(op: ChangeLogPatchOp, direction: "undo" | "redo"): Promise<boolean> {
  switch (op.kind) {
    case "updateField": {
      const target = await resolveTargetDocument(op.actorUuid, op.itemId);
      if (!target) return false;
      const current = foundry.utils.getProperty(target, op.path);
      const expected = direction === "undo" ? op.after : op.before;
      return jsonEqual(current, expected);
    }
    case "createEmbeddedItem": {
      const actor = await resolveActorByUuid(op.actorUuid);
      if (!actor) return false;
      const exists = Boolean(actor.items.get(op.itemId));
      return direction === "undo" ? exists : !exists;
    }
    case "createClock": {
      if (direction === "redo") return false;
      const clock = await resolveClockByUuid(op.clockUuid);
      return Boolean(clock);
    }
  }
}

/**
 * Check whether a ChangeLogEntry can currently be undone or redone without
 * conflicting with subsequent edits.
 *
 * @param entry - Entry to validate.
 * @param direction - `"undo"` checks current === `after`; `"redo"` checks current === `before`.
 * @returns `true` if safe to apply.
 */
async function canApplyEntry(entry: ChangeLogEntry, direction: "undo" | "redo"): Promise<boolean> {
  if (entry.ops && entry.ops.length > 0) {
    for (const op of entry.ops) {
      if (!(await canApplyOp(op, direction))) return false;
    }
    return true;
  }
  const target = await resolveTargetDocument(entry.actorUuid, entry.itemId);
  if (!target) return false;
  const current = foundry.utils.getProperty(target, entry.path);
  const expected = direction === "undo" ? entry.after : entry.before;
  return jsonEqual(current, expected);
}

async function applySingleOp(
  op: ChangeLogPatchOp,
  direction: "undo" | "redo",
): Promise<ChangeLogPatchOp> {
  switch (op.kind) {
    case "updateField": {
      const target = await resolveTargetDocument(op.actorUuid, op.itemId);
      if (target) {
        const nextVal = direction === "undo" ? op.before : op.after;
        await target.update({ [op.path]: foundry.utils.duplicate(nextVal) });
      }
      return op;
    }
    case "createEmbeddedItem": {
      const actor = await resolveActorByUuid(op.actorUuid);
      if (!actor) return op;
      if (direction === "undo") {
        if (actor.items.get(op.itemId)) {
          await actor.deleteEmbeddedDocuments("Item", [op.itemId]);
        }
        return op;
      }
      const created = await actor.createEmbeddedDocuments("Item", [
        foundry.utils.duplicate(op.itemData),
      ]);
      const newId = created?.[0]?.id;
      return typeof newId === "string" && newId ? { ...op, itemId: newId } : op;
    }
    case "createClock": {
      if (direction !== "undo") return op;
      const owner = await resolveActorByUuid(op.actorUuid);
      if (owner && (owner.isOwner || game.user?.isGM === true)) {
        const clocks = Array.isArray((owner.system as { clocks?: unknown }).clocks)
          ? (owner.system as { clocks: unknown[] }).clocks.filter(
              (c): c is string => typeof c === "string",
            )
          : null;
        if (clocks) {
          const ref = { uuid: op.clockUuid, id: op.clockUuid.split(".").pop() ?? op.clockUuid };
          const filtered = clocks.filter((c) => !matchesActorRef(c, ref));
          if (filtered.length !== clocks.length) {
            await owner.update({ "system.clocks": filtered });
          }
        }
      }

      const clock = await resolveClockByUuid(op.clockUuid);
      if (clock && (clock.isOwner || game.user?.isGM === true)) {
        for (const actor of game.actors?.contents ?? []) {
          if (actor.type === "clock") continue;
          const clocks = Array.isArray((actor.system as { clocks?: unknown }).clocks)
            ? (actor.system as { clocks: unknown[] }).clocks.filter(
                (c): c is string => typeof c === "string",
              )
            : null;
          if (!clocks) continue;
          const filtered = clocks.filter((c) => !matchesActorRef(c, clock));
          if (filtered.length !== clocks.length && (actor.isOwner || game.user?.isGM === true)) {
            await actor.update({ "system.clocks": filtered });
          }
        }
        if (typeof clock.delete === "function") {
          await clock.delete();
        }
      } else if (game.users?.activeGM?.query) {
        try {
          await game.users.activeGM.query(DELETE_TRIGGERING_CLOCK_QUERY_NAME, {
            clockUuid: op.clockUuid,
          });
        } catch (err) {
          console.warn("Disjunctus | Could not delete created clock via GM query:", err);
        }
      }
      return op;
    }
  }
}

async function applyEntry(
  entry: ChangeLogEntry,
  direction: "undo" | "redo",
): Promise<ChangeLogEntry> {
  if (entry.ops && entry.ops.length > 0) {
    if (direction === "undo") {
      const reversed = [...entry.ops].reverse();
      const updatedReversed: ChangeLogPatchOp[] = [];
      for (const op of reversed) {
        updatedReversed.push(await applySingleOp(op, "undo"));
      }
      return { ...entry, ops: updatedReversed.reverse() };
    }
    const updatedForward: ChangeLogPatchOp[] = [];
    for (const op of entry.ops) {
      updatedForward.push(await applySingleOp(op, "redo"));
    }
    return { ...entry, ops: updatedForward };
  }

  const target = await resolveTargetDocument(entry.actorUuid, entry.itemId);
  if (target) {
    const nextVal = direction === "undo" ? entry.before : entry.after;
    await target.update({ [entry.path]: foundry.utils.duplicate(nextVal) });
  }
  return entry;
}

/**
 * Build a `PublicLogPayload` for Entering Temptation by inspecting any embedded Heritage
 * item on `actor` for its Tradition alignment.
 *
 * @param actor - Character Actor entering Temptation.
 * @param reason - Optional trigger description (e.g., `"Max Stress"`, `"Dark Side Act"`).
 * @returns Structured `enterTemptation` public log payload.
 */
export function buildEnterTemptationPublicLog(actor: Actor, reason?: string): PublicLogPayload {
  const heritage = actor.items?.contents?.find((i) => i.type === "heritage") ?? null;
  const alignment = heritage ? getHeritageSystem(heritage).alignment : null;
  return {
    kind: "enterTemptation",
    actorName: actor.name,
    ...(reason ? { reason } : {}),
    alignment,
  };
}

/**
 * Post a rich, formatted public display `ChatMessage` (visible to all players in main chat)
 * for a major milestone, returning its created message ID and replay snapshot.
 *
 * @param actor - Associated Character/Crew/Clock Actor, or `null` for GM events.
 * @param payload - Milestone display payload.
 * @returns `{ messageId, createData }` for linking with a private ChangeLogEntry.
 */
export async function postPublicDisplayLog(
  actor: Actor | null,
  payload: PublicLogPayload,
): Promise<{
  readonly messageId?: string;
  readonly createData: PublicMessageCreateSnapshot;
}> {
  const content = buildPublicLogHtml(payload);
  const speaker =
    actor && typeof ChatMessage.getSpeaker === "function"
      ? ChatMessage.getSpeaker({ actor })
      : undefined;
  const flags: Record<string, unknown> = {
    [SYSTEM_ID]: {
      publicLog: {
        kind: payload.kind,
        ...(actor?.uuid ? { actorUuid: actor.uuid } : {}),
      },
    },
  };
  const createData: PublicMessageCreateSnapshot = {
    content,
    ...(speaker ? { speaker } : {}),
    flags,
  };
  const created = await ChatMessage.create({ ...createData });
  const messageId = typeof created?.id === "string" && created.id ? created.id : undefined;
  return {
    ...(messageId ? { messageId } : {}),
    createData,
  };
}

/**
 * Delete a linked public display `ChatMessage` by ID (directly if GM, else via
 * `DELETE_PUBLIC_LOG_QUERY`).
 *
 * @param messageId - Foundry `ChatMessage` ID.
 */
export async function deletePublicDisplayLog(messageId: string): Promise<void> {
  const trimmed = messageId.trim();
  if (!trimmed) return;
  const msg =
    game.messages?.get?.(trimmed) ?? game.messages?.contents?.find((m) => m.id === trimmed);

  if (game.user?.isGM === true) {
    if (msg) {
      await msg.delete();
    }
    return;
  }

  if (game.users?.activeGM?.query) {
    try {
      await game.users.activeGM.query(DELETE_PUBLIC_LOG_QUERY, { messageId: trimmed });
      return;
    } catch (err) {
      console.warn("Disjunctus | Could not delete public display log via GM query:", err);
    }
  }

  if (msg) {
    try {
      await msg.delete();
    } catch (err) {
      console.warn("Disjunctus | Could not delete public display log directly:", err);
    }
  }
}

/**
 * Render HTML for a ChangeLogFlag, grouping entries under per-character headings
 * and disabling stale Undo/Redo buttons.
 *
 * @param flag - ChangeLogFlag payload.
 * @returns Rendered HTML string for `ChatMessage.content`.
 */
async function renderChangeLogHtml(flag: ChangeLogFlag): Promise<string> {
  if (flag.entries.length === 0) {
    return `<div class="disjunctus-chat-card disjunctus-change-log"><p class="disjunctus-log-empty">Log empty</p></div>`;
  }

  const groups = new Map<string, { actorName: string; entries: ChangeLogEntry[] }>();
  for (const entry of flag.entries) {
    let group = groups.get(entry.actorUuid);
    if (!group) {
      group = { actorName: entry.actorName, entries: [] };
      groups.set(entry.actorUuid, group);
    }
    group.entries.push(entry);
  }

  const sections: string[] = [];
  for (const group of groups.values()) {
    const itemsHtml: string[] = [];
    for (const entry of group.entries) {
      if (entry.noteOnly === true) {
        itemsHtml.push(`
          <li class="disjunctus-log-entry" data-entry-id="${entry.id}">
            <span class="disjunctus-log-text">${entry.label}</span>
          </li>
        `);
        continue;
      }

      const canToggle = await canApplyEntry(entry, entry.undone ? "redo" : "undo");
      const disabledAttr = canToggle ? "" : "disabled";
      const textClass = entry.undone ? "disjunctus-log-undone" : "";
      const actionBtn = entry.undone
        ? `<button type="button" class="disjunctus-log-btn" data-log-action="redo" data-entry-id="${entry.id}" ${disabledAttr}>Redo</button>
           <button type="button" class="disjunctus-log-btn remove" data-log-action="remove" data-entry-id="${entry.id}" title="Remove from log">×</button>`
        : `<button type="button" class="disjunctus-log-btn" data-log-action="undo" data-entry-id="${entry.id}" ${disabledAttr}>Undo</button>`;

      itemsHtml.push(`
        <li class="disjunctus-log-entry" data-entry-id="${entry.id}">
          <span class="disjunctus-log-text ${textClass}">${entry.label}</span>
          <span class="disjunctus-log-controls">${actionBtn}</span>
        </li>
      `);
    }

    sections.push(`
      <div class="disjunctus-log-group">
        <h4>${escapeHtml(group.actorName)}</h4>
        <ul class="disjunctus-log-list">${itemsHtml.join("")}</ul>
      </div>
    `);
  }

  return `<div class="disjunctus-chat-card disjunctus-change-log">${sections.join("")}</div>`;
}

/**
 * Merge two sequential labels of the form `"Prefix: A → B"` and `"Prefix: B → C"`
 * into `"Prefix: A → C"` when possible.
 *
 * @param prevLabel - Earlier entry label.
 * @param nextLabel - Newer entry label.
 * @returns Combined label.
 */
function coalesceLabel(prevLabel: string, nextLabel: string): string {
  const prevMatch = prevLabel.match(/^(.+?:\s*)(.+?)\s*→\s*.+$/);
  const nextMatch = nextLabel.match(/^(.+?:\s*).+?\s*→\s*(.+)$/);
  if (prevMatch && nextMatch && prevMatch[1] === nextMatch[1]) {
    return `${prevMatch[1]}${prevMatch[2]} → ${nextMatch[2]}`;
  }
  return nextLabel;
}

async function appendEntryToChangeLog(
  actor: Actor,
  newEntry: ChangeLogEntry,
  extraRecipientIds?: readonly string[],
): Promise<void> {
  const userId = game.user?.id ?? "";
  const users = game.users?.contents ?? [];
  const recipients = normalizeRecipientIds([
    ...collectActorWhisperRecipients(actor, users, userId),
    ...(extraRecipientIds ?? []),
  ]);

  const lastMsg = game.messages?.contents.at(-1);
  const lastFlags = getDisjunctusChatFlags(lastMsg).changeLog;
  const lastRecipients = lastFlags?.recipientIds ?? lastMsg?.whisper;

  if (
    lastMsg &&
    lastFlags?.isChangeLog === true &&
    lastFlags.authorId === userId &&
    sameRecipientSet(lastRecipients, recipients)
  ) {
    const entries = [...lastFlags.entries];
    const prev = entries.at(-1);

    if (
      prev &&
      prev.noteOnly !== true &&
      newEntry.noteOnly !== true &&
      !prev.ops &&
      !newEntry.ops &&
      !prev.publicMessageId &&
      !newEntry.publicMessageId &&
      !prev.undone &&
      prev.actorUuid === newEntry.actorUuid &&
      prev.path === newEntry.path &&
      prev.itemId === newEntry.itemId
    ) {
      if (jsonEqual(prev.before, newEntry.after)) {
        entries.pop();
      } else {
        entries[entries.length - 1] = {
          ...prev,
          after: newEntry.after,
          label: coalesceLabel(prev.label, newEntry.label),
        };
      }
    } else {
      entries.push(newEntry);
    }

    const updatedFlag: ChangeLogFlag = {
      isChangeLog: true,
      authorId: userId,
      recipientIds: recipients,
      entries,
    };
    const content = await renderChangeLogHtml(updatedFlag);
    try {
      await lastMsg.update({
        content,
        [`flags.${SYSTEM_ID}.changeLog`]: updatedFlag,
      });
      return;
    } catch (err) {
      console.warn("Disjunctus | Could not coalesce change log message; posting new message:", err);
    }
  }

  const freshFlag: ChangeLogFlag = {
    isChangeLog: true,
    authorId: userId,
    recipientIds: recipients,
    entries: [newEntry],
  };
  const content = await renderChangeLogHtml(freshFlag);
  await ChatMessage.create({
    ...(recipients.length > 0 ? { whisper: recipients } : {}),
    content,
    flags: {
      [SYSTEM_ID]: { changeLog: freshFlag },
    },
  });
}

/**
 * Record an editable change to the private chat change log (whispered to GM and
 * owning players) if `category` is enabled, optionally posting and linking a
 * rich public display card in main chat.
 *
 * @param category - World setting category controlling whether this edit is logged.
 * @param actor - Character or World Actor that was edited.
 * @param label - Human-readable summary of the change (e.g., `"Stress: 2 → 3"`).
 * @param path - Dot-path on `actor` (or embedded Item if `itemId` is set).
 * @param before - Value before the edit.
 * @param after - Value after the edit.
 * @param itemId - Optional embedded Item ID if the edit targeted an embedded Item.
 * @param options - Optional linked public display log and extra whisper recipients.
 */
export async function recordSheetChange(
  category: LogCategory,
  actor: Actor,
  label: string,
  path: string,
  before: unknown,
  after: unknown,
  itemId?: string,
  options?: RecordChangeOptions,
): Promise<void> {
  if (jsonEqual(before, after)) return;

  const postedPublic = options?.publicLog
    ? await postPublicDisplayLog(actor, options.publicLog)
    : undefined;

  if (!isLogCategoryEnabled(category)) return;

  const newEntry: ChangeLogEntry = {
    id: foundry.utils.randomID(8),
    actorUuid: actor.uuid,
    actorName: actor.name,
    label,
    path,
    ...(itemId ? { itemId } : {}),
    before: foundry.utils.duplicate(before),
    after: foundry.utils.duplicate(after),
    undone: false,
    ...(postedPublic?.messageId ? { publicMessageId: postedPublic.messageId } : {}),
    ...(postedPublic ? { publicMessagePayload: postedPublic.createData } : {}),
  };

  await appendEntryToChangeLog(actor, newEntry, options?.extraRecipientIds);
}

/**
 * Record a multi-operation editable change (e.g., an Event resolution or Harm + Healing reset)
 * to the private chat change log, optionally posting and linking a rich public display card.
 * Falls back to a `noteOnly` entry when `rawOps` coalesces to zero ops.
 *
 * @param category - World setting category controlling whether this edit is logged.
 * @param actor - Target Actor associated with the edit.
 * @param label - Human-readable summary line for the tidy log.
 * @param rawOps - Ordered list of reversible patch operations.
 * @param options - Optional linked public display log and extra whisper recipients.
 */
export async function recordCompoundSheetChange(
  category: LogCategory,
  actor: Actor,
  label: string,
  rawOps: readonly ChangeLogPatchOp[],
  options?: RecordChangeOptions,
): Promise<void> {
  const ops = coalescePatchOps(rawOps).map((op) =>
    op.kind === "updateField"
      ? {
          ...op,
          before: foundry.utils.duplicate(op.before),
          after: foundry.utils.duplicate(op.after),
        }
      : op.kind === "createEmbeddedItem"
        ? { ...op, itemData: foundry.utils.duplicate(op.itemData) }
        : op,
  );

  const postedPublic = options?.publicLog
    ? await postPublicDisplayLog(actor, options.publicLog)
    : undefined;

  if (!isLogCategoryEnabled(category)) return;

  const newEntry: ChangeLogEntry =
    ops.length > 0
      ? {
          id: foundry.utils.randomID(8),
          actorUuid: actor.uuid,
          actorName: actor.name,
          label,
          path: "",
          before: null,
          after: null,
          undone: false,
          ops,
          ...(postedPublic?.messageId ? { publicMessageId: postedPublic.messageId } : {}),
          ...(postedPublic ? { publicMessagePayload: postedPublic.createData } : {}),
        }
      : {
          id: foundry.utils.randomID(8),
          actorUuid: actor.uuid,
          actorName: actor.name,
          label,
          path: "",
          before: null,
          after: null,
          undone: false,
          noteOnly: true,
          ...(postedPublic?.messageId ? { publicMessageId: postedPublic.messageId } : {}),
          ...(postedPublic ? { publicMessagePayload: postedPublic.createData } : {}),
        };

  await appendEntryToChangeLog(actor, newEntry, options?.extraRecipientIds);
}

/**
 * Record a non-undoable narrative or action note to the private chat change log
 * (for Downtime events, Flashbacks, XP trigger logs, etc.), optionally posting a
 * rich public display card alongside it.
 *
 * @param category - World setting category controlling whether this note is logged.
 * @param actor - Actor associated with the note.
 * @param label - Human-readable HTML/text summary line.
 * @param options - Optional linked public display log and extra whisper recipients.
 */
export async function recordLogNote(
  category: LogCategory,
  actor: Actor,
  label: string,
  options?: RecordChangeOptions,
): Promise<void> {
  const postedPublic = options?.publicLog
    ? await postPublicDisplayLog(actor, options.publicLog)
    : undefined;

  if (!isLogCategoryEnabled(category)) return;
  const newEntry: ChangeLogEntry = {
    id: foundry.utils.randomID(8),
    actorUuid: actor.uuid,
    actorName: actor.name,
    label,
    path: "",
    before: null,
    after: null,
    undone: false,
    noteOnly: true,
    ...(postedPublic?.messageId ? { publicMessageId: postedPublic.messageId } : {}),
    ...(postedPublic ? { publicMessagePayload: postedPublic.createData } : {}),
  };
  await appendEntryToChangeLog(actor, newEntry, options?.extraRecipientIds);
}

/**
 * Wire Undo, Redo, and Remove buttons inside a rendered change-log ChatMessage.
 *
 * @param message - Foundry ChatMessage document.
 * @param html - Rendered HTMLElement of the chat message.
 */
export function wireChangeLogMessage(message: ChatMessageDocument, html: HTMLElement): void {
  const flag = getDisjunctusChatFlags(message).changeLog;
  if (!flag?.isChangeLog) return;

  const buttons = html.querySelectorAll<HTMLButtonElement>("[data-log-action]");
  buttons.forEach((btn) => {
    btn.addEventListener("click", async () => {
      const action = btn.dataset.logAction as "undo" | "redo" | "remove" | undefined;
      const entryId = btn.dataset.entryId;
      if (!action || !entryId) return;

      const latestFlag = getDisjunctusChatFlags(message).changeLog;
      if (!latestFlag) return;

      const entry = latestFlag.entries.find((e) => e.id === entryId);
      if (!entry) return;

      if (action === "remove") {
        const remaining = latestFlag.entries.filter((e) => e.id !== entryId);
        if (remaining.length === 0) {
          await message.delete();
          return;
        }
        const nextFlag: ChangeLogFlag = { ...latestFlag, entries: remaining };
        await message.update({
          content: await renderChangeLogHtml(nextFlag),
          [`flags.${SYSTEM_ID}.changeLog`]: nextFlag,
        });
        return;
      }

      const canApply = await canApplyEntry(entry, action);
      if (!canApply) {
        ui.notifications.warn("Cannot apply: target was modified since this log entry.");
        await message.update({ content: await renderChangeLogHtml(latestFlag) });
        return;
      }

      let updatedEntry = await applyEntry(entry, action);

      if (action === "undo") {
        if (updatedEntry.publicMessageId) {
          await deletePublicDisplayLog(updatedEntry.publicMessageId);
          const { publicMessageId: _removed, ...rest } = updatedEntry;
          updatedEntry = rest;
        }
      } else if (!updatedEntry.publicMessageId && updatedEntry.publicMessagePayload) {
        const recreated = await ChatMessage.create({ ...updatedEntry.publicMessagePayload });
        const recreatedId =
          typeof recreated?.id === "string" && recreated.id ? recreated.id : undefined;
        if (recreatedId) {
          updatedEntry = { ...updatedEntry, publicMessageId: recreatedId };
        }
      }

      const nextEntries = latestFlag.entries.map((e) =>
        e.id === entryId ? { ...updatedEntry, undone: action === "undo" } : e,
      );
      const nextFlag: ChangeLogFlag = { ...latestFlag, entries: nextEntries };
      await message.update({
        content: await renderChangeLogHtml(nextFlag),
        [`flags.${SYSTEM_ID}.changeLog`]: nextFlag,
      });
    });
  });
}

/**
 * When a change-log ChatMessage is deleted, prompt the deleting user whether
 * to undo all active (non-undone) entries contained in that log and remove any
 * linked public display messages.
 *
 * @param message - ChatMessage being deleted.
 */
export async function handleDeleteChangeLogMessage(message: ChatMessageDocument): Promise<void> {
  const flag = getDisjunctusChatFlags(message).changeLog;
  if (!flag?.isChangeLog) return;

  const activeEntries = flag.entries.filter((e) => !e.undone && e.noteOnly !== true);
  if (activeEntries.length === 0) return;

  const shouldUndo = await foundry.applications.api.DialogV2.confirm({
    window: { title: "Undo Deleted Log?" },
    content: `<p>This log message contains <strong>${activeEntries.length}</strong> active edit(s). Undo them?</p>`,
    rejectClose: false,
  });

  if (shouldUndo !== true) return;

  // Undo in reverse chronological order so sequential edits to the same path unwind cleanly.
  for (const entry of [...activeEntries].reverse()) {
    const canUndo = await canApplyEntry(entry, "undo");
    if (!canUndo) continue;
    await applyEntry(entry, "undo");
    if (entry.publicMessageId) {
      await deletePublicDisplayLog(entry.publicMessageId);
    }
  }
}
