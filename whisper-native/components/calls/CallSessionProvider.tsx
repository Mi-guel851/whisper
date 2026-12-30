import { borderlessPopupStyle } from "@/lib/popupChrome";
import { MotionPresence } from "@/components/SpringModal";
import { router, usePathname } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { AppState, BackHandler, Platform, StyleSheet, View } from "react-native";
import { SpringModal as Modal } from "@/components/SpringModal";

import { subscriptionTopic } from "@/lib/realtime";
import { supabase } from "@/lib/supabase";
import { callSession } from "@/lib/calls/callSession";
import {
  subscribeIncomingCallRings,
  takePendingRing,
} from "@/lib/calls/pendingRing";
import { generatedAvatarUrl, useAnonName } from "@/lib/identity";
import { useSession } from "@/lib/session";
import { recordObserveEvent } from "@/lib/observeBridge";
import { useToast } from "@/lib/toast";
import { RTCView, WEBRTC_AVAILABLE } from "@/lib/calls/webrtcStub";
import {
  reportNativeCallState,
  stopCallForeground,
  subscribeCallNotificationActions,
  syncCallForeground,
} from "@/lib/calls/callForeground";
import type { NativeCallState } from "@/lib/calls/callForeground";
import { callStatusCopy } from "@/lib/calls/callStatusCopy";
import { callSurfaceFor, shouldMinimizeOnRouteChange } from "@/lib/calls/callSurfacePolicy";
import { ensureIncomingCallChannel, ensureIncomingCallNotification, wasIncomingCallStopped } from "@/lib/calls/incomingCallChannel";
import { remainingRingMs, RING_WINDOW_MS } from "@/lib/calls/incomingCallChannelCore";
import type { RingIntent } from "@/lib/calls/pendingRing";
import {
  mintCallUUID,
  reportCallAnswered,
  reportCallEnded,
  reportIncomingCall,
  reportOutgoingCall,
  subscribeCallKeepActions,
} from "@/lib/calls/callKeep";

import InCallSheet from "./InCallSheet";
import InCallPill from "./InCallPill";

/**
 * The call, owned by the app rather than by a screen.
 *
 * The native port of the web app's `components/calls/CallSessionProvider.tsx`,
 * mounted once in the root layout next to the other "not a route" providers.
 * Three jobs, the same three the web provider has:
 *
 *   1. FINDS the ring. Three paths converge here: a realtime INSERT on
 *      `public.notifications` typed `call` (the app is open), a cold-start
 *      query of unread `call` rows still inside the 30s window (the app was
 *      opened mid-ring), and a push tap — the in-memory emitter, or the
 *      AsyncStorage stash a killed-state tap left behind. All three hand the
 *      same shape to `callSession`.
 *
 *   2. ENFORCES the overlay on every route, with no exceptions. There is
 *      exactly one overlay and it appears wherever the user is standing.
 *
 *   3. RENDERS the surfaces from the engine's state: the full-screen ring,
 *      the full-screen in-call sheet, or — the moment a call is answered or
 *      minimized — the pill at the top. Mounted at the root, so the pill is
 *      still there after any navigation, and the call behind it is still live.
 */

type CallNotificationRow = {
  id: string;
  created_at: string;
  is_read: boolean;
  type?: string;
  metadata: {
    conversation_id?: string;
    conversationId?: string;
    caller_id?: string;
    call_id?: string;
    callId?: string;
    caller_name?: string;
    callerName?: string;
    caller_avatar?: string;
    callerAvatar?: string;
  } | null;
};

type Ring = {
  conversationId: string;
  callerId: string;
  callId: string | null;
  createdAt: number;
  callerName?: string | null;
  callerAvatar?: string | null;
};

function ringFromRow(row: CallNotificationRow): Ring | null {
  const conversationId = row.metadata?.conversation_id ?? row.metadata?.conversationId;
  const callerId = row.metadata?.caller_id;
  if (!conversationId || !callerId) return null;
  return {
    conversationId,
    callerId,
    callId: row.metadata?.call_id ?? row.metadata?.callId ?? null,
    createdAt: new Date(row.created_at).getTime(),
    callerName: (row.metadata?.caller_name as string) ?? (row.metadata?.callerName as string) ?? null,
    callerAvatar: (row.metadata?.caller_avatar as string) ?? (row.metadata?.callerAvatar as string) ?? null,
  };
}

