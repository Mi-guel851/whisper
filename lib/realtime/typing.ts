const AppState = {
  get currentState() { return typeof document === "undefined" || document.visibilityState === "visible" ? "active" : "background"; },
  addEventListener(_event: string, callback: (state: string) => void) {
    if (typeof document === "undefined") return;
    document.addEventListener("visibilitychange", () => callback(AppState.currentState));
  },
};
import { subscribeInboxLive } from "./typingInbox";
import { supabase } from "@/lib/supabase/client";
const isOnline = () => typeof navigator === "undefined" || navigator.onLine !== false;

export type TypingState = { typing: boolean; recording: boolean };
const IDLE: TypingState = Object.freeze({ typing: false, recording: false });
const EXPIRE_MS = 6500;
const HEARTBEAT_MS = 2500;
type Outgoing = { state: TypingState; attemptedAt: number; busy: boolean; timer?: ReturnType<typeof setTimeout> };

class TypingManager {
  private listeners = new Map<string, Set<(state: TypingState) => void>>();
  private states = new Map<string, TypingState>();
  private stamps = new Map<string, number>();
  private expiry = new Map<string, ReturnType<typeof setTimeout>>();
  private receivers = new Map<string, () => void>();
  private outgoing = new Map<string, Outgoing>();
  private key(owner: string, conversation: string) { return `${owner}:${conversation}`; }
  constructor() {
    AppState.addEventListener("change", state => {
      if (state === "active") return;
      for (const [key, value] of this.outgoing) {
        if (value.timer) clearTimeout(value.timer);
        const split = key.indexOf(":");
        if (value.state.typing || value.state.recording) void this.broadcast(key.slice(split + 1), key.slice(0, split), IDLE);
      }
      for (const key of this.states.keys()) this.setState(key, IDLE);
    });
  }
  private setState(key: string, state: TypingState) {
    const old = this.states.get(key) ?? IDLE;
    if (old.typing === state.typing && old.recording === state.recording) return;
    this.states.set(key, state);
    for (const listener of this.listeners.get(key) ?? []) listener(state);
  }
  subscribe(conversationId: string, owner: string, callback: (typing: boolean) => void) {
    return this.subscribeState(conversationId, owner, state => callback(state.typing || state.recording));
  }
  private subscribeState(conversationId: string, owner: string, callback: (state: TypingState) => void) {
    if (!owner || !conversationId) { callback(IDLE); return () => {}; }
    const key = this.key(owner, conversationId);
    const listeners = this.listeners.get(key) ?? new Set(); listeners.add(callback); this.listeners.set(key, listeners);
    callback(this.states.get(key) ?? IDLE);
    if (!this.receivers.has(owner)) this.receivers.set(owner, subscribeInboxLive(owner, event => {
      if (event.eventType !== "typing") return;
      const payload = event.payload;
      if (payload.user_id === owner) return;
      const key = this.key(owner, payload.conversation_id);
      if (!this.listeners.has(key)) return;
      const stamp = Number(payload.sent_at) || 0;
      if (stamp && stamp < (this.stamps.get(key) ?? 0)) return;
      if (stamp) this.stamps.set(key, stamp);
      const pending = this.expiry.get(key); if (pending) clearTimeout(pending);
      this.setState(key, { recording: payload.recording === true, typing: payload.typing === true && !payload.recording });
      this.expiry.set(key, setTimeout(() => { this.expiry.delete(key); this.setState(key, IDLE); }, EXPIRE_MS));
    }));
    return () => {
      listeners.delete(callback);
      if (listeners.size) return;
      this.listeners.delete(key); this.states.delete(key); this.stamps.delete(key);
      const pending = this.expiry.get(key); if (pending) clearTimeout(pending); this.expiry.delete(key);
      if (![...this.listeners.keys()].some(candidate => candidate.startsWith(`${owner}:`))) {
        this.receivers.get(owner)?.(); this.receivers.delete(owner);
      }
    };
  }
  private async broadcast(conversationId: string, owner: string, requested: TypingState): Promise<void> {
    if (!owner || !conversationId) return;
    const key = this.key(owner, conversationId);
    const next = AppState.currentState === "active" ? requested : IDLE;
    const previous = this.outgoing.get(key);
    const same = previous?.state.typing === next.typing && previous.state.recording === next.recording;
    if (previous?.busy) {
      // Preserve a stop or newer state while the previous packet is in flight.
      previous.state = next; return;
    }
    if (same && Date.now() - previous!.attemptedAt < HEARTBEAT_MS) return;
    if (previous?.timer) clearTimeout(previous.timer);
    const outgoing: Outgoing = { state: next, attemptedAt: Date.now(), busy: true };
    this.outgoing.set(key, outgoing);
    try {
      if (isOnline()) await supabase.rpc("set_whisper_typing", { p_conversation_id: conversationId, p_typing: next.typing, p_recording: next.recording });
    } catch { /* Presence is ephemeral; heartbeat retries while actively composing. */ }
    finally {
      outgoing.busy = false;
      if (this.outgoing.get(key) !== outgoing) return;
      const desired = outgoing.state;
      if (desired.typing !== next.typing || desired.recording !== next.recording) {
        outgoing.attemptedAt = 0; void this.broadcast(conversationId, owner, desired);
      } else if ((next.typing || next.recording) && AppState.currentState === "active") {
        outgoing.timer = setTimeout(() => void this.broadcast(conversationId, owner, outgoing.state), HEARTBEAT_MS);
      } else this.outgoing.delete(key);
    }
  }
  clearOwner(owner: string | null) {
    for (const [id, stop] of this.receivers) if (!owner || id === owner) { stop(); this.receivers.delete(id); }
    for (const [key, value] of this.outgoing) if (!owner || key.startsWith(`${owner}:`)) {
      if (value.timer) clearTimeout(value.timer); this.outgoing.delete(key);
    }
    for (const key of this.states.keys()) if (!owner || key.startsWith(`${owner}:`)) {
      this.setState(key, IDLE); const pending = this.expiry.get(key); if (pending) clearTimeout(pending);
      this.expiry.delete(key); this.stamps.delete(key);
    }
  }
  setTyping(conversationId: string, owner: string, typing: boolean) { const recording = this.outgoing.get(this.key(owner, conversationId))?.state.recording ?? false; return this.broadcast(conversationId, owner, { typing: typing && !recording, recording }); }
  setRecording(conversationId: string, owner: string, recording: boolean) { const typing = !recording && (this.outgoing.get(this.key(owner, conversationId))?.state.typing ?? false); return this.broadcast(conversationId, owner, { typing, recording }); }
}
export const typingManager = new TypingManager();
