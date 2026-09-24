import type { RealtimeChannel } from "@supabase/supabase-js";

import { supabase } from "@/lib/supabase";

/**
 * Who is typing — the native port of the web app's `lib/realtime/typing.ts`,
 * kept decision for decision:
 *
 *   - the topic is `typing:<conversationId>`,
 *   - typing is a broadcast, not a presence track (broadcast tolerate both
 *     half-joins and the client never having to multiplex a third identity),
 *   - a singleton manager owns one channel per open conversation, with the
 *     same refcounted subscribe/unsubscribe shape as the call signaling
 *     manager beside it.
 *
 * The topic and event name cannot change here alone: a native sender is
 * typing to a web reader through this channel, and cross-platform parity is
 * the whole point of the module.
 */

type TypingPayload = {
  user_id: string;
  typing: boolean;
};

class TypingManager {
  private channels = new Map<string, RealtimeChannel>();
  private listeners = new Map<string, Set<(typing: boolean) => void>>();

  subscribe(conversationId: string, currentUser: string, callback: (typing: boolean) => void) {
    let listeners = this.listeners.get(conversationId);
    if (!listeners) {
      listeners = new Set();
      this.listeners.set(conversationId, listeners);
    }
    listeners.add(callback);

    if (!this.channels.has(conversationId)) {
      const channel = supabase
        .channel(`typing:${conversationId}`)
        .on("broadcast", { event: "typing" }, ({ payload }) => {
          const status = payload as TypingPayload;
          if (status.user_id === currentUser) return;
          this.listeners.get(conversationId)?.forEach((listener) => listener(status.typing));
        })
        .subscribe();

      this.channels.set(conversationId, channel);
    }

    return () => {
      const currentListeners = this.listeners.get(conversationId);
      currentListeners?.delete(callback);
      if (currentListeners && currentListeners.size > 0) return;

      this.listeners.delete(conversationId);
      const channel = this.channels.get(conversationId);
      if (channel) supabase.removeChannel(channel);
      this.channels.delete(conversationId);
    };
  }

  async setTyping(conversationId: string, userId: string, typing: boolean) {
    const channel = this.channels.get(conversationId);
    if (!channel) return;

    await channel.send({
      type: "broadcast",
      event: "typing",
      payload: { user_id: userId, typing },
    });
  }
}

export const typingManager = new TypingManager();