function isFresh(ring: Ring): boolean {
  return remainingRingMs(ring.createdAt) > 0;
}

/**
 * `RTCView` is deliberately owned by the provider, not the expanded sheet.
 * That keeps the remote audio track attached while the user minimizes the
 * call and navigates through the app; the view is audio-only and effectively
 * invisible, while the sheet/pill remains the visual surface.
 */
function CallAudioBridge({ streamUrl }: { streamUrl: string | null }) {
  // RTCView is a native component. Never attempt to render it in Expo Go (or
  // any client that does not link react-native-webrtc).
  if (!WEBRTC_AVAILABLE || !RTCView || !streamUrl) return null;
  return (
    <RTCView
      streamURL={streamUrl}
      pointerEvents="none"
      style={{ position: "absolute", top: 0, left: 0, width: 1, height: 1, opacity: 0 }}
    />
  );
}

export default function CallSessionProvider() {
  const { userId } = useSession();
  const { showToast } = useToast();
  const currentUserIdRef = useRef(userId);
  currentUserIdRef.current = userId;

  const call = useSyncExternalStore(callSession.subscribe, callSession.getSnapshot);
  const previousObservedStatus = useRef(call.status);
  useEffect(() => {
    const previous = previousObservedStatus.current;
    previousObservedStatus.current = call.status;
    if (previous === call.status) return;
    // Only coarse lifecycle phases. Never include direction, peer, call ID,
    // reason, audio information or duration; React may coalesce transitions.
    if (previous === "idle" && (call.status === "incoming" || call.status === "outgoing")) {
      recordObserveEvent("whisper.call", "setup");
    } else if (call.status === "in_call" && previous !== "reconnecting") {
      recordObserveEvent("whisper.call", "connected");
    } else if (call.status === "idle") {
      recordObserveEvent("whisper.call", "ended");
    }
  }, [call.status]);

  /** The `notifications` row this overlay came from, if any. A DELETE payload
      carries nothing but the primary key, so the id is the only honest key.

      The realtime channel below reads the id through the ref, not the state:
      otherwise every ring transition would re-run the subscription effect,
      and a resubscribe mid-ring is exactly the window where the UPDATE that
      retires the ring gets missed — the ring would never stand down. */
  const ringRowIdRef = useRef<string | null>(null);
  const ringRowCallRef = useRef<{ conversationId: string; callId: string | null } | null>(null);

  /* THE OS IDENTITY OF THE CALL ON SCREEN — 2026-10-30.
     One UUID per call, minted the first time the ring is reported and reused
     for that call's whole life, so answered/ended always name the call the OS
     is showing. `callUUIDKeyRef` is what makes it one-per-call: `showRing`
     runs again for the same ring on every re-delivery (realtime INSERT, the
     cold-start sweep, a push), and a fresh UUID per delivery would stack
     duplicate calls in Telecom and CallKit. Cleared with the UUID on the way
     back to idle. */
  const callUUIDRef = useRef<string | null>(null);
  const callUUIDKeyRef = useRef<string | null>(null);
  // Realtime retirement can race a slow call_logs verification. Invalidate
  // both row and push attempts so neither can reopen the retired ring.
  const ringInvalidationRef = useRef(0);
  const setRingRowState = useCallback((id: string | null) => {
    ringRowIdRef.current = id;
    if (!id) ringRowCallRef.current = null;
  }, []);

  const peerId = call.peerId;
  const fallbackName = useAnonName(peerId);
  const name = useMemo(
    () => call.peerName?.trim() || (peerId ? fallbackName || "Anonymous Friend" : "Anonymous Friend"),
    [call.peerName, fallbackName, peerId]
  );
  const avatarUrl = call.peerAvatar || generatedAvatarUrl(peerId ?? "ghost");

  /* ---------------------------------------------------------------- */
  /* Notices: the engine has no UI, so its sentences arrive here.      */
  /* ---------------------------------------------------------------- */
  useEffect(() => callSession.onNotice((message) => showToast(message, { variant: "subtle" })), [showToast]);

  /* ---------------------------------------------------------------- */
  /* Identity                                                          */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    callSession.setIdentity(userId);
  }, [userId]);

  /* ---------------------------------------------------------------- */
  /* Rings, from all paths                                             */
  /* ---------------------------------------------------------------- */
  const showRing = useCallback(
    async (ring: Ring, rowId: string | null, explicitAction = false): Promise<boolean> => {
      if (!isFresh(ring) || (!explicitAction && await wasIncomingCallStopped(ring.callId))) return false;
      const version = ringInvalidationRef.current;
      const before = callSession.getSnapshot();
      const tracked = ringRowCallRef.current;
      const sameTrackedCall = tracked?.conversationId === ring.conversationId &&
        (!ring.callId || !tracked.callId || tracked.callId === ring.callId);
      const sameCurrentCall = before.status === "incoming" && before.conversationId === ring.conversationId &&
        (!ring.callId || !before.callId || before.callId === ring.callId);
      if (rowId && (before.status === "idle" || sameCurrentCall)) {
        setRingRowState(rowId);
        ringRowCallRef.current = { conversationId: ring.conversationId, callId: ring.callId };
      } else if (!rowId && !sameTrackedCall && !sameCurrentCall) {
        setRingRowState(null);
      }
      try {
        const started = await callSession.beginIncomingRing({ ...ring, rowId });
        const current = callSession.getSnapshot();
        const sameCall = current.status === "incoming" &&
          current.conversationId === ring.conversationId &&
          (!ring.callId || !current.callId || current.callId === ring.callId);
        if (version !== ringInvalidationRef.current) {
          if (started && sameCall && ring.callId) callSession.cancelRing(ring.callId);
          return false;
        }
        if (started && sameCall && rowId) {
          // Competing lookups can finish out of order; track the row of the
          // ring that actually won, not the last lookup that happened to start.
          setRingRowState(rowId);
          ringRowCallRef.current = { conversationId: ring.conversationId, callId: ring.callId };
        } else if (!started && rowId && ringRowIdRef.current === rowId) setRingRowState(null);

        /* TELL THE OS THERE IS A CALL — ONCE PER CALL.
           Reported only for a ring that actually started and is still the
           live one, and only the first time this call is seen: the same ring
           is delivered again by the cold-start sweep, by a re-subscribed
           realtime channel and by a retried push, and each delivery reusing
           the minted UUID is what keeps Telecom/CallKit showing one call
           instead of a stack of them. */
        if (started && sameCall) {
          const key = `${ring.conversationId}:${ring.callId ?? ""}`;
          if (callUUIDKeyRef.current !== key || !callUUIDRef.current) {
            const uuid = mintCallUUID();
            callUUIDRef.current = uuid;
            callUUIDKeyRef.current = key;
            /* WHAT THE LOCK SCREEN SAYS.
               `handle` is the line the OS prints under the name — on Android
               it is literally the "number" — so it must be a name, never an
               identifier. A conversation id would surface as a raw UUID; the
               caller's name is what a phone call shows, and "Whisper User"
               is the honest fallback when the ring carried none.

               `displayName` prefers the same name and falls back to the peer
               name already on the session (a real name, not an id). */
            const callerName = ring.callerName?.trim() || "Whisper User";
            const displayName =
              ring.callerName?.trim() ||
              callSession.getSnapshot().peerName?.trim() ||
              "Whisper User";
            reportIncomingCall(uuid, callerName, displayName);
          }
          void ensureIncomingCallNotification({
            callId: ring.callId,
            conversationId: ring.conversationId,
            callerName: ring.callerName?.trim() || "Whisper User",
            startedAt: ring.createdAt,
            isCurrent: () => {
              const now = callSession.getSnapshot();
              return version === ringInvalidationRef.current && now.status === "incoming" &&
                now.conversationId === ring.conversationId && now.callId === ring.callId;
            },
          });
        }
        return started;
      } catch {
        if (rowId && ringRowIdRef.current === rowId) setRingRowState(null);
        return false;
      }
    },
    [setRingRowState]
  );

  const showRingWithIntent = useCallback(async (ring: Ring, intent: RingIntent | null) => {
    // A live ring was already checked against call_logs and has its signaling
    // subscription. Do not put a notification Answer behind a second network
    // lookup: on Android the caller is retransmitting its offer while this
    // action is being handled, and the extra round trip can push acceptance
    // past the caller's ring deadline on a slow/resuming device. A cold-start
    // action still goes through showRing's server verification before it can be
    // accepted.
    const before = callSession.getSnapshot();
    const sameLiveRing = before.status === "incoming" &&
      before.conversationId === ring.conversationId &&
      (!ring.callId || !before.callId || before.callId === ring.callId);
    if (!sameLiveRing && !(await showRing(ring, null, Boolean(intent)))) return;
    if (!intent) return;

    const current = callSession.getSnapshot();
    if (
      current.status !== "incoming" || current.conversationId !== ring.conversationId ||
      (ring.callId && current.callId && current.callId !== ring.callId)
    ) return;
    if (intent === "accept") acceptRef.current();
    else declineRef.current();
  }, [showRing]);

  /** The cold-start query: unread `call` rows still inside the ring window. */
  const loadPending = useCallback(async () => {
    if (!userId) return;
    try {
      const since = new Date(Date.now() - RING_WINDOW_MS).toISOString();
      const { data } = await supabase
        .from("notifications")
        .select("id,created_at,is_read,metadata,type")
        .eq("user_id", userId)
        .eq("type", "call")
        .eq("is_read", false)
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(3);
      if (currentUserIdRef.current !== userId) return;
      const rows = (data ?? []) as unknown as CallNotificationRow[];
      for (const row of rows) {
        if (currentUserIdRef.current !== userId) return;
        const parsed = ringFromRow(row);
        if (parsed && isFresh(parsed) && await showRing(parsed, row.id)) return;
      }
    } catch {
      // Offline recovery must not turn a missed call lookup into an unhandled rejection.
    }
  }, [showRing, userId]);

  useEffect(() => {
    if (!userId) return;

    const channel = supabase
      .channel(subscriptionTopic(`global-calls-${userId}`))
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` },
        (payload) => {
          const row = payload.new as unknown as CallNotificationRow;
          if (row.type !== "call") return;
          const parsed = ringFromRow(row);
          if (parsed) void showRing(parsed, row.id);
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` },
        (payload) => {
          /* Answered/declined/retired elsewhere: the row going read is this
             overlay's cue to stand down. */
          const row = payload.new as unknown as CallNotificationRow;
          if (row.id !== ringRowIdRef.current) return;
          if (row.type !== "call" || row.is_read) {
            ringInvalidationRef.current++;
            callSession.cancelRing(row.metadata?.call_id ?? row.metadata?.callId ?? null);
            setRingRowState(null);
          }
        }
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` },
        (payload) => {
          const row = payload.old as { id?: string };
          if (row.id && row.id === ringRowIdRef.current) {
            ringInvalidationRef.current++;
            callSession.cancelRing(null);
            setRingRowState(null);
          }
        }
      )
      .subscribe();

    void loadPending();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [loadPending, showRing, userId, setRingRowState]);

  /* A push tap for a call, delivered while the app's JS is running. */
  useEffect(() => {
    // The tap handler falls back to a stash until the engine has an identity.
    // This effect follows setIdentity above for the same signed-in render.
    if (!userId) return;
    return subscribeIncomingCallRings((ring, intent) => {
      void showRingWithIntent(
        {
          conversationId: ring.conversationId,
          callerId: ring.callerId,
          callId: ring.callId,
          createdAt: Date.now(),
          callerName: ring.callerName,
          callerAvatar: ring.callerAvatar,
        },
        intent
      );
      /* Reconcile the payload with its durable notification row. */
      void loadPending();
    });
  }, [loadPending, showRingWithIntent, userId]);

  /* A push tap that launched the app from a killed state: the tap handler
     stashed the payload before anything mounted. */
  useEffect(() => {
    // Do not consume a one-shot stash before auth or after this effect is
    // replaced. The storage helper restores a read interrupted by cleanup.
    if (!userId) return;
    let cancelled = false;
    void takePendingRing({
      ownerId: userId,
      canConsume: () => !cancelled && currentUserIdRef.current === userId,
    }).then((pending) => {
      if (cancelled || !pending || remainingRingMs(pending.at) === 0) return;
      void showRingWithIntent(
        {
          conversationId: pending.conversationId,
          callerId: pending.callerId,
          callId: pending.callId,
          createdAt: pending.at,
          callerName: pending.callerName,
          callerAvatar: pending.callerAvatar,
        },
        pending.intent
      );
      void loadPending();
    });
    return () => { cancelled = true; };
  }, [userId, loadPending, showRingWithIntent]);

  /* ---------------------------------------------------------------- */
  /* The incoming-call channel                                         */
  /* ---------------------------------------------------------------- */
  /**
   * The channel a RINGING call is delivered on. Its sound is the phone's live
   * default ringtone, so it is re-asserted on launch and on every resume: a
   * user who changed their ringtone while Whisper was in the background hears
   * the new one. Android ignores the update once they have changed the channel
   * by hand, which is the correct precedence — see
   * `lib/calls/incomingCallChannel.ts`.
   *
   * Best effort: an OS or work-profile refusal may leave a fallback channel.
   * The resulting alert, sound and full-screen behavior depend on the OS and
   * user settings; none is guaranteed.
   */
  useEffect(() => {
    void ensureIncomingCallChannel();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void ensureIncomingCallChannel();
    });
    return () => subscription.remove();
  }, []);

  /* ---------------------------------------------------------------- */
  /* Phantom clear + health on app resume                              */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      // A backgrounded app can kill the transport without a final state
      // change — judge the pipe first, then clear stale ringing rows so the
      // next startCall does not inherit a phantom busy.
      callSession.checkHealth();
      if (call.status === "idle") void callSession.forceClearPhantom();
    });

    return () => {
      subscription.remove();
    };
  }, [call.status]);

  useEffect(() => {
    return () => {
      if (callUUIDRef.current) reportCallEnded(callUUIDRef.current);
      callUUIDRef.current = null; callUUIDKeyRef.current = null;
      void callSession.forceClearPhantom();
    };
  }, []);

  /* ---------------------------------------------------------------- */
  /* Actions                                                           */
  /* ---------------------------------------------------------------- */

  const acceptRef = useRef<() => void>(() => {});
  const declineRef = useRef<() => void>(() => {});
  const callStatusRef = useRef(call.status);

  const accept = useCallback(() => {
    void callSession.accept();
  }, []);

  const decline = useCallback(() => {
    const rowId = ringRowIdRef.current;
    setRingRowState(null);
    callSession.decline();
    /* `end_call_log('declined')` leaves the row unread — still an entry in
       the activity list. But an unread `call` row inside the 30s window is
       exactly what the cold-start query looks for, so a declined call would
       re-ring on the next launch. Read it here. */
    if (rowId) {
      void supabase.from("notifications").update({ is_read: true }).eq("id", rowId);
    }
  }, [setRingRowState]);

  /* Kept current on every render: the notification subscription below is set up
     once, and a stale closure there would answer the wrong call. */
  acceptRef.current = accept;
  declineRef.current = decline;
  callStatusRef.current = call.status;

  /* ---------------------------------------------------------------- */
  /* OS-initiated actions (lock screen, system call UI)                */
  /* ---------------------------------------------------------------- */

  /* Answering or declining from the system UI goes through the SAME handlers
     the in-app buttons use — `acceptRef`/`declineRef`, not the state machine
     directly — so a lock-screen decline also retires the notification row that
     would otherwise re-ring on the next launch. Subscribed once; the refs keep
     the handlers current. */
  useEffect(() => {
    return subscribeCallKeepActions({
      onAnswer: (uuid) => {
        /* Only the call the OS is actually showing may be answered. A late
           event for a call that has already ended must not accept the next
           one. */
        if (!callUUIDRef.current || !uuid || uuid !== callUUIDRef.current) return;
        acceptRef.current();
      },
      onDecline: (uuid) => {
        if (!callUUIDRef.current || !uuid || uuid !== callUUIDRef.current) return;
        declineRef.current();
      },
      onEnd: (uuid) => {
        if (!callUUIDRef.current || !uuid || uuid !== callUUIDRef.current) return;
        /* Ringing: decline (also retires the re-ring row). Anything else —
           outgoing, connecting, in-call — is a hang-up; decline() no-ops
           outside "incoming" and would leave the call running. */
        if (callStatusRef.current === "incoming") declineRef.current();
        else callSession.hangUp("Call ended.");
      },
    });
  }, []);

  /* KEEP THE OS IN STEP WITH THE SESSION, and never leave a phantom call: a
     reported call that is never ended sits in Telecom/CallKit until the app is
     killed. `idle` is the single terminal status every path converges on, so
     that is where the OS is told — and where the UUID is cleared, so the next
     call mints its own. */
  useEffect(() => {
    if (call.direction === "outgoing" && call.status !== "idle" && call.conversationId) {
      const key = `outgoing:${call.conversationId}:${call.callId ?? "legacy"}`;
      if (callUUIDKeyRef.current !== key || !callUUIDRef.current) {
        const uuid = mintCallUUID();
        callUUIDRef.current = uuid;
        callUUIDKeyRef.current = key;
        reportOutgoingCall(uuid, name, name);
      }
    }
    if (call.status === "in_call" && callUUIDRef.current) {
      reportCallAnswered(callUUIDRef.current);
    }
    if (call.status === "idle" && callUUIDRef.current) {
      reportCallEnded(callUUIDRef.current);
      callUUIDRef.current = null;
      callUUIDKeyRef.current = null;
    }
  }, [call.status, call.direction, call.conversationId, call.callId, name]);

  const hangUp = useCallback(() => callSession.hangUp("Call ended."), []);
  const toggleMute = useCallback(() => callSession.toggleMute(), []);
  const toggleSpeaker = useCallback(() => void callSession.toggleSpeaker(), []);
  const expand = useCallback(() => callSession.setMinimized(false), []);
  const minimize = useCallback(() => callSession.setMinimized(true), []);
  const sendMessage = useCallback(() => {
    if (!call.conversationId) return;
    callSession.setMinimized(true);
    router.push({
      pathname: "/conversation",
      params: {
        conversationId: call.conversationId,
        ...(call.peerId ? { otherId: call.peerId } : {}),
      },
    });
  }, [call.conversationId, call.peerId]);

  /* The ring is a modal interruption with no backdrop to tap: Android's back
     gesture declines, the same "make it stop" job the web gives to Escape. */
  useEffect(() => {
    if (call.status !== "incoming") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      decline();
      return true;
    });
    return () => subscription.remove();
  }, [call.status, decline]);

  /* ---------------------------------------------------------------- */
  /* Surfaces                                                          */
  /* ---------------------------------------------------------------- */

  /* ---------------------------------------------------------------- */
  /* Android background continuity                                     */
  /* ---------------------------------------------------------------- */

  /**
   * The ongoing notification and the foreground service that keeps the
   * WebRTC connection, the audio session and the JS runtime alive when the
   * user leaves Whisper. Started only for an ACTIVE call (ringing out,
   * connecting, reconnecting, in call) — an incoming ring is already carried
   * by the server's push notification, and a service with no call behind it
   * is exactly the stale notification this must never leak.
   *
   * `subtitle` is deliberately the state, not a ticking clock: the native
   * notification uses `setUsesChronometer`, so the duration advances without
   * waking JS every second in the background.
   */
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const active =
      call.status === "outgoing" ||
      call.status === "connecting" ||
      call.status === "reconnecting" ||
      call.status === "in_call";
    if (!active) {
      stopCallForeground();
      return;
    }
    const startService = () =>
      syncCallForeground({
        name,
        subtitle: callStatusCopy(call.status, call.startedAt, Date.now(), call.remoteRinging),
        startedAt: call.startedAt ?? 0,
        muted: call.muted,
        conversationId: call.conversationId,
      });
    startService();

    /* THE REFUSED START, RE-ASKED WHERE IT IS LEGAL.
     *
     * Android 12+ refuses a foreground-service start while the app is in the
     * background, and the Kotlin bridge swallows that refusal so the call
     * itself survives. Its comment promises the notification "will appear when
     * the app is next in the foreground" — this is that promise kept: coming
     * back to the app re-asserts the service for a call that is still live.
     * The native side treats a second start as an update, so this is
     * idempotent and costs nothing when the service is already running. */
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") startService();
    });
    return () => subscription.remove();
  }, [call.conversationId, call.muted, call.startedAt, call.status, call.remoteRinging, name]);

  /* THE NATIVE RECORD MIRRORS THE MEDIA PHASE.
   *
   * Kotlin owns the ring without JS (RINGING → CONNECTING/DECLINED/
   * CANCELLED/MISSED in `WhisperCallStateMachine`). Once the call is live,
   * JS is the only witness to CONNECTED / RECONNECTING / the real ending,
   * so it mirrors those back. The native machine is idempotent — a late
   * mirror can never resurrect or rewrite a terminal outcome (an ENDED
   * mirror after a native DECLINED is refused) — and every report is a
   * guarded no-op when the bridge is absent. The `idle` snapshot carries
   * no callId, so the ending is reported against the last incoming call
   * this provider owned. */
  const lastIncomingCallIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (Platform.OS !== "android") return;
    if (call.direction === "incoming" && call.callId) {
      lastIncomingCallIdRef.current = call.callId;
    }
    const mediaState: NativeCallState | null =
      call.status === "incoming" ? "RINGING" :
      call.status === "connecting" ? "CONNECTING" :
      call.status === "in_call" ? "CONNECTED" :
      call.status === "reconnecting" ? "RECONNECTING" : null;
    if (mediaState && call.callId) {
      reportNativeCallState(call.callId, mediaState);
    } else if (call.status === "idle" && lastIncomingCallIdRef.current) {
      reportNativeCallState(lastIncomingCallIdRef.current, "ENDED");
      lastIncomingCallIdRef.current = null;
    }
  }, [call.status, call.callId, call.direction]);

  /* The notification's buttons. "end" runs the engine's own hang-up path
     (settle the call log, broadcast end, release media); "mute" is the same
     toggle as the pill's; a body tap needs nothing — it brought the app to
     the foreground, where this provider is already rendering the live call. */
  useEffect(() => {
    if (Platform.OS !== "android") return;
    return subscribeCallNotificationActions((action) => {
      if (action === "end") hangUp();
      else if (action === "mute") toggleMute();
      else if (action === "open") expand();
    });
  }, [expand, hangUp, toggleMute]);

  /* The provider outlives every route, but not the app: if it is torn down
     (a full JS reload, a sign-out that drops the tree) the service must not
     keep counting over a call nobody owns. */
  useEffect(() => {
    return () => {
      if (Platform.OS === "android") stopCallForeground();
    };
  }, []);

  /* THE CALL FOLLOWS THE USER, NOT THE SCREEN.
   *
   * The sheet is a full-screen Modal while a live call is up, so the only way
   * out of it used to be the minimize control. A route change that arrives from
   * anywhere else — a notification tap, a deep link, a call log row, the pill's
   * own "message" button — either could not happen at all or left the call
   * covering the screen it just moved to.
   *
   * Now the first route change after a live call is expanded shrinks it to the
   * pill: still connected, still muted/unmuted, still hang-uppable, and no
   * longer between the user and the app. A RING is exempt — an incoming call
   * must stay answerable — and so is an already-minimized call.
   * See lib/calls/callSurfacePolicy.ts for the rule itself. */
  const pathname = usePathname();
  const lastPathnameRef = useRef<string | null>(pathname);
  useEffect(() => {
    const previous = lastPathnameRef.current;
    lastPathnameRef.current = pathname;
    if (
      shouldMinimizeOnRouteChange({
        status: call.status,
        minimized: call.minimized,
        previousPathname: previous,
        pathname,
      })
    ) {
      callSession.setMinimized(true);
    }
  }, [call.minimized, call.status, pathname]);

  const surface = callSurfaceFor({ status: call.status, minimized: call.minimized });
  const pillStatus = surface.kind === "pill" ? call.status : null;

  if (surface.kind === "none") return <MotionPresence>{null}</MotionPresence>;

  /* One derivation, above, decides both surfaces; these are its consequences so
     the pill and the sheet can never be on screen at the same time. */
  const showPill = surface.kind === "pill";
  const showSheet = surface.kind === "ring" || surface.kind === "sheet";

  return <MotionPresence>{(
    <>
      <CallAudioBridge streamUrl={call.remoteStreamUrl} />

      {/*
       * THE MINIMIZED CALL IS NOT A MODAL.
       *
       * This is the difference between "the pill is visible" and "the app is
       * usable". A React Native Modal owns a full-screen native window: even
       * transparent, it swallows every touch underneath it and intercepts
       * Android's back gesture. Keeping the pill inside one is why leaving a
       * minimized call for the inbox, a profile or Settings felt impossible —
       * the controls were visible but the app behind them was not reachable,
       * and Back re-opened the call instead of navigating.
       *
       * The pill is now a sibling of the navigator, in a box-none layer: it
       * draws above every route, receives taps only inside its own bounds, and
       * lets everything else through. The call session is untouched by the
       * navigation — the engine is a singleton, and the pill is rendered from
       * its snapshot.
       */}
      <View style={styles.pillLayer} pointerEvents={showPill ? "box-none" : "none"} collapsable={false} accessibilityElementsHidden={!showPill}>
        {showPill ? <InCallPill
            name={name}
            avatarUrl={avatarUrl}
            status={pillStatus as "outgoing" | "connecting" | "reconnecting" | "in_call"}
            startedAt={call.startedAt}
            remoteRinging={call.remoteRinging}
            muted={call.muted}
            onExpand={expand}
            onToggleMute={toggleMute}
            onHangUp={hangUp}
          /> : null}
      </View>

      {/*
       * The full call surface and the incoming ring stay modal on purpose: a
       * ring that starts while a sheet is open must win the native
       * presentation layer, and a call the user is looking at is allowed to
       * own the screen. `showSheet` is false the moment the call is
       * minimized, so there is no hidden window left over the app.
       *
       * A fade, not "none": on several Android launchers a hardware-
       * accelerated, animation-less transparent dialog first appears as a
       * small dark frame pinned to the top-left before it is measured — the
       * "black corner" report. Fade forces the window through the normal
       * full-screen layout pass, and dropping `hardwareAccelerated` keeps the
       * dialog on the default render path.
       */}
      <MotionPresence>{showSheet ? (
        <Modal
          transparent
          visible
          motion={call.status === "incoming" ? "banner" : "page"}
          animationType="fade"
          onShow={callSession.acknowledgeIncomingPresentation}
          presentationStyle="overFullScreen"
          statusBarTranslucent
          navigationBarTranslucent
          onRequestClose={() => {
            if (call.status === "incoming") decline();
            else minimize();
          }}
        >
          <View style={borderlessPopupStyle(styles.overlayRoot)} pointerEvents="box-none">
            {/* One web-parity shell owns the ring and every live state.
                Accepting a call changes the status and action band; it does
                not switch to a second overlay with a different layout. */}
            <InCallSheet
              name={name}
              avatarUrl={avatarUrl}
              status={call.status as "incoming" | "outgoing" | "connecting" | "reconnecting" | "in_call"}
              startedAt={call.startedAt}
              remoteRinging={call.remoteRinging}
              muted={call.muted}
              speakerSupported={call.speakerSupported}
              speakerOn={call.speakerOn}
              onToggleMute={toggleMute}
              onToggleSpeaker={toggleSpeaker}
              onSendMessage={sendMessage}
              onHangUp={hangUp}
              onAccept={accept}
              onDecline={decline}
              onMinimize={minimize}
            />
          </View>
        </Modal>
      ) : null}</MotionPresence>
    </>
  )}</MotionPresence>;
}

const styles = StyleSheet.create({
  /* Explicit 100% on both axes, not just flex: the dialog window must measure
     the overlay to the full screen on the first pass, on every launcher. */
  overlayRoot: { flex: 1, width: "100%", height: "100%" },
  /* Above every route and the feed drawer, but transparent to touches outside
     the pill itself. */
  pillLayer: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 90,
    /* z-order only — the layer paints no shadow. Android stacks by
       `elevation`, so it mirrors the `zIndex` above; same convention as
       `OverlayHost`. */
    elevation: 90, // mirrors zIndex
  },
});


