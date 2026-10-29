import AsyncStorage from "@react-native-async-storage/async-storage";

import type { IncomingRing } from "./callSession";

/**
 * How a push tap becomes a ring on screen.
 *
 * The web app solves this with a CustomEvent (`INCOMING_CALL_EVENT`) plus a
 * sessionStorage stash (`PENDING_CALL_KEY`) for the tap that cold-started the
 * page. React Native has no window events and no sessionStorage, so this is
 * the same two mechanisms on the platform's own primitives:
 *
 *   - an in-memory emitter, for a tap while the app is alive (foreground or
 *     background — the JS is running either way);
 *   - an AsyncStorage stash, for a tap that launched the app from a killed
 *     state: the tap handler writes it before anything is mounted, and the
 *     call provider reads (and clears) it once it is.
 *
 * The native provider rejects a pending ring outside its 30-second window;
 * the server's independent stale-call backstop may take longer.
 */

export const PENDING_RING_KEY = "whisper:pending-call";

export type PushRing = {
  conversationId: string;
  callerId: string;
  callId: string | null;
  callerName: string | null;
  callerAvatar: string | null;
};

/**
 * What the user did on the notification, if anything.
 *
 * The shade's Answer / Decline buttons are the third way into a call beside
 * tapping the banner and opening the app: they resolve the decision before any
 * UI exists. `"accept"` means the ring must be shown AND answered; `"decline"`
 * means it must be shown and immediately refused (the provider's own decline
 * path writes the call log, so the server still sees a decline rather than a
 * miss).
 */
export type RingIntent = "accept" | "decline";

const listeners = new Set<(ring: PushRing, intent: RingIntent | null) => void>();

// Serialize this key's writes and reads. A cold-start tap may be stashed while
// the provider is mounting; its read must not race ahead of the pending write.
let storageQueue: Promise<void> = Promise.resolve();
function inStorageOrder<T>(task: () => Promise<T>): Promise<T> {
  const result = storageQueue.then(task, task);
  storageQueue = result.then(() => undefined, () => undefined);
  return result;
}

/** Returns whether a mounted provider received the tap. */
export function emitIncomingCallRing(ring: PushRing, intent: RingIntent | null = null): boolean {
  const current = [...listeners];
  for (const listener of current) listener(ring, intent);
  return current.length > 0;
}

export function subscribeIncomingCallRings(
  listener: (ring: PushRing, intent: RingIntent | null) => void
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Written only when a tap arrives before a signed-in provider is listening. */
export function stashPendingRing(ring: PushRing, intent: RingIntent | null = null, ownerId?: string): Promise<void> {
  // Capture the tap time now, not after a delayed storage write.
  const raw = JSON.stringify({ ...ring, intent, ownerId, at: Date.now() });
  return inStorageOrder(async () => {
    try {
      await AsyncStorage.setItem(PENDING_RING_KEY, raw);
    } catch {
      /* The realtime row query is the fallback if storage is unavailable. */
    }
  });
}

type TakeOptions = {
  /** The pending tap belongs only to the account that received it. */
  ownerId?: string;
  /** A provider can unmount or change accounts while storage is in flight. */
  canConsume?: () => boolean;
};

/** Read and clear once. The provider checks the ring's age before displaying it. */
export function takePendingRing(options: TakeOptions = {}): Promise<(PushRing & { at: number; intent: RingIntent | null }) | null> {
  return inStorageOrder(async () => {
    try {
      const raw = await AsyncStorage.getItem(PENDING_RING_KEY);
      if (!raw || options.canConsume?.() === false) return null;
      await AsyncStorage.removeItem(PENDING_RING_KEY);
      if (options.canConsume?.() === false) {
        // Removal can itself be asynchronous. Restore within the serialized
        // operation so a replacement provider can claim the original tap.
        await AsyncStorage.setItem(PENDING_RING_KEY, raw);
        return null;
      }
      const parsed = JSON.parse(raw) as Partial<PushRing> & { at?: number; intent?: RingIntent; ownerId?: string };
      if (
        !parsed ||
        typeof parsed.conversationId !== "string" ||
        typeof parsed.callerId !== "string" ||
        typeof parsed.at !== "number" ||
        (options.ownerId && parsed.ownerId !== options.ownerId)
      ) {
        // Ownerless legacy stashes expire within the old call window; the
        // server row lookup is the safe fallback instead of replaying them on
        // a potentially different account.
        return null;
      }
      return {
        conversationId: parsed.conversationId,
        callerId: parsed.callerId,
        callId: typeof parsed.callId === "string" ? parsed.callId : null,
        callerName: typeof parsed.callerName === "string" ? parsed.callerName : null,
        callerAvatar: typeof parsed.callerAvatar === "string" ? parsed.callerAvatar : null,
        at: parsed.at,
        intent: parsed.intent === "accept" || parsed.intent === "decline" ? parsed.intent : null,
      };
    } catch {
      return null;
    }
  });
}

/** The ring payload a push's data blob carries, when it is a call push. */
export function ringFromPushData(data: Record<string, unknown>): PushRing | null {
  const type = typeof data.type === "string" ? data.type : typeof data.route === "string" ? data.route : "";
  if (type !== "call") return null;
  const conversationId =
    typeof data.conversationId === "string"
      ? data.conversationId
      : typeof data.conversation_id === "string"
        ? data.conversation_id
        : null;
  const callerId = typeof data.callerId === "string" ? data.callerId : typeof data.caller_id === "string" ? data.caller_id : null;
  if (!conversationId || !callerId) return null;
  return {
    conversationId,
    callerId,
    callId: typeof data.callId === "string" ? data.callId : typeof data.call_id === "string" ? data.call_id : null,
    callerName: typeof data.callerName === "string" ? data.callerName : typeof data.caller_name === "string" ? data.caller_name : null,
    callerAvatar: typeof data.callerAvatar === "string" ? data.callerAvatar : typeof data.caller_avatar === "string" ? data.caller_avatar : null,
  };
}

export type { IncomingRing };
