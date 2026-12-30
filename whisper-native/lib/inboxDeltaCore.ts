import type { ConversationRow, DirectMessage } from "./types";

/**
 * Pure inbox delta / window logic (phase 2).
 *
 * The inbox used to be one whole snapshot: every realtime event rewrote the
 * whole inbox to SQLite, notified unscoped, and the screen re-read up to
 * 1,000 conversations and repainted. This module is the scoped replacement:
 * one conversation changed = one delta applied to the snapshot, with the
 * object identity of every untouched row/preview preserved so memoised
 * ChatCards do not re-render, and ordering/unread kept exact.
 *
 * It also owns the pagination contract shared by the local DB window, the
 * server page fetch and the screen: a keyset cursor over
 * (activity stamp, id), newest first. The stamp is
 * `latest_message_at ?? last_message_at ?? ""` — the same value the local
 * `conversations.stamp` column stores and `inbox_conversations()` orders by.
 * Ties break on id DESC everywhere (local index, table fallback, new RPC);
 * the legacy `inbox_conversations()` broke ties on id ASC, which only ever
 * permuted same-instant rows and is normalised by the sort here.
 */

export type InboxSnapshot = {
  rows: ConversationRow[];
  previews: Record<string, DirectMessage>;
  unread: Record<string, number>;
  locked: string[];
  friendIds: string[];
};

export type InboxCursor = { stamp: string; id: string };

export type InboxDeltaUpsert = {
  id: string;
  /** Omit to leave the row as-is; required to introduce a new conversation. */
  row?: ConversationRow;
  /** Omit to leave the preview as-is; null removes it (deleted latest). */
  preview?: DirectMessage | null;
  /** Omit to leave the count as-is. */
  unread?: number;
  locked?: boolean;
};

export type InboxDelta = {
  upserts?: readonly InboxDeltaUpsert[];
  deletes?: readonly string[];
  friendIds?: string[];
};

export const INBOX_PAGE_SIZE = 80;

export function inboxStampOf(row: ConversationRow): string {
  return row.latest_message_at ?? row.last_message_at ?? "";
}

export function inboxCursorOf(row: ConversationRow): InboxCursor {
  return { stamp: inboxStampOf(row), id: row.id };
}

/** Negative when `a` sorts before `b` (newer first, id DESC on ties). */
export function compareInboxCursor(a: InboxCursor, b: InboxCursor): number {
  if (a.stamp !== b.stamp) return a.stamp > b.stamp ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id > b.id ? -1 : 1;
}

/** True when the row is strictly older than the cursor (next-page territory). */
export function isAfterInboxCursor(row: ConversationRow, cursor: InboxCursor): boolean {
  return compareInboxCursor(inboxCursorOf(row), cursor) > 0;
}

function shallowEqualRow(a: object, b: object): boolean {
  if (a === b) return true;
  const aKeys = Object.keys(a);
  if (aKeys.length !== Object.keys(b).length) return false;
  return aKeys.every(
    (key) => Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])
  );
}

function reuseUnchanged<T extends object>(fresh: T, previous: T | undefined): T {
  return previous && shallowEqualRow(fresh, previous) ? previous : fresh;
}

/** Sort a copy newest-first; row objects themselves are never cloned. */
export function sortInboxRows(rows: readonly ConversationRow[]): ConversationRow[] {
  return [...rows].sort((a, b) => compareInboxCursor(inboxCursorOf(a), inboxCursorOf(b)));
}

/**
 * Visible order: pinned first, then exact activity (the caller supplies the
 * activity stamp so reaction bumps count, as before), id DESC on ties.
 * Timestamps are parsed once per row, never inside the comparator.
 */
export function sortVisibleInboxRows(
  rows: readonly ConversationRow[],
  pinned: ReadonlySet<string>,
  activityOf: (row: ConversationRow) => string | null | undefined
): ConversationRow[] {
  const activity = new Map(
    rows.map((row) => [row.id, Date.parse(activityOf(row) ?? "") || 0] as const)
  );
  return [...rows].sort(
    (a, b) =>
      Number(pinned.has(b.id)) - Number(pinned.has(a.id)) ||
      (activity.get(b.id) ?? 0) - (activity.get(a.id) ?? 0) ||
      (a.id === b.id ? 0 : a.id > b.id ? -1 : 1)
  );
}

