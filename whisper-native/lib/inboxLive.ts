import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { isOnline } from "./net";
import { registerResumeTask } from "./resumeCoordinator";
import type { DirectMessage } from "./types";

export type MessageEvent = { eventType: "INSERT" | "UPDATE" | "DELETE"; new: Partial<DirectMessage>; old: Partial<DirectMessage> };
export type InboxLiveEvent = MessageEvent | { eventType: "typing"; payload: { conversation_id: string; user_id: string; typing: boolean; recording: boolean; sent_at?: number } };
type Listener = { event: (event: InboxLiveEvent) => void; ready?: () => void };
type Field = "channel" | "fallback";
type Scope = {
  channel: RealtimeChannel | null; fallback: RealtimeChannel | null; closing?: boolean;
  closeTimer?: ReturnType<typeof setTimeout>; listeners: Set<Listener>; seen: Map<string, string>;
  retryTimers: Partial<Record<Field, ReturnType<typeof setTimeout>>>;
  attempts: Record<Field, number>; joined: Record<Field, boolean>;
  repairing?: Set<string>; retiring?: Set<Promise<unknown>>; stops?: Array<() => void>;
  readyTimer?: ReturnType<typeof setTimeout>; lastReadyAt: number;
  fallbackTimer?: ReturnType<typeof setTimeout>; fallbackNeeded?: boolean;
};
const scopes = new Map<string, Scope>();

/* Ready means "catch up from the server": every listener reloads. It must
   therefore fire only on an actual (re)join/repair — never synchronously for
   a late listener joining an already-healthy scope (that listener loads on
   mount itself; N screens mounting used to mean N reloads), and never more
   often than the floor below. A join inside the floor is not dropped: it is
   delivered trailing, because events can be missed between the last catch-up
   and that rejoin. */
const READY_COALESCE_MS = 100;
const READY_MIN_INTERVAL_MS = 3_000;
/* The WAL fallback is an unfiltered postgres_changes subscription over every
   direct_messages row: at scale it is the most expensive channel in the app,
   and the private broadcast topic already carries the same events. It is a
   deploy-order safety net only — subscribed solely when the private topic
   has not joined within this window or has errored, and torn down as soon
   as the private topic is healthy again. */
const FALLBACK_DELAY_MS = 5_000;

export function normalizeMessageEvent(value: unknown, event?: string): MessageEvent | null {
  const source = value as Record<string, any> | null;
  const payload = source?.payload ?? source;
  const operation = payload?.eventType ?? payload?.operation ?? event;
  if (!["INSERT", "UPDATE", "DELETE"].includes(operation)) return null;
  const next = payload?.new ?? payload?.record ?? {};
  const old = payload?.old ?? payload?.old_record ?? {};
  if (typeof (next.id ?? old.id) !== "string") return null;
  return { eventType: operation, new: next, old } as MessageEvent;
}
function dispatch(scope: Scope, event: InboxLiveEvent) {
  if (event.eventType !== "typing") {
    const row = event.eventType === "DELETE" ? event.old : event.new;
    /* DELETE identity is the id alone: the private broadcast carries the full
       old row while WAL may carry only the primary key, so signing the old
       row's fields made the same delete look like two different events and
       it was applied twice. INSERT/UPDATE sign every mutable field (edited_at
       included) so an edit that only touches a field outside the old short
       list is not mistaken for a duplicate echo. */
    const signature = event.eventType === "DELETE"
      ? `DELETE:${row.id}`
      : JSON.stringify([event.eventType, row.id, row.conversation_id, row.sender_id, row.content,
        row.edited_at, row.read_at, row.delivered_at, row.image_viewed_at, row.audio_viewed_at,
        row.image_path, row.audio_path, row.media_url, row.media_kind, row.media_width,
        row.media_height, row.audio_duration_ms, row.audio_mime, row.is_view_once, row.reply_to_id]);
    const key = `${event.eventType}:${row.id}`;
    if (scope.seen.get(key) === signature) return;
    scope.seen.delete(key); scope.seen.set(key, signature);
    while (scope.seen.size > 1000) scope.seen.delete(scope.seen.keys().next().value!);
  }
  for (const listener of scope.listeners) {
    try { listener.event(event); } catch { console.warn("Inbox listener could not apply an event"); }
  }
}
/** Keep a scope through asynchronous channel removal so a fast remount cannot
 * subscribe to a topic whose previous channel is still being removed. */
