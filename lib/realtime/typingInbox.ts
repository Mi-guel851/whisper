import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase/client";

export type TypingEvent = { eventType: "typing"; payload: { conversation_id: string; user_id: string; typing: boolean; recording: boolean; sent_at?: number } };
type Scope = { channel: RealtimeChannel | null; listeners: Set<(event: TypingEvent) => void>; closing: boolean; retry?: ReturnType<typeof setTimeout>; stops: Array<() => void>; attempts: number };
const scopes = new Map<string, Scope>();

/** Shares the authenticated, server-authored account topic used by native. */
function connect(owner: string, scope: Scope) {
  if (scope.channel || scope.closing || !scope.listeners.size) return;
  const channel = supabase.channel(`inbox:${owner}`, { config: { private: true } }); scope.channel = channel;
  channel.on("broadcast", { event: "typing" }, ({ payload }) => {
    if (scope.channel !== channel || typeof payload?.user_id !== "string" || typeof payload?.conversation_id !== "string") return;
    for (const listener of scope.listeners) listener({ eventType: "typing", payload });
  }).subscribe(status => {
    if (scope.channel !== channel) return;
    if (status === "SUBSCRIBED") scope.attempts = 0;
    else if (["CHANNEL_ERROR", "CLOSED", "TIMED_OUT"].includes(status) && !scope.retry) {
      scope.retry = setTimeout(() => { scope.retry = undefined; void repair(owner, scope); }, Math.min(10_000, 500 * 2 ** Math.min(scope.attempts++, 5)));
    }
  });
}
async function repair(owner: string, scope: Scope) {
  if (scope.closing || !scope.listeners.size || scope.channel?.state === "joined" || scope.channel?.state === "joining") return;
  const old = scope.channel; scope.channel = null; scope.closing = true;
  try { if (old) await supabase.removeChannel(old); } catch {} finally {
    scope.closing = false;
    if (scopes.get(owner) === scope) {
      if (scope.listeners.size) connect(owner, scope);
      else scopes.delete(owner);
    }
  }
}
export function subscribeInboxLive(owner: string, callback: (event: TypingEvent) => void) {
  let scope = scopes.get(owner);
  if (!scope) {
    scope = { channel: null, listeners: new Set(), closing: false, stops: [], attempts: 0 }; scopes.set(owner, scope);
  }
  if (!scope.stops.length && typeof window !== "undefined") {
      const target = scope;
      const resume = () => { if (document.visibilityState === "visible") void repair(owner, target); };
      window.addEventListener("online", resume); document.addEventListener("visibilitychange", resume);
      scope.stops.push(() => { window.removeEventListener("online", resume); document.removeEventListener("visibilitychange", resume); });
  }
  scope.listeners.add(callback); connect(owner, scope); const target = scope;
  return () => {
    target.listeners.delete(callback);
    if (target.listeners.size) return;
    if (target.retry) clearTimeout(target.retry);
    target.retry = undefined;
    target.stops.forEach(stop => stop()); target.stops = [];
    // A repair may already be removing this topic. Let that removal finish;
    // starting another cleanup would permit a premature same-topic rejoin.
    if (target.closing) return;
    const old = target.channel; target.channel = null; target.closing = true;
    void Promise.resolve(old ? supabase.removeChannel(old) : undefined).catch(() => {}).finally(() => {
      target.closing = false;
      if (target.listeners.size) connect(owner, target);
      else if (scopes.get(owner) === target) scopes.delete(owner);
    });
  };
}
