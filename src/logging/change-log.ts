import { SYSTEM_ID } from "../data/constants.js";
import { escapeHtml } from "../logic/text.js";
import { getDisjunctusChatFlags } from "../types/system.js";
import { isLogCategoryEnabled, type LogCategory } from "./settings.js";

/**
 * Single undoable/redoable edit entry stored inside a Change Log ChatMessage.
 */
export interface ChangeLogEntry {
  readonly id: string;
  readonly actorUuid: string;
  readonly actorName: string;
  readonly label: string;
  /**
   * Dot-path on the target Actor (or embedded Item via `itemId`).
   */
  readonly path: string;
  readonly itemId?: string;
  readonly before: unknown;
  readonly after: unknown;
  readonly undone: boolean;
  readonly noteOnly?: boolean;
}

/**
 * Flag payload stored on `message.flags.disjunctus.changeLog`.
 */
export interface ChangeLogFlag {
  readonly isChangeLog: true;
  readonly authorId: string;
  readonly entries: ChangeLogEntry[];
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

/**
 * Resolve the target Document (Actor or embedded Item) for a ChangeLogEntry.
 *
 * @param entry - Entry to resolve.
 * @returns Target Document, or `null` if deleted/missing.
 */
async function resolveEntryTarget(entry: ChangeLogEntry): Promise<Actor | Item | null> {
  const doc = await fromUuid(entry.actorUuid);
  if (!doc || !("items" in doc)) return null;
  if (entry.itemId) {
    return doc.items.get(entry.itemId) ?? null;
  }
  return doc;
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
  const target = await resolveEntryTarget(entry);
  if (!target) return false;
  const current = foundry.utils.getProperty(target, entry.path);
  const expected = direction === "undo" ? entry.after : entry.before;
  return jsonEqual(current, expected);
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

async function appendEntryToChangeLog(newEntry: ChangeLogEntry): Promise<void> {
  const userId = game.user?.id ?? "";
  const lastMsg = game.messages?.contents.at(-1);
  const lastFlags = getDisjunctusChatFlags(lastMsg).changeLog;

  if (lastMsg && lastFlags?.isChangeLog === true && lastFlags.authorId === userId) {
    const entries = [...lastFlags.entries];
    const prev = entries.at(-1);

    if (
      prev &&
      prev.noteOnly !== true &&
      newEntry.noteOnly !== true &&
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
    entries: [newEntry],
  };
  const content = await renderChangeLogHtml(freshFlag);
  await ChatMessage.create({
    content,
    flags: {
      [SYSTEM_ID]: { changeLog: freshFlag },
    },
  });
}

/**
 * Record an editable change to the chat change log if `category` is enabled.
 *
 * Appends to the very last message in chat if and only if it is a change log
 * authored by the current user. Coalesces adjacent edits to the exact same
 * field on the same document (removing invalidated round-trips or merging
 * sequential updates into one entry).
 *
 * @param category - World setting category controlling whether this edit is logged.
 * @param actor - Character Actor that was edited.
 * @param label - Human-readable summary of the change (e.g., `"Stress: 2 → 3"`).
 * @param path - Dot-path on `actor` (or embedded Item if `itemId` is set).
 * @param before - Value before the edit.
 * @param after - Value after the edit.
 * @param itemId - Optional embedded Item ID if the edit targeted an embedded Item.
 */
export async function recordSheetChange(
  category: LogCategory,
  actor: Actor,
  label: string,
  path: string,
  before: unknown,
  after: unknown,
  itemId?: string,
): Promise<void> {
  if (!isLogCategoryEnabled(category)) return;
  if (jsonEqual(before, after)) return;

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
  };

  await appendEntryToChangeLog(newEntry);
}

/**
 * Record a non-undoable narrative or action note to the chat change log
 * (for Downtime events, Flashbacks, XP trigger logs, etc.).
 *
 * @param category - World setting category controlling whether this note is logged.
 * @param actor - Character Actor associated with the note.
 * @param label - Human-readable HTML/text summary line.
 */
export async function recordLogNote(
  category: LogCategory,
  actor: Actor,
  label: string,
): Promise<void> {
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
  };
  await appendEntryToChangeLog(newEntry);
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

      const target = await resolveEntryTarget(entry);
      if (!target) return;
      const nextVal = action === "undo" ? entry.before : entry.after;
      await target.update({ [entry.path]: foundry.utils.duplicate(nextVal) });

      const nextEntries = latestFlag.entries.map((e) =>
        e.id === entryId ? { ...e, undone: action === "undo" } : e,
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
 * to undo all active (non-undone) entries contained in that log.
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
    const target = await resolveEntryTarget(entry);
    if (!target) continue;
    await target.update({ [entry.path]: foundry.utils.duplicate(entry.before) });
  }
}