function notifyReady(target: Scope) {
  if (target.readyTimer) return;
  const wait = Math.max(READY_COALESCE_MS,
    target.lastReadyAt ? target.lastReadyAt + READY_MIN_INTERVAL_MS - Date.now() : 0);
  target.readyTimer = setTimeout(() => {
    target.readyTimer = undefined;
    target.lastReadyAt = Date.now();
    for (const listener of target.listeners) { try { listener.ready?.(); } catch { console.warn("Inbox refresh deferred"); } }
  }, wait);
}
function isJoined(target: Scope, field: Field) {
  return target.joined[field] || target[field]?.state === "joined";
}
/** Remove one channel, holding its field in `repairing` until the leave has
 * cleared the client's topic list, then reconnect whatever is still needed. */
function retireField(owner: string, target: Scope, field: Field) {
  const current = target[field];
  if (!current || target.repairing?.has(field)) return;
  target.repairing ??= new Set(); target.repairing.add(field);
  target[field] = null; target.joined[field] = false;
  const retirement = Promise.resolve(supabase.removeChannel(current)).catch(() => {}).finally(() => {
    target.retiring?.delete(retirement);
    target.repairing?.delete(field);
    if (scopes.get(owner) === target && !target.closing && target.listeners.size) connect(owner, target);
  });
  target.retiring ??= new Set(); target.retiring.add(retirement);
}
function scheduleRecovery(owner: string, target: Scope, field: Field) {
  /* Per-channel attempts/timers: a flapping WAL fallback must not inflate the
     private topic's backoff (or be reset by its success), and vice versa. */
  if (target.retryTimers[field] || target.closing || !target.listeners.size || !isOnline()) return;
  if (field === "fallback" && isJoined(target, "channel")) return;
  const delay = Math.min(10_000, 500 * 2 ** Math.min(target.attempts[field], 5));
  target.attempts[field] += 1;
  target.retryTimers[field] = setTimeout(() => {
    target.retryTimers[field] = undefined;
    void recover(owner, target);
  }, delay);
}
function armFallback(owner: string, target: Scope) {
  if (target.fallback || target.fallbackTimer || target.fallbackNeeded || isJoined(target, "channel")) return;
  target.fallbackTimer = setTimeout(() => {
    target.fallbackTimer = undefined;
    if (target.closing || !target.listeners.size || isJoined(target, "channel")) return;
    target.fallbackNeeded = true;
    connect(owner, target);
  }, FALLBACK_DELAY_MS);
}
function needFallbackNow(owner: string, target: Scope) {
  if (target.fallbackTimer) { clearTimeout(target.fallbackTimer); target.fallbackTimer = undefined; }
  target.fallbackNeeded = true;
  connect(owner, target);
}
async function recover(owner: string, target: Scope, catchUp = false) {
  if (target.closing || !target.listeners.size || !isOnline()) return;
  let repaired = false;
  for (const field of ["channel", "fallback"] as const) {
    const current = target[field];
    if (!current || current.state === "joined" || current.state === "joining" || target.repairing?.has(field)) continue;
    if (field === "fallback" && isJoined(target, "channel")) { retireField(owner, target, field); continue; }
    repaired = true;
    retireField(owner, target, field);
  }
  if (!target.channel && !target.repairing?.has("channel")) repaired = true;
  if (target.fallbackNeeded && !target.fallback && !target.repairing?.has("fallback")) repaired = true;
  supabase.realtime?.connect?.();
  connect(owner, target);
  /* No unconditional ready: a repair announces itself through the SUBSCRIBED
     that follows it. The one exception is a foreground/reconnect catch-up on
     channels that still claim to be joined — a zombie socket never re-fires
     SUBSCRIBED, so this rate-limited ready is the only missed-event sweep. */
  if (catchUp && !repaired && (isJoined(target, "channel") || isJoined(target, "fallback"))) {
    notifyReady(target);
  }
}
function connect(owner: string, target: Scope) {
  if (target.closing || !target.listeners.size) return;
  const joined = (field: Field, channel: RealtimeChannel) => (status: string) => {
    if (target[field] !== channel) return;
    if (status === "SUBSCRIBED") {
      if (target.joined[field]) return;
      target.joined[field] = true;
      target.attempts[field] = 0;
      if (field === "channel") {
        target.fallbackNeeded = false;
        if (target.fallbackTimer) { clearTimeout(target.fallbackTimer); target.fallbackTimer = undefined; }
        if (target.fallback) retireField(owner, target, "fallback");
        notifyReady(target);
      } else if (!isJoined(target, "channel")) {
        notifyReady(target);
      } else {
        retireField(owner, target, "fallback");
      }
    } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
      target.joined[field] = false;
      if (field === "channel") needFallbackNow(owner, target);
      scheduleRecovery(owner, target, field);
    }
  };
  if (!target.channel && !target.repairing?.has("channel")) {
    const channel = supabase.channel(`inbox:${owner}`, { config: { private: true } });
    target.channel = channel;
    for (const operation of ["INSERT", "UPDATE", "DELETE"]) channel.on("broadcast", { event: operation }, (wire: unknown) => {
      if (target.channel !== channel) return;
      const normalized = normalizeMessageEvent(wire, operation); if (normalized) dispatch(target, normalized);
    });
    channel.on("broadcast", { event: "typing" }, ({ payload }: any) => {
      if (target.channel !== channel || typeof payload?.conversation_id !== "string" || typeof payload?.user_id !== "string") return;
      dispatch(target, { eventType: "typing", payload });
    });
    channel.subscribe(joined("channel", channel));
  }
  if (target.fallbackNeeded && !target.fallback && !target.repairing?.has("fallback") && !isJoined(target, "channel")) {
    const fallback = supabase.channel(`inbox-wal:${owner}`); target.fallback = fallback;
    fallback.on("postgres_changes", { event: "*", schema: "public", table: "direct_messages" }, (wire: unknown) => {
      if (target.fallback !== fallback) return;
      const normalized = normalizeMessageEvent(wire); if (normalized) dispatch(target, normalized);
    });
    fallback.subscribe(joined("fallback", fallback));
  }
  armFallback(owner, target);
}
async function disconnect(owner: string, scope: Scope) {
  scope.closeTimer = undefined;
  if (scope.listeners.size || scope.closing) return;
  scope.closing = true;
  for (const field of ["channel", "fallback"] as const) {
    if (scope.retryTimers[field]) clearTimeout(scope.retryTimers[field]);
    scope.retryTimers[field] = undefined;
    scope.joined[field] = false;
  }
  if (scope.readyTimer) clearTimeout(scope.readyTimer);
  scope.readyTimer = undefined;
  if (scope.fallbackTimer) clearTimeout(scope.fallbackTimer);
  scope.fallbackTimer = undefined;
  scope.fallbackNeeded = false;
  const channels = [scope.channel, scope.fallback]; scope.channel = null; scope.fallback = null;
  await Promise.allSettled([...channels.filter((channel): channel is RealtimeChannel => !!channel).map(channel => supabase.removeChannel(channel)), ...(scope.retiring ?? [])]);
  scope.closing = false;
  if (scope.listeners.size) connect(owner, scope);
  else if (scopes.get(owner) === scope) { scopes.delete(owner); scope.seen.clear(); scope.stops?.forEach(stop => stop()); }
}
/** One private account channel (plus a WAL fallback only while the private
 * topic is unproven or failing), shared by the inbox, its typing rows and
 * mounted conversations. `ready` fires on actual (re)joins and rate-limited
 * foreground/reconnect catch-ups — not for late listeners on a healthy scope. */
