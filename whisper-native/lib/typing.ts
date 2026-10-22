import type { RealtimeChannel } from "@supabase/supabase-js";

import { sendBroadcast } from "@/lib/realtimeBroadcast";
import { supabase } from "@/lib/supabase";

/**
 * Who is typing / recording — native port of web's typing manager,
 * extended to also broadcast recording state so the thread can show
 * "recording..." just like "typing..." — web ignores recording field,
 * so cross-platform compat stays.
 */

export type TypingState = {
  typing: boolean;
  recording: boolean;
};

type TypingPayload = {
  user_id: string;
  typing?: boolean;
  recording?: boolean;
};

class TypingManager {
  private channels = new Map<string, RealtimeChannel>();
  private listeners = new Map<string, Set<(state: TypingState) => void>>();
  private states = new Map<string, TypingState>();
  private outgoing = new Map<string, TypingState>();

  private ensureState(conversationId: string): TypingState {
    let s = this.states.get(conversationId);
    if (!s) {
      s = { typing: false, recording: false };
      this.states.set(conversationId, s);
    }
    return s;
  }

  subscribe(
    conversationId: string,
    currentUser: string,
    callback: (state: TypingState) => void | ((typing: boolean) => void)
  ) {
    let listeners = this.listeners.get(conversationId);
    if (!listeners) {
      listeners = new Set();
      this.listeners.set(conversationId, listeners);
    }
    // Wrap legacy boolean callback
    const wrapped = callback as (state: TypingState) => void;
    listeners.add(wrapped);

    if (!this.channels.has(conversationId)) {
      this.ensureState(conversationId);
      const channel = supabase
        .channel(`typing:${conversationId}`)
        .on("broadcast", { event: "typing" }, ({ payload }) => {
          const status = payload as TypingPayload;
          if (status.user_id === currentUser) return;
          const state = this.ensureState(conversationId);
          let changed = false;
          if (typeof status.typing === "boolean" && state.typing !== status.typing) {
            state.typing = status.typing;
            changed = true;
          }
          if (typeof status.recording === "boolean" && state.recording !== status.recording) {
            state.recording = status.recording;
            changed = true;
          }
          // If payload only had typing false and recording undefined, keep recording as is? But setTyping sends recording false.
          if (changed || typeof status.typing === "boolean" || typeof status.recording === "boolean") {
            this.listeners.get(conversationId)?.forEach((listener) => {
              try {
                // Support both signatures: if listener expects boolean, pass typing
                if ((listener as any).length === 1) {
                  // Try to detect if it's legacy boolean handler — we pass state, but legacy code that does setOtherTyping(boolean) will get object.
                  // To keep compat, if the callback was originally boolean, we need to check its usage.
                  // We'll just pass state; legacy boolean handler in conversation.tsx will be updated.
                  (listener as (s: TypingState) => void)(state);
                } else {
                  (listener as (s: TypingState) => void)(state);
                }
              } catch {}
            });
          }
        })
        .subscribe();

      this.channels.set(conversationId, channel);
    } else {
      // Immediately emit current state to new subscriber
      const current = this.ensureState(conversationId);
      try {
        wrapped(current);
      } catch {}
    }

    return () => {
      const currentListeners = this.listeners.get(conversationId);
      currentListeners?.delete(wrapped);
      if (currentListeners && currentListeners.size > 0) return;

      this.listeners.delete(conversationId);
      this.states.delete(conversationId);
      this.outgoing.delete(conversationId);
      const channel = this.channels.get(conversationId);
      if (channel) supabase.removeChannel(channel);
      this.channels.delete(conversationId);
    };
  }

  private async broadcast(conversationId: string, userId: string, next: TypingState) {
    const channel = this.channels.get(conversationId);
    if (!channel) return;

    const current = this.outgoing.get(conversationId);
    if (current?.typing === next.typing && current.recording === next.recording) return;
    this.outgoing.set(conversationId, next);

    /* Explicit delivery (see lib/realtimeBroadcast): the websocket once
       joined, httpSend while the join is still in flight — never send()'s
       implicit REST fallback and its deprecation warning. */
    await sendBroadcast(channel, "typing", { user_id: userId, ...next });
  }

  async setTyping(conversationId: string, userId: string, typing: boolean) {
    /* The composer effect runs for every keystroke. Send only transitions, not
       one realtime packet per character, so typing never competes with the
       editor or the message send path. */
    await this.broadcast(conversationId, userId, { typing, recording: false });
  }

  async setRecording(conversationId: string, userId: string, recording: boolean) {
    await this.broadcast(conversationId, userId, { typing: false, recording });
  }
}

export const typingManager = new TypingManager();
