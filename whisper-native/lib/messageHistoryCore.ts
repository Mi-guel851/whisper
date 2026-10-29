/** Stable keyset pagination and reconciliation for direct-message history. */
export type MessageCursor = { created_at: string; id: string };

export function compareMessageCursor(a: MessageCursor, b: MessageCursor): number {
  return a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
}

export type StartupMessageChange<T> = { kind: "upsert"; row: T } | { kind: "delete" };

/**
 * Merge a cache that arrived after realtime/local rows without replacing those
 * newer rows. The journal also carries updates/deletes for a cached row that
 * was not on screen yet when the event arrived.
 */
export function mergeCachedWithLive<T extends MessageCursor>(
  cached: readonly T[], current: readonly T[], changes: ReadonlyMap<string, StartupMessageChange<T>>,
): T[] {
  const byId = new Map(cached.map((row) => [row.id, row]));
  for (const [id, change] of changes) {
    if (change.kind === "delete") byId.delete(id);
    else byId.set(id, { ...byId.get(id), ...change.row });
  }
  for (const row of current) {
    if (changes.get(row.id)?.kind !== "delete") byId.set(row.id, row);
  }
  return [...byId.values()].sort(compareMessageCursor);
}

/**
 * A refresh owns the range it actually fetched, not older pages and not
 * realtime writes that arrived while the request was in flight. Snapshots are
 * object references: an UPDATE received during the request replaces the old
 * object, so its newer receipt/content must not be rolled back by the reply.
 */
export function reconcileRecentMessages<T extends MessageCursor>(
  current: readonly T[],
  recent: readonly T[],
  snapshot: ReadonlyMap<string, T>,
  pageSize: number,
  reachedStart = false,
): T[] {
  const currentIds = new Set(current.map((message) => message.id));
  // If a row present at request start was removed locally/realtime during the
  // request, a stale response must not resurrect it.
  const byId = new Map(recent.filter((message) => !snapshot.has(message.id) || currentIds.has(message.id))
    .map((message) => [message.id, message]));
  const oldest = recent[0];
  const fullPage = !reachedStart && recent.length >= pageSize;
  for (const message of current) {
    const prior = snapshot.get(message.id);
    if (byId.has(message.id)) {
      if (prior && prior !== message) byId.set(message.id, message);
    } else if (!prior || /^(sending-|pending-|local-)/.test(message.id) || (fullPage && oldest && compareMessageCursor(message, oldest) < 0)) {
      // Keep new/optimistic rows and history outside the authoritative range.
      byId.set(message.id, message);
    }
  }
  return [...byId.values()].sort(compareMessageCursor);
}

/** A reconnect may have missed more than one page of new messages. Fetch until
 * the previous newest server row is covered, rather than jumping across a gap. */
export async function fetchRecentThroughAnchor<T extends MessageCursor>(
  fetchPage: (before: MessageCursor | null) => Promise<T[]>,
  pageSize: number,
  anchor: MessageCursor | null,
): Promise<{ messages: T[]; reachedStart: boolean }> {
  let page = await fetchPage(null);
  const all = [...page];
  let reachedStart = page.length < pageSize;
  while (anchor && page.length && !reachedStart && compareMessageCursor(page[0], anchor) > 0) {
    const previous = page[0];
    page = await fetchPage(previous);
    if (page.length && compareMessageCursor(page[0], previous) >= 0) throw new Error("Message history cursor did not advance");
    all.unshift(...page);
    reachedStart = page.length < pageSize;
  }
  return { messages: all, reachedStart };
}

/** An older page owns only the range it actually fetched. Reconcile cached
 * deletes and updates there, while preserving concurrent realtime/local rows. */
export function reconcileOlderMessages<T extends MessageCursor>(
  current: readonly T[], older: readonly T[], snapshot: ReadonlyMap<string, T>,
  before: MessageCursor, pageSize: number,
): T[] {
  const currentIds = new Set(current.map((message) => message.id));
  const byId = new Map(older.filter((message) => !snapshot.has(message.id) || currentIds.has(message.id))
    .map((message) => [message.id, message]));
  const oldest = older[0];
  const fullPage = older.length >= pageSize;
  for (const message of current) {
    const prior = snapshot.get(message.id);
    if (byId.has(message.id)) {
      if (prior && prior !== message) byId.set(message.id, message);
    } else if (!prior || /^(sending-|pending-|local-)/.test(message.id)
      || compareMessageCursor(message, before) >= 0
      || (fullPage && oldest && compareMessageCursor(message, oldest) < 0)) {
      byId.set(message.id, message);
    }
  }
  return [...byId.values()].sort(compareMessageCursor);
}

/** Diff only the rows the screen actually held; never delete unseen cache pages. */
export function diffTranscriptCache<T extends { id: string }>(previous: ReadonlyMap<string, T>, rows: readonly T[]): {
  next: Map<string, T>; removed: string[]; changed: T[];
} {
  const next = new Map(rows.map((row) => [row.id, row]));
  return {
    next,
    removed: [...previous.keys()].filter((id) => !next.has(id)),
    changed: rows.filter((row) => previous.get(row.id) !== row),
  };
}