export function subscribeInboxLive(owner: string, event: Listener["event"], ready?: () => void): () => void {
  if (!owner) return () => {};
  let scope = scopes.get(owner);
  if (!scope) {
    scope = {
      channel: null, fallback: null, listeners: new Set(), seen: new Map(),
      retryTimers: {}, attempts: { channel: 0, fallback: 0 },
      joined: { channel: false, fallback: false }, lastReadyAt: 0,
    };
    scopes.set(owner, scope);
  }
  if (scope.closeTimer) { clearTimeout(scope.closeTimer); scope.closeTimer = undefined; }
  const listener = { event, ready }; scope.listeners.add(listener);
  if (!scope.stops) {
    const target = scope;
    const resume = () => { void recover(owner, target, true); };
    /* Coordinated resume (phase 4): channel repair joins the single
       staggered catch-up pass instead of firing in the resume turn
       alongside sync/badges/session work. */
    scope.stops = [registerResumeTask(`inbox-live:${owner}`, resume)];
  }
  connect(owner, scope);
  const target = scope;
  return () => {
    target.listeners.delete(listener);
    if (!target.listeners.size && !target.closeTimer && !target.closing) target.closeTimer = setTimeout(() => { void disconnect(owner, target); }, 300);
  };
}
/** Only after the server insert acknowledged; never broadcasts uncommitted UI. */
export function publishCommittedMessage(owner: string, message: DirectMessage) {
  const scope = scopes.get(owner); if (scope) dispatch(scope, { eventType: "INSERT", new: message, old: {} });
}
