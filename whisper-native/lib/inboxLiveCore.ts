import type { ConversationRow, DirectMessage } from "./types";
import type { MessageEvent } from "./inboxLive";
type Snapshot = { rows: ConversationRow[]; previews: Record<string, DirectMessage>; unread: Record<string, number> };
const stamp = (value: string | null | undefined) => { const time = Date.parse(value ?? ""); return Number.isFinite(time) ? time : 0; };

/** Shallow equality over plain server rows (all fields are primitives). */
function shallowEqualRow(a: object, b: object): boolean {
  if (a === b) return true;
  const aKeys = Object.keys(a);
  if (aKeys.length !== Object.keys(b).length) return false;
  return aKeys.every((key) => Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

/**
 * Reuse the previous object for every row/preview whose fields did not
 * change. A refresh mints fresh objects for the whole inbox; without this,
 * every mounted ChatCard's memo compare fails on identity alone and the
 * entire visible list re-renders on each focus revalidate / realtime reload
 * — the opposite of WhatsApp's stable inbox.
 */
function reuseUnchanged<T extends object>(fresh: T, previous: T | undefined): T {
  return previous && shallowEqualRow(fresh, previous) ? previous : fresh;
}

function sortByActivity(rows: ConversationRow[]): ConversationRow[] {
  /* Precompute timestamps once: Date.parse inside the comparator costs two
     parses per comparison, O(n log n) parses for a 300-1,800 row inbox. */
  const activity = new Map(rows.map((row) => [row.id, stamp(row.latest_message_at ?? row.last_message_at)]));
  return rows.sort((a, b) => (activity.get(b.id) ?? 0) - (activity.get(a.id) ?? 0));
}

/** Merge a slow refresh without undoing any message event received since it
 * started. This includes receipts, edits and deletes, not only newer timestamps. */
export function reconcileInboxRows(fresh: ConversationRow[], live: ConversationRow[], changed: Set<string>) {
  const liveById = new Map(live.map((row) => [row.id, row]));
  const byId = new Map(fresh.map((row) => [row.id, reuseUnchanged(row, liveById.get(row.id))]));
  for (const row of live) if (changed.has(row.id)) byId.set(row.id, { ...byId.get(row.id), ...row });
  return sortByActivity([...byId.values()]);
}

export function reconcileInboxRefresh<T extends Snapshot>(fresh: T, live: T, changed: Set<string>): T {
  const previews: Record<string, DirectMessage> = {};
  for (const [id, preview] of Object.entries(fresh.previews)) {
    previews[id] = reuseUnchanged(preview, live.previews[id]);
  }
  const unread = { ...fresh.unread };
  for (const id of changed) {
    if (live.previews[id]) previews[id] = live.previews[id]; else delete previews[id];
    if (live.unread[id] !== undefined) unread[id] = live.unread[id];
  }
  return { ...fresh, rows: reconcileInboxRows(fresh.rows, live.rows, changed), previews, unread };
}

/** A late older message can increase unread without replacing the latest preview. */
export function applyInboxEvent<T extends Snapshot>(snapshot: T, event: MessageEvent, owner: string, activeConversation: string | null) {
  const message = event.new as DirectMessage;
  const cid = message.conversation_id ?? event.old.conversation_id ?? Object.keys(snapshot.previews).find(id => snapshot.previews[id]?.id === event.old.id);
  if (!cid || !snapshot.rows.some(row => row.id === cid)) return { snapshot, reload: true, changed: false };
  const previous = snapshot.previews[cid];
  if (event.eventType === "DELETE") {
    /* A deleted unread incoming message stops counting whether or not it was
       the preview: deleting a non-preview unread used to leave the badge
       inflated until the next full reload. Only a known-unread old row
       decrements (sender present, not the owner, no read_at); an id-only old
       row (WAL replica identity) cannot prove it, so it asks for the scoped
       preview/unread refresh instead of guessing. */
    const knownUnread = !!event.old.sender_id && event.old.sender_id !== owner && !event.old.read_at;
    const unread = knownUnread && (snapshot.unread[cid] ?? 0) > 0
      ? { ...snapshot.unread, [cid]: snapshot.unread[cid] - 1 }
      : snapshot.unread;
    if (previous?.id !== event.old.id) {
      if (unread !== snapshot.unread) return { snapshot: { ...snapshot, unread }, reload: false, changed: true };
      return { snapshot, reload: !event.old.sender_id, changed: false };
    }
    const previews = { ...snapshot.previews }; delete previews[cid];
    return { snapshot: { ...snapshot, previews, unread }, reload: true, changed: true };
  }
  if (event.eventType === "UPDATE") {
    if (previous?.id !== message.id) return { snapshot, reload: false, changed: false };
    const next = { ...previous, ...message };
    if (shallowEqualRow(next, previous)) return { snapshot, reload: false, changed: false };
    return { snapshot: { ...snapshot, previews: { ...snapshot.previews, [cid]: next } }, reload: false, changed: true };
  }
  if (previous?.id === message.id) return { snapshot, reload: false, changed: false };
  const latest = !previous || stamp(message.created_at) > stamp(previous.created_at) ||
    (stamp(message.created_at) === stamp(previous.created_at) && message.id > previous.id);
  const rows = latest ? sortByActivity(snapshot.rows.map(row => row.id === cid ? { ...row,
    last_message_at: message.created_at, latest_message_at: message.created_at,
    last_message_sender_id: message.sender_id, latest_message_sender_id: message.sender_id } : row)) : snapshot.rows;
  /* An INSERT that arrives already read (read on another device, or a
     catch-up replay) must not raise the badge: read_at is server truth. */
  const unread = message.sender_id === owner || message.read_at ? snapshot.unread : {
    ...snapshot.unread, [cid]: activeConversation === cid ? 0 : (snapshot.unread[cid] ?? 0) + 1,
  };
  return { snapshot: { ...snapshot, rows, unread,
    previews: latest ? { ...snapshot.previews, [cid]: message } : snapshot.previews }, reload: false, changed: true };
}
