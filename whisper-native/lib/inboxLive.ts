import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import type { DirectMessage } from "./types";

export type MessageEvent = { eventType: "INSERT" | "UPDATE" | "DELETE"; new: Partial<DirectMessage>; old: Partial<DirectMessage> };
export type InboxLiveEvent = MessageEvent | { eventType: "typing"; payload: { conversation_id: string; user_id: string; typing: boolean; recording: boolean; sent_at?: number } };
type Listener = { event: (event: InboxLiveEvent) => void; ready?: () => void };
type Scope = { channel: RealtimeChannel | null; fallback: RealtimeChannel | null; closing?: boolean; closeTimer?: ReturnType<typeof setTimeout>; listeners: Set<Listener>; seen: Set<string>; readyTimer?: ReturnType<typeof setTimeout> };
const scopes = new Map<string, Scope>();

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
    const signature = JSON.stringify([event.eventType, row.id, row.content, row.read_at, row.delivered_at,
      row.image_viewed_at, row.audio_viewed_at, row.image_path, row.audio_path, row.media_url]);
    if (scope.seen.has(signature)) return;
    scope.seen.add(signature);
    while (scope.seen.size > 1000) scope.seen.delete(scope.seen.values().next().value!);
  }
  for (const listener of scope.listeners) {
    try { listener.event(event); } catch { console.warn("Inbox listener could not apply an event"); }
  }
}
/** Keep a scope through asynchronous channel removal so a fast remount cannot
 * subscribe to a topic whose previous channel is still being removed. */
function connect(owner: string, target: Scope) {
  if (target.closing || target.channel || !target.listeners.size) return;
  const channel = supabase.channel(`inbox:${owner}`, { config: { private: true } });
  const fallback = supabase.channel(`inbox-wal:${owner}`);
  target.channel = channel; target.fallback = fallback;
  for (const operation of ["INSERT", "UPDATE", "DELETE"]) channel.on("broadcast", { event: operation }, (wire: unknown) => {
    if (target.channel !== channel) return;
    const normalized = normalizeMessageEvent(wire, operation); if (normalized) dispatch(target, normalized);
  });
  channel.on("broadcast", { event: "typing" }, ({ payload }: any) => {
    if (target.channel !== channel || typeof payload?.conversation_id !== "string" || typeof payload?.user_id !== "string") return;
    dispatch(target, { eventType: "typing", payload });
  });
  fallback.on("postgres_changes", { event: "*", schema: "public", table: "direct_messages" }, (wire: unknown) => {
    if (target.fallback !== fallback) return;
    const normalized = normalizeMessageEvent(wire); if (normalized) dispatch(target, normalized);
  });
  const joined = (status: string) => {
    if (status !== "SUBSCRIBED" || target.channel !== channel) return;
    if (target.readyTimer) clearTimeout(target.readyTimer);
    target.readyTimer = setTimeout(() => {
      target.readyTimer = undefined;
      for (const listener of target.listeners) { try { listener.ready?.(); } catch { console.warn("Inbox refresh deferred"); } }
    }, 100);
  };
  channel.subscribe(joined); fallback.subscribe(joined);
}
async function disconnect(owner: string, scope: Scope) {
  scope.closeTimer = undefined;
  if (scope.listeners.size || scope.closing) return;
  scope.closing = true;
  if (scope.readyTimer) clearTimeout(scope.readyTimer);
  scope.readyTimer = undefined;
  const channels = [scope.channel, scope.fallback]; scope.channel = null; scope.fallback = null;
  await Promise.allSettled(channels.filter((channel): channel is RealtimeChannel => !!channel).map(channel => supabase.removeChannel(channel)));
  scope.closing = false;
  if (scope.listeners.size) connect(owner, scope);
  else if (scopes.get(owner) === scope) { scopes.delete(owner); scope.seen.clear(); }
}
/** One private account channel plus an independent WAL deploy fallback, shared
 * by the inbox, its typing rows and mounted conversations. */
export function subscribeInboxLive(owner: string, event: Listener["event"], ready?: () => void): () => void {
  if (!owner) return () => {};
  let scope = scopes.get(owner);
  if (!scope) { scope = { channel: null, fallback: null, listeners: new Set(), seen: new Set() }; scopes.set(owner, scope); }
  if (scope.closeTimer) { clearTimeout(scope.closeTimer); scope.closeTimer = undefined; }
  const listener = { event, ready }; scope.listeners.add(listener);
  connect(owner, scope);
  if (scope.channel?.state === "joined" || scope.fallback?.state === "joined") ready?.();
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
