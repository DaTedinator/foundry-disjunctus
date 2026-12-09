import { SYSTEM_ID } from "../data/constants.js";

/**
 * GM query name used to delete a linked public display ChatMessage on behalf of
 * a non-GM user undoing a change-log entry.
 */
export const DELETE_PUBLIC_LOG_QUERY = `${SYSTEM_ID}.deletePublicLog` as const;

/**
 * GM query name for deleting a triggering Clock Actor when undoing a `createClock` op.
 * Kept as a string constant here to avoid circular imports between `src/logging/` and `src/documents/`.
 */
export const DELETE_TRIGGERING_CLOCK_QUERY_NAME = `${SYSTEM_ID}.deleteTriggeringClock` as const;

/**
 * Single reversible mutation operation stored inside a compound ChangeLogEntry.
 */
export type ChangeLogPatchOp =
  | {
      readonly kind: "updateField";
      readonly actorUuid: string;
      readonly itemId?: string;
      readonly path: string;
      readonly before: unknown;
      readonly after: unknown;
    }
  | {
      readonly kind: "createEmbeddedItem";
      readonly actorUuid: string;
      readonly itemId: string;
      readonly itemData: Record<string, unknown>;
    }
  | {
      readonly kind: "createClock";
      readonly actorUuid: string;
      readonly clockUuid: string;
    };

/**
 * Normalize a recipient user-ID list into a sorted array of unique non-empty IDs.
 *
 * @param ids - Candidate user IDs.
 * @returns Deduplicated, trimmed, sorted user IDs.
 */
export function normalizeRecipientIds(ids: readonly string[] | undefined): string[] {
  if (!ids || ids.length === 0) return [];
  const set = new Set<string>();
  for (const id of ids) {
    const trimmed = typeof id === "string" ? id.trim() : "";
    if (trimmed) set.add(trimmed);
  }
  return Array.from(set).sort();
}

/**
 * Compare two whisper recipient lists for set equality regardless of ordering or duplicates.
 *
 * @param a - First recipient ID list.
 * @param b - Second recipient ID list.
 * @returns `true` if both resolve to the exact same set of user IDs.
 */
export function sameRecipientSet(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  const normA = normalizeRecipientIds(a);
  const normB = normalizeRecipientIds(b);
  if (normA.length !== normB.length) return false;
  return normA.every((id, idx) => id === normB[idx]);
}

/**
 * Coalesce sequential `updateField` ops that target the exact same `(actorUuid, itemId, path)`
 * by keeping the earliest `before` and latest `after`, dropping no-op round-trips where
 * `before` and `after` are JSON-equal. Non-field ops (`createEmbeddedItem`, `createClock`)
 * are preserved in order.
 *
 * @param ops - Raw list of patch operations.
 * @returns Normalized, minimal array of patch operations.
 */
export function coalescePatchOps(ops: readonly ChangeLogPatchOp[]): ChangeLogPatchOp[] {
  const out: ChangeLogPatchOp[] = [];
  const fieldIndexByKey = new Map<string, number>();

  for (const op of ops) {
    if (op.kind !== "updateField") {
      out.push(op);
      continue;
    }
    const key = `${op.actorUuid}::${op.itemId ?? ""}::${op.path}`;
    const existingIdx = fieldIndexByKey.get(key);
    if (existingIdx !== undefined) {
      const existing = out[existingIdx];
      if (existing && existing.kind === "updateField") {
        out[existingIdx] = {
          ...existing,
          after: op.after,
        };
      }
    } else {
      fieldIndexByKey.set(key, out.length);
      out.push(op);
    }
  }

  return out.filter((op) => {
    if (op.kind !== "updateField") return true;
    return JSON.stringify(op.before) !== JSON.stringify(op.after);
  });
}
