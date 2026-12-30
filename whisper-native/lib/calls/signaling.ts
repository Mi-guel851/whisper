import type { RealtimeChannel } from "@supabase/supabase-js";

import { sendBroadcast } from "@/lib/realtimeBroadcast";
import { supabase } from "@/lib/supabase";

/**
 * Call signaling: offer/answer/ICE/end/busy/decline over a dedicated
 * Supabase Realtime broadcast channel per conversation.
 *
 * A verbatim port of the web app's `lib/calls/signaling.ts` — the same topic
 * (`whisper-call:<conversationId>`), the same event name, the same payload
 * shapes — because a native caller is talking to a web callee through this
 * channel and either side changing the dialect hangs the call.
 *
 * WHY BROADCAST (the web module's reasoning, kept)
 *
 * Signaling payloads are tiny, fast, and not rows at all — an SDP offer is a
 * 1-2KB blob with no table to live in, and the round trip it tolerates is
 * tens of milliseconds, not a write-commit. The media itself (the Opus
 * audio) never comes close to this channel — it flows device-to-device over
 * WebRTC.
 */

export type CallSignalEvent = "offer" | "answer" | "ice" | "end" | "busy" | "decline" | "ringing";

export type CallSignalPayload = {
  /** SDP for offer/answer. */
  sdp?: string;
  /**
   * The server-generated identity of the call this signal belongs to
   * (`call_logs.call_id`, minted by `start_call_log`). Carried on the FIRST
   * offer so the callee can finalize that exact row; absent from legacy
   * callers, which just means the callee skips the end_call_log call.
   */
  callId?: string;
  /** ICE candidate for "ice" signals. */
  candidate?: { candidate?: string; sdpMid?: string | null; sdpMLineIndex?: number | null };
  /** Present on an "offer" that is a renegotiation (ICE restart), not the first. */
  restart?: boolean;
  /** A decline-shaped verdict can distinguish a permission/transport failure. */
  outcome?: "failed" | "declined" | "busy";
};

export type CallSignal = {
  event: CallSignalEvent;
  user_id: string;
  /** The web sends an explicit `null` for "no payload" — the wire keeps that. */
  payload?: CallSignalPayload | null;
};

class CallSignaling {
  private channels = new Map<string, RealtimeChannel>();
  private listeners = new Map<string, Set<(signal: CallSignal) => void>>();
  /**
   * Topics whose live channel carries the broadcast handler.
   *
   * `broadcast()` deliberately creates a channel when nobody is listening yet
   * ("if the callee never subscribes, the call simply goes missed"). That
   * channel has no `.on(...)` on it, and reusing it for a later `subscribe()`
   * would leave the client deaf: the listeners map would fill, but no signal
   * would ever reach it. So a stored channel without a handler is replaced
   * rather than reused — signaling must never be silently one-way.
   */
  private listening = new Set<string>();

  subscribe(conversationId: string, currentUser: string, callback: (signal: CallSignal) => void) {
    let listeners = this.listeners.get(conversationId);
    if (!listeners) {
      listeners = new Set();
      this.listeners.set(conversationId, listeners);
    }
    listeners.add(callback);

    const orphan = this.channels.get(conversationId);
    if (orphan && !this.listening.has(conversationId)) {
      supabase.removeChannel(orphan);
      this.channels.delete(conversationId);
    }

    if (!this.channels.has(conversationId)) {
      /* private: true — without it the channel joins as a public topic and
         the realtime.messages participant policy (migration
         202609100006_call_lifecycle) never applies: anyone who learns a
         conversation id could listen to or inject offer/answer/end signals.
         Both creation sites must agree, or broadcast() would mint a public
         channel that subscribe() then reuses. */
      const channel = supabase
        .channel(`whisper-call:${conversationId}`, { config: { private: true } })
        .on("broadcast", { event: "call-signal" }, ({ payload }) => {
          const signal = payload as CallSignal;
          /* Broadcast does not echo to the sender, but the guard costs
             nothing: a self-signal is always a bug in the sending code. */
          if (!signal || signal.user_id === currentUser) return;
          this.listeners.get(conversationId)?.forEach((listener) => listener(signal));
        })
        .subscribe();

      this.channels.set(conversationId, channel);
      this.listening.add(conversationId);
    }

    return () => {
      const currentListeners = this.listeners.get(conversationId);
      currentListeners?.delete(callback);
      if (currentListeners && currentListeners.size > 0) return;

      this.listeners.delete(conversationId);
      const channel = this.channels.get(conversationId);
      if (channel) supabase.removeChannel(channel);
      this.channels.delete(conversationId);
      this.listening.delete(conversationId);
    };
  }

  async broadcast(conversationId: string, signal: CallSignal) {
    let channel = this.channels.get(conversationId);
    if (!channel) {
      /* A broadcast with no listeners yet creates the channel anyway: if the
         callee never subscribes, the call simply goes missed — the same
         outcome as any unanswered phone call. */
      channel = supabase.channel(`whisper-call:${conversationId}`, { config: { private: true } }).subscribe();
      this.channels.set(conversationId, channel);
    }

    /* Explicit delivery (see lib/realtimeBroadcast): a first offer rides
       REST via httpSend because this channel was created a moment ago and
       has not joined; once joined, signals take the websocket. The old
       code called send() unconditionally and let realtime-js fall back
       to REST with a deprecation warning per signal. */
    await sendBroadcast(channel, "call-signal", { ...signal });
  }
}

export const callSignaling = new CallSignaling();

