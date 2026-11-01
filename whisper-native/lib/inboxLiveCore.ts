import type { ConversationRow, DirectMessage } from "./types";
import type { MessageEvent } from "./inboxLive";
type Snapshot = { rows: ConversationRow[]; previews: Record<string, DirectMessage>; unread: Record<string, number> };
const stamp = (value: string | null | undefined) => { const time = Date.parse(value ?? ""); return Number.isFinite(time) ? time : 0; };

/** Merge a slow refresh without undoing any message event received since it
 * started. This includes receipts, edits and deletes, not only newer timestamps. */
export function reconcileInboxRows(fresh: ConversationRow[], live: ConversationRow[], changed: Set<string>) {
  const byId = new Map(fresh.map(row => [row.id, row]));
  for (const row of live) if (changed.has(row.id)) byId.set(row.id, { ...byId.get(row.id), ...row });
  return [...byId.values()].sort((a, b) => stamp(b.latest_message_at ?? b.last_message_at) - stamp(a.latest_message_at ?? a.last_message_at));
}

export function reconcileInboxRefresh<T extends Snapshot>(fresh: T, live: T, changed: Set<string>): T {
  const previews = { ...fresh.previews }, unread = { ...fresh.unread };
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
    if (previous?.id !== event.old.id) return { snapshot, reload: false, changed: false };
    const previews = { ...snapshot.previews }; delete previews[cid];
    return { snapshot: { ...snapshot, previews }, reload: true, changed: true };
  }
  if (event.eventType === "UPDATE") {
    if (previous?.id !== message.id) return { snapshot, reload: false, changed: false };
    const next = { ...previous, ...message };
    if (JSON.stringify(next) === JSON.stringify(previous)) return { snapshot, reload: false, changed: false };
    return { snapshot: { ...snapshot, previews: { ...snapshot.previews, [cid]: next } }, reload: false, changed: true };
  }
  if (previous?.id === message.id) return { snapshot, reload: false, changed: false };
  const latest = !previous || stamp(message.created_at) > stamp(previous.created_at) ||
    (stamp(message.created_at) === stamp(previous.created_at) && message.id > previous.id);
  const rows = latest ? snapshot.rows.map(row => row.id === cid ? { ...row,
    last_message_at: message.created_at, latest_message_at: message.created_at,
    last_message_sender_id: message.sender_id, latest_message_sender_id: message.sender_id } : row)
    .sort((a, b) => stamp(b.latest_message_at ?? b.last_message_at) - stamp(a.latest_message_at ?? a.last_message_at)) : snapshot.rows;
  const unread = message.sender_id === owner ? snapshot.unread : {
    ...snapshot.unread, [cid]: activeConversation === cid ? 0 : (snapshot.unread[cid] ?? 0) + 1,
  };
  return { snapshot: { ...snapshot, rows, unread,
    previews: latest ? { ...snapshot.previews, [cid]: message } : snapshot.previews }, reload: false, changed: true };
}