/**
 * Whether a scoped change for a conversation outside the loaded window
 * belongs on screen now. A row already loaded, explicitly kept (pinned /
 * archived / search hit), or newer than the window tail (it just became
 * active) enters; an old row touched by background revalidation does not —
 * it will arrive in order through pagination instead of polluting the tail.
 */
export function shouldEnterInboxWindow(
  row: ConversationRow,
  options: { present: boolean; tailCursor: InboxCursor | null; keepIds?: ReadonlySet<string> }
): boolean {
  if (options.present || options.keepIds?.has(row.id)) return true;
  if (!options.tailCursor) return true;
  return compareInboxCursor(inboxCursorOf(row), options.tailCursor) <= 0;
}

/**
 * Apply one scoped delta. Untouched rows/previews keep their identity; if
 * the delta changes nothing the original snapshot reference is returned so
 * callers can skip setState entirely.
 */
export function applyInboxDelta<T extends InboxSnapshot>(
  snapshot: T,
  delta: InboxDelta
): { snapshot: T; changedIds: string[]; changed: boolean } {
  const byId = new Map(snapshot.rows.map((row) => [row.id, row]));
  let rowsChanged = false;
  let previews: Record<string, DirectMessage> | null = null;
  let unread: Record<string, number> | null = null;
  let locked: string[] | null = null;
  const changedIds: string[] = [];

  const ensurePreviews = () => (previews ??= { ...snapshot.previews });
  const ensureUnread = () => (unread ??= { ...snapshot.unread });
  const ensureLocked = () => (locked ??= [...snapshot.locked]);

  for (const id of delta.deletes ?? []) {
    let touched = false;
    if (byId.delete(id)) {
      rowsChanged = true;
      touched = true;
    }
    if (snapshot.previews[id] !== undefined) {
      delete ensurePreviews()[id];
      touched = true;
    }
    if (snapshot.unread[id] !== undefined) {
      delete ensureUnread()[id];
      touched = true;
    }
    if (snapshot.locked.includes(id)) {
      locked = ensureLocked().filter((value) => value !== id);
      touched = true;
    }
    if (touched) changedIds.push(id);
  }

  for (const upsert of delta.upserts ?? []) {
    const previous = byId.get(upsert.id);
    if (!previous && !upsert.row) continue; // cannot render a row we do not have
    let touched = false;
    if (upsert.row) {
      const row = reuseUnchanged(upsert.row, previous);
      if (row !== previous) {
        byId.set(upsert.id, row);
        rowsChanged = true;
        touched = true;
      }
    }
    if (upsert.preview !== undefined) {
      const before = (previews ?? snapshot.previews)[upsert.id];
      if (upsert.preview === null) {
        if (before !== undefined) {
          delete ensurePreviews()[upsert.id];
          touched = true;
        }
      } else {
        const preview = reuseUnchanged(upsert.preview, before);
        if (preview !== before) {
          ensurePreviews()[upsert.id] = preview;
          touched = true;
        }
      }
    }
    if (upsert.unread !== undefined && (unread ?? snapshot.unread)[upsert.id] !== upsert.unread) {
      ensureUnread()[upsert.id] = upsert.unread;
      touched = true;
    }
    if (upsert.locked !== undefined) {
      const isLocked = (locked ?? snapshot.locked).includes(upsert.id);
      if (isLocked !== upsert.locked) {
        locked = upsert.locked
          ? [...ensureLocked(), upsert.id]
          : ensureLocked().filter((value) => value !== upsert.id);
        touched = true;
      }
    }
    if (touched) changedIds.push(upsert.id);
  }

  const friendIdsChanged =
    delta.friendIds !== undefined &&
    (delta.friendIds.length !== snapshot.friendIds.length ||
      delta.friendIds.some((id, index) => id !== snapshot.friendIds[index]));

  if (!changedIds.length && !friendIdsChanged) {
    return { snapshot, changedIds, changed: false };
  }
  return {
    snapshot: {
      ...snapshot,
      rows: rowsChanged ? sortInboxRows([...byId.values()]) : snapshot.rows,
      previews: previews ?? snapshot.previews,
      unread: unread ?? snapshot.unread,
      locked: locked ?? snapshot.locked,
      friendIds: friendIdsChanged ? delta.friendIds! : snapshot.friendIds,
    },
    changedIds,
    changed: true,
  };
}

/**
 * Advance a pagination cursor over one fetched page. The cursor is the last
 * row of the page as returned (even when every row was a duplicate already
 * on screen, so paging always makes progress); a short page is exhaustion.
 */
export function advanceInboxCursor(
  previous: InboxCursor | null,
  pageRows: readonly ConversationRow[],
  limit: number
): { cursor: InboxCursor | null; exhausted: boolean } {
  return {
    cursor: pageRows.length ? inboxCursorOf(pageRows[pageRows.length - 1]) : previous,
    exhausted: pageRows.length < limit,
  };
}

/** Merge one older page into the snapshot, deduping by conversation id. */
export function mergeInboxPage<T extends InboxSnapshot>(
  snapshot: T,
  page: {
    rows: readonly ConversationRow[];
    previews?: Record<string, DirectMessage>;
    unread?: Record<string, number>;
    locked?: readonly string[];
  },
  options: { limit: number; previousCursor?: InboxCursor | null }
): {
  snapshot: T;
  addedIds: string[];
  changedIds: string[];
  cursor: InboxCursor | null;
  exhausted: boolean;
} {
  const present = new Set(snapshot.rows.map((row) => row.id));
  const addedIds = page.rows.filter((row) => !present.has(row.id)).map((row) => row.id);
  const lockedSet = page.locked ? new Set(page.locked) : null;
  const result = applyInboxDelta(snapshot, {
    upserts: page.rows.map((row) => ({
      id: row.id,
      row,
      preview: page.previews?.[row.id],
      unread: page.unread?.[row.id],
      locked: lockedSet ? lockedSet.has(row.id) : undefined,
    })),
  });
  const { cursor, exhausted } = advanceInboxCursor(
    options.previousCursor ?? null,
    page.rows,
    options.limit
  );
  return { snapshot: result.snapshot, addedIds, changedIds: result.changedIds, cursor, exhausted };
}

/**
 * Reconcile a fresh first page (server or local window) with the live
 * snapshot without dropping what the page cannot see:
 *
 * - rows older than the page tail stay (they are paged-in history, not
 *   deletions) unless the page is exhaustive, in which case absence is a
 *   deletion/revocation and the row goes;
 * - rows inside the page range that the fresh page omits were deleted or
 *   revoked and go, unless a live event touched them while the fetch was in
 *   flight (`changed`), in which case the live version wins — the phase-1
 *   reconcile invariant;
 * - unchanged rows/previews keep their identity.
 */
export function reconcileInboxWindowRefresh<T extends InboxSnapshot>(
  fresh: T,
  live: T,
  changed: ReadonlySet<string>,
  options: { exhausted: boolean }
): T {
  const liveById = new Map(live.rows.map((row) => [row.id, row]));
  const freshIds = new Set(fresh.rows.map((row) => row.id));
  const tail = fresh.rows.length ? inboxCursorOf(fresh.rows[fresh.rows.length - 1]) : null;

  const rows: ConversationRow[] = fresh.rows.map((row) => {
    const liveRow = liveById.get(row.id);
    if (liveRow && changed.has(row.id)) return { ...row, ...liveRow };
    return reuseUnchanged(row, liveRow);
  });
  const keptIds = new Set<string>();
  for (const row of live.rows) {
    if (freshIds.has(row.id)) continue;
    const beyondPage = !options.exhausted && tail !== null && isAfterInboxCursor(row, tail);
    if (beyondPage || changed.has(row.id)) {
      rows.push(row);
      keptIds.add(row.id);
    }
  }

  const previews: Record<string, DirectMessage> = {};
  for (const [id, preview] of Object.entries(fresh.previews)) {
    if (freshIds.has(id)) previews[id] = reuseUnchanged(preview, live.previews[id]);
  }
  const unread: Record<string, number> = {};
  for (const id of freshIds) {
    if (fresh.unread[id] !== undefined) unread[id] = fresh.unread[id];
  }
  const locked = new Set(fresh.locked.filter((id) => freshIds.has(id)));
  for (const id of keptIds) {
    if (live.previews[id]) previews[id] = live.previews[id];
    if (live.unread[id] !== undefined) unread[id] = live.unread[id];
    if (live.locked.includes(id)) locked.add(id);
  }
  for (const id of changed) {
    if (live.previews[id]) previews[id] = live.previews[id];
    else delete previews[id];
    if (live.unread[id] !== undefined) unread[id] = live.unread[id];
  }

  return {
    ...fresh,
    rows: sortInboxRows(rows),
    previews,
    unread,
    locked: [...locked],
  };
}
