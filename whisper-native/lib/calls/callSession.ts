import { setVoicePlaybackCallActive } from "../voicePlaybackFocus";
import { routeOSCallSpeaker } from "./callKeep";
import { setCallAudioActive, setCallSpeaker } from "./callAudio";
import { Platform } from "react-native";
import InCallManager from "react-native-incall-manager";
import {
  MediaStream,
  RTCPeerConnection,
  WEBRTC_AVAILABLE,
  mediaDevices,
  type RTCIceCandidateInit,
} from "./webrtcStub";

/** The package accepts null to restore automatic headset routing; its .d.ts only lists boolean. */
function setForcedSpeaker(enabled: boolean) {
  (InCallManager.setForceSpeakerphoneOn as (flag: boolean | null) => void)(enabled ? true : null);
}

/** The wire shape of an ICE candidate, as both sides of the signaling speak it. */
type NativeCandidateInit = {
  candidate?: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
};

/* The bridge is optional at runtime (Expo Go does not ship it), so the call
   engine keeps its native handles opaque. This avoids importing WebRTC types,
   which would turn the capability check in webrtcStub into another eager load. */
type NativePeerConnection = any;
type NativeMediaTrack = { enabled: boolean; stop: () => void };
type NativeMediaStream = {
  getTracks: () => NativeMediaTrack[];
  getAudioTracks: () => NativeMediaTrack[];
  toURL: () => string;
};

const CALLS_UNAVAILABLE_MESSAGE =
  "Calls are not available in this environment. Use a native development build to make a call.";

import { callSignaling, type CallSignal, type CallSignalPayload } from "./signaling";
import { ensureCallBluetoothPermission } from "./callPermissions";
import { getIceServers, type NativeIceServer } from "./iceServers";
import { startRingTone, stopRingTone } from "./ringTone";
import { dismissIncomingCallNotification } from "./incomingCallChannel";
import { remainingRingMs, RING_WINDOW_MS } from "./incomingCallChannelCore";
import { subscriptionTopic } from "@/lib/realtime";
import { supabase } from "@/lib/supabase";

/**
 * The 1:1 voice call — one engine, owned by nobody in particular.
 *
 * A port of the web app's `lib/calls/callSession.ts`, protocol-identical: a
  * native caller and a web callee shake hands through the same broadcast
 * channel, the same SDP/ICE shapes, the same retransmission cadences, and the
 * same server bookkeeping (`start_call_log` / `end_call_log` / the call-logs
 * realtime channel). The only platform differences are the media layer —
 * native media in place of the browser's WebRTC — and the audio
 * routing, which InCallManager owns (earpiece by default, speaker on toggle).
 *
 * THE WEB MODULE'S ARCHITECTURE, KEPT INTACT
 *
 * A framework-free state machine instantiated once, mirrored into React
 * through `subscribe`/`getSnapshot` (useSyncExternalStore in the provider).
 * The call survives navigation: minimizing collapses it into the pill and the
 * handshake channel stays open because the call holds its own reference to it.
 *
 * The late-callee machinery is load-bearing and ported whole: the offer is
 * re-broadcast every 2s while ringing, our ICE candidates are buffered and
 * replayed on answer, the answer itself is retransmitted three times, and the
 * pickup race (a retransmitted offer arriving mid-answer) is disarmed the same
 * three ways. Native unanswered rings use a 30-second window; the server's
 * stale-call sweep remains a separate backstop.
 *
 * WHAT THE UI RENDERS FROM
 *
 * `CallSnapshot` — the web's shape plus one field: `remoteStreamUrl`, the
 * `toURL()` handle a hidden `<RTCView>` renders from. React Native's WebRTC
 * only moves remote audio onto the hardware when the stream is attached to a
 * view, so the provider mounts a 1×1 (effectively invisible) RTCView for it —
 * the native equivalent of the web's hidden `<audio autoplay>` element.
 */

export type CallStatus = "idle" | "outgoing" | "incoming" | "connecting" | "reconnecting" | "in_call";

/** What the UI renders from. Immutable between publishes. */
export type CallSnapshot = {
  status: CallStatus;
  direction: "incoming" | "outgoing" | null;
  conversationId: string | null;
  peerId: string | null;
  /** call_logs.call_id of the current attempt. */
  callId: string | null;
  /** ms epoch the call connected, for the duration readout. */
  startedAt: number | null;
  /** A recipient device presented this exact call; FCM acceptance is insufficient. */
  remoteRinging: boolean;
  muted: boolean;
  speakerSupported: boolean;
  speakerOn: boolean;
  /** Collapsed into the floating top pill instead of taking the screen. */
  minimized: boolean;
  /** Prefetched peer display for instant call screen (push caller_name/avatar). */
  peerName: string | null;
  peerAvatar: string | null;
  /** The remote stream handle a hidden RTCView renders from (native only). */
  remoteStreamUrl: string | null;
};

/** A ring handed over from a `notifications` row or a push tap. */
export type IncomingRing = {
  conversationId: string;
  callerId: string;
  callId: string | null;
  /**
   * The `notifications` row this ring came from, when it came from one.
   * An unread row is a hint, not proof the call is still ringing. When a
   * call ID is available every path is verified against `call_logs`.
   */
  rowId?: string | null;
  /** ms epoch, from the row. Used to keep a stale ring from taking the screen. */
  createdAt?: number;
  callerName?: string | null;
  callerAvatar?: string | null;
};

/** A conversation the app is currently looking at, so it can hear a ring. */
export type AttachedThread = {
  conversationId: string;
  peerId: string;
  /** Calls exist only between accepted friends; outside that, no channel. */
  enabled: boolean;
};

/** How long "disconnected" may linger before an ICE restart is attempted. */
const ICE_DISCONNECT_GRACE_MS = 2_500;
/** How often a ringing caller re-sends its offer to whoever subscribes late. */
const OFFER_RETRANSMIT_MS = 2_000;
/** How long an accepted-but-offer-less callee waits for that retransmission. */
const OFFER_WAIT_MS = 15_000;
/** The answer is re-sent, backed off, up to three times — see retransmitAnswer. */
const ANSWER_RETRANSMIT_MS = 1_500;
const ANSWER_RETRANSMITS = 3;
/** First watchdog restart comes early; the deadline is measured from the answer. */
const CONNECT_RESTART_MS = 12_000;
const CONNECT_TIMEOUT_MS = 25_000;

const IDLE: CallSnapshot = {
  status: "idle",
  direction: null,
  conversationId: null,
  peerId: null,
  callId: null,
  startedAt: null,
  remoteRinging: false,
  muted: false,
  speakerSupported: true,
  speakerOn: false,
  minimized: false,
  peerName: null,
  peerAvatar: null,
  remoteStreamUrl: null,
};

type Attachment = {
  conversationId: string;
  peerId: string;
  unsubscribe: () => void;
  removeLogChannel: () => void;
};

class CallSession {
  private state: CallSnapshot = { ...IDLE };
  private snapshot: CallSnapshot = this.state;
  private listeners = new Set<() => void>();
  private noticeListeners = new Set<(message: string) => void>();

  private myId: string | null = null;
  private attachments = new Map<string, Attachment>();

  private pc: NativePeerConnection | null = null;
  private localStream: NativeMediaStream | null = null;
  private pendingOfferSdp: string | null = null;
  /** ICE from the peer that landed before the remote description was set. */
  private queuedRemoteCandidates: RTCIceCandidateInit[] = [];
  /** Our own ICE, kept so a late peer can be handed the whole set on answer. */
  private sentCandidates: RTCIceCandidateInit[] = [];
  private callLogId: string | null = null;
  /** For the CALLEE: the call_id carried by the live offer. */
  private incomingCallId: string | null = null;
  private finalized = false;
  /** Prevent duplicate terminal writes for a second call rejected while this device is already busy. */
  private finalizedCallIds = new Set<string>();
  private answered = false;
  /** Media is actually flowing. NOT the same as `answered` — see the web module. */
  private connected = false;
  /** Set while Accept is building the peer connection. */
  private answering = false;
  /** Invalidates asynchronous setup after hang-up, sign-out or a newer call. */
  private callGeneration = 0;
  private dialPreparing = false;
  /** Set when Accept was pressed before any offer arrived. */
  private awaitingOffer = false;
  private iceRestarted = false;
  private prewarmedIce: Promise<NativeIceServer[]> | null = null;
  private pendingPeerName: string | null = null;
  private pendingPeerAvatar: string | null = null;

  private ringingTimeout: ReturnType<typeof setTimeout> | null = null;
  private incomingStateTimer: ReturnType<typeof setInterval> | null = null;
  private receiptTimer: ReturnType<typeof setInterval> | null = null;
  private ringExpiryTimeout: ReturnType<typeof setTimeout> | null = null;
  /** Wall-clock deadline also checked on resume and before accepting an answer. */
  private ringDeadlineAt: number | null = null;
  private vibrationTimer: ReturnType<typeof setInterval> | null = null;
  private iceRestartTimer: ReturnType<typeof setTimeout> | null = null;
  private iceDisconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private retransmitTimer: ReturnType<typeof setInterval> | null = null;
  private answerRetransmitTimer: ReturnType<typeof setTimeout> | null = null;
  private offerWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private connectWatchdog: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    /* The native stack routes audio through the OS audio session, and
       InCallManager can always move it between earpiece and speaker — so the
       speaker button is real here, where the web's `setSinkId` check hides it
       on most mobile browsers. */
    this.state.speakerSupported = true;
  }

  /** Never touch optional native WebRTC APIs until all required handles exist. */
  private hasWebRTC(): boolean {
    return (
      WEBRTC_AVAILABLE &&
      typeof RTCPeerConnection === "function" &&
      typeof MediaStream === "function" &&
      typeof mediaDevices?.getUserMedia === "function"
    );
  }

  /** Construction can still fail in a client without the linked native module. */
  private createPeerConnection(iceServers: NativeIceServer[]): NativePeerConnection | null {
    if (!this.hasWebRTC()) {
      this.notice(CALLS_UNAVAILABLE_MESSAGE);
      return null;
    }

    try {
      return new RTCPeerConnection({
        iceServers: iceServers.map((server) => ({ ...server })) as never,
        iceCandidatePoolSize: 2,
      });
    } catch {
      this.notice(CALLS_UNAVAILABLE_MESSAGE);
      return null;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Store plumbing                                                      */
  /* ------------------------------------------------------------------ */

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): CallSnapshot => this.snapshot;

  /**
   * Does a control signal belong to the call this device is handling? A
   * straggler `busy`/`decline`/`end` from an earlier attempt must never take
   * down the call that just connected.
   */
  private belongsToCurrentCall(callId: string | null | undefined): boolean {
    if (!callId) return true;
    const mine = this.incomingCallId ?? this.state.callId;
    if (!mine) return true;
    return mine === callId;
  }

  private isIdle(): boolean {
    return this.state.status === "idle";
  }

  /** Toasts. Wired once by the provider to the app's toast host. */
  onNotice = (listener: (message: string) => void) => {
    this.noticeListeners.add(listener);
    return () => {
      this.noticeListeners.delete(listener);
    };
  };

  private publish() {
    this.snapshot = { ...this.state };
    for (const listener of this.listeners) listener();
  }

  private notice(message: string) {
    for (const listener of this.noticeListeners) listener(message);
  }

  private setStatus(next: CallStatus) {
    if (next !== "incoming" && this.incomingStateTimer) {
      clearInterval(this.incomingStateTimer);
      this.incomingStateTimer = null;
    }
    if (next !== "outgoing" && this.receiptTimer) {
      clearInterval(this.receiptTimer);
      this.receiptTimer = null;
    }
    this.state.status = next;
    this.publish();
  }

  /** The signed-in user. The provider owns auth; the engine only needs the id. */
  /**
   * Whether the engine knows who is signed in. A notification action can arrive
   * before the session has been handed over (a cold-start tap), and dialling
   * without an identity is a silent no-op — so the caller asks first.
   */
  isReady() {
    return Boolean(this.myId);
  }

  setIdentity(userId: string | null) {
    if (this.myId === userId) return;
    // Existing realtime attachments were opened under the previous identity.
    // A direct account switch need not pass through null, so close them before
    // reconciling the wanted channels under the new session.
    for (const conversationId of [...this.attachments.keys()]) this.closeChannel(conversationId);
    this.myId = userId;
    if (this.state.status !== "idle" || this.dialPreparing) {
      this.teardownMedia();
      this.releaseCallAttachment();
      this.resetState();
    } else {
      // Invalidate a pending push/offer verification even while still idle.
      this.callGeneration++;
    }
    this.syncChannels();
  }

  /* ------------------------------------------------------------------ */
  /* Conversation attachments                                            */
  /* ------------------------------------------------------------------ */

  private wanted = new Map<string, { peerId: string; refs: Set<string> }>();

  private requestChannel(conversationId: string, peerId: string, ref: string) {
    const entry = this.wanted.get(conversationId);
    if (entry) {
      entry.refs.add(ref);
      entry.peerId = peerId;
    } else {
      this.wanted.set(conversationId, { peerId, refs: new Set([ref]) });
    }
    this.syncChannels();
  }

  private releaseChannel(conversationId: string, ref: string) {
    const entry = this.wanted.get(conversationId);
    if (!entry) return;
    entry.refs.delete(ref);
    if (entry.refs.size === 0) this.wanted.delete(conversationId);
    this.syncChannels();
  }

  /**
   * Reconcile the open channels with what is wanted right now. Declarative
   * rather than attach/detach pairs because the identity arrives
   * asynchronously (see the web module).
   */
  private syncChannels() {
    if (!this.myId) {
      for (const conversationId of [...this.attachments.keys()]) this.closeChannel(conversationId);
      return;
    }
    for (const conversationId of [...this.attachments.keys()]) {
      if (!this.wanted.has(conversationId)) this.closeChannel(conversationId);
    }
    for (const [conversationId, entry] of this.wanted) {
      const existing = this.attachments.get(conversationId);
      if (existing) {
        existing.peerId = entry.peerId;
        continue;
      }
      this.openChannel(conversationId, entry.peerId);
    }
  }

  private openChannel(conversationId: string, peerId: string) {
    const unsubscribe = callSignaling.subscribe(conversationId, this.myId ?? "", (signal) =>
      this.handleSignal(signal, conversationId, peerId)
    );

    /* Stale-ring convergence: call_logs is in the realtime publication and
       readable by participants, so when ANY device of either party settles
       the row, every surface here stands down too. `answered` is not an
       ending — it is the opposite (the DB commit can beat the answer
       broadcast); only a terminal status stands the surface down. */
    const logChannel = supabase
      .channel(subscriptionTopic(`call-logs-${conversationId}-${this.myId ?? "anon"}`))
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "call_logs",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const row = payload.new as { status?: string; call_id?: string | null; ringing_received_at?: string | null };
          if (row.status === "ringing" && row.ringing_received_at) this.receiveRingingReceipt(row.call_id);
          if (
            (this.state.status === "incoming" || this.state.status === "outgoing") &&
            this.state.conversationId === conversationId &&
            this.belongsToCurrentCall(row.call_id) &&
            row.status &&
            row.status !== "ringing"
          ) {
            if (row.status === "answered") return;
            this.stopIncomingVibration();
            if (!this.answered) {
              this.notice(
                row.status === "missed" || row.status === "expired"
                  ? "The call timed out."
                  : "Call ended before it connected."
              );
              this.endLocalCall(false);
            }
          }
        }
      )
      .subscribe();

    this.attachments.set(conversationId, {
      conversationId,
      peerId,
      unsubscribe,
      removeLogChannel: () => {
        supabase.removeChannel(logChannel);
      },
    });
  }

  private closeChannel(conversationId: string) {
    const attachment = this.attachments.get(conversationId);
    if (!attachment) return;
    attachment.unsubscribe();
    attachment.removeLogChannel();
    this.attachments.delete(conversationId);
  }

  /** The chat screen's hook-in: "I am looking at this thread, it can ring." */
  attachThread = ({ conversationId, peerId, enabled }: AttachedThread) => {
    const ref = `thread:${conversationId}`;
    if (!enabled || !conversationId || !peerId) {
      this.releaseChannel(conversationId, ref);
      return () => {};
    }
    this.requestChannel(conversationId, peerId, ref);
    return () => this.releaseChannel(conversationId, ref);
  };

  private attachForCall(conversationId: string, peerId: string) {
    this.requestChannel(conversationId, peerId, `call:${conversationId}`);
  }

  private releaseCallAttachment() {
    const conversationId = this.state.conversationId;
    if (conversationId) this.releaseChannel(conversationId, `call:${conversationId}`);
  }

  /* ------------------------------------------------------------------ */
  /* Server bookkeeping                                                  */
  /* ------------------------------------------------------------------ */

  /** A call_id for the current attempt: the idempotency key every transition
      is addressed by. Hermes has no crypto.randomUUID; the fallback keeps the
      RFC 4122 v4 uuid shape (`8-4-4-4-12`, call_logs.call_id is a uuid column). */
  private mintCallId(): string {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    const rand = () => Math.floor((1 + Math.random()) * 0x10000).toString(16).slice(1);
    return `${rand()}${rand()}-${rand()}-4${rand().slice(1)}-a${rand().slice(1)}-${rand()}${rand()}${rand()}`;
  }

  /**
   * Report an outcome to the server state machine. `end_call_log` is the ONLY
   * supported transition; a database without the migration falls back to the
   * legacy direct update. The report is retried once, because its loss is the
   * visible bug (an open `answered` row tells the next caller "they're busy").
   */
  private reportOutcome = (
    outcome: "answered" | "declined" | "busy" | "canceled" | "missed" | "completed" | "failed",
    targetCallId?: string
  ) => {
    const callId = targetCallId ?? this.state.callId;
    if (!callId) return;
    const isCurrentCall = callId === this.state.callId;
    if (outcome !== "answered") {
      if (isCurrentCall) {
        if (this.finalized) return;
        this.finalized = true;
      } else {
        if (this.finalizedCallIds.has(callId)) return;
        this.finalizedCallIds.add(callId);
      }
    }

    const attempt = (retry: boolean) => {
      void Promise.resolve(
        supabase.rpc("end_call_log", { p_call_id: callId, p_outcome: outcome })
      )
        .then(({ error }) => {
          if (!error) return;
          const missing =
            error.code === "PGRST202" || error.code === "42883" || /does not exist/i.test(error.message ?? "");
          /* The old direct-update fallback only applies to this session's own
             log row. A rejected competing call has a different id and must
             never mutate the call that is keeping this device occupied. */
          if (missing && outcome !== "answered" && isCurrentCall && this.callLogId) {
            void Promise.resolve(
              supabase
                .from("call_logs")
                .update({ ended_at: new Date().toISOString(), missed: outcome === "missed" })
                .eq("id", this.callLogId)
            ).catch(() => {});
            return;
          }
          if (retry) {
            setTimeout(() => attempt(false), 1_500);
            return;
          }
          console.warn("[calls] end_call_log failed after retry:", error.code ?? error.message);
        })
        .catch(() => {
          if (retry) setTimeout(() => attempt(false), 1_500);
        });
    };
    attempt(true);
  };

  /** Pre-0005 databases only: a bare update against the row id. */
  private legacyFinalize = (missed: boolean) => {
    if (!this.callLogId || this.finalized) return;
    this.finalized = true;
    void Promise.resolve(
      supabase
        .from("call_logs")
        .update({ ended_at: new Date().toISOString(), missed })
        .eq("id", this.callLogId)
    ).catch(() => {});
  };

  /** The one entry point every end/answer/decline uses. */
  private settleCall = (
    outcome: "answered" | "declined" | "busy" | "canceled" | "missed" | "completed" | "failed"
  ) => {
    if (this.state.callId || outcome !== "answered") {
      this.reportOutcome(outcome);
      if (this.state.callId) return;
    }
    if (outcome === "missed") this.legacyFinalize(true);
    else if (outcome === "canceled" || outcome === "completed") this.legacyFinalize(false);
  };

  /* ------------------------------------------------------------------ */
  /* Timers, media, teardown                                             */
  /* ------------------------------------------------------------------ */

  private expireRingingCall() {
    if (this.state.status === "outgoing" && !this.answered) {
      this.hangUp(null, "timeout");
    } else if (this.state.status === "incoming" && !this.answering) {
      this.endLocalCall(true);
      this.notice("Missed call.");
    }
  }

  private expireRingingCallIfOverdue(): boolean {
    if (this.ringDeadlineAt === null || Date.now() < this.ringDeadlineAt) return false;
    if (this.state.status === "outgoing" && !this.answered) {
      this.expireRingingCall();
      return true;
    }
    if (this.state.status === "incoming" && !this.answering) {
      this.expireRingingCall();
      return true;
    }
    return false;
  }

  /** A later delivery may shorten an incoming deadline, but never extend it. */
  private armIncomingRingExpiry(startedAt: number) {
    const remaining = remainingRingMs(startedAt);
    const deadlineAt = Date.now() + remaining;
    if (this.ringDeadlineAt !== null && deadlineAt >= this.ringDeadlineAt) return;
    this.ringDeadlineAt = deadlineAt;
    if (this.ringExpiryTimeout) clearTimeout(this.ringExpiryTimeout);
    this.ringExpiryTimeout = setTimeout(() => {
      this.ringExpiryTimeout = null;
      this.expireRingingCall();
    }, remaining);
  }

  private clearTimers() {
    if (this.incomingStateTimer) clearInterval(this.incomingStateTimer);
    this.incomingStateTimer = null;
    if (this.receiptTimer) clearInterval(this.receiptTimer);
    this.receiptTimer = null;
    this.ringDeadlineAt = null;
    for (const field of [
      "ringingTimeout",
      "ringExpiryTimeout",
      "iceRestartTimer",
      "iceDisconnectTimer",
      "offerWaitTimer",
      "connectWatchdog",
      "answerRetransmitTimer",
    ] as const) {
      const timer = this[field];
      if (timer) clearTimeout(timer);
      this[field] = null;
    }
    if (this.retransmitTimer) {
      clearInterval(this.retransmitTimer);
      this.retransmitTimer = null;
    }
    if (this.vibrationTimer) {
      clearInterval(this.vibrationTimer);
      this.vibrationTimer = null;
    }
  }

  /**
   * Takes the ringing notification down, which is what stops the phone's
   * ringtone: the sound belongs to the notification channel, and Android ends
   * it when the notification is removed.
   *
   * Terminal transitions request dismissal — answered, declined, cancelled,
   * expired and failed — but OS delivery must still be checked on devices.
   * The identifier is the call id (the push's `tag`); a conversation id would dismiss a message
   * alert for the same chat instead.
   */
  private dismissRingingNotification() {
    const callId = this.incomingCallId ?? this.state.callId;
    if (!callId) return;
    void dismissIncomingCallNotification(callId);
  }

  private stopIncomingVibration() {
    if (this.vibrationTimer) {
      clearInterval(this.vibrationTimer);
      this.vibrationTimer = null;
    }
    try {
      InCallManager.vibrate = false;
    } catch {}
  }

  private startIncomingVibration() {
    this.stopIncomingVibration();
    /* InCallManager's own vibration cadence plus the app's haptics triple
       pulse — felt as much as heard, the same as the web's interval. */
    try {
      InCallManager.vibrate = true;
    } catch {}
    this.vibrationTimer = setInterval(() => {
      try {
        InCallManager.vibrate = true;
      } catch {}
    }, 3_000);
  }

  private stopAudioRouting() {
    try {
      InCallManager.stopProximitySensor();
    } catch {}
    try {
      InCallManager.stop();
    } catch {}
    setCallAudioActive(false);
    setVoicePlaybackCallActive(false);
  }

  private startAudioRouting() {
    setVoicePlaybackCallActive(true);
    setCallAudioActive(true);
    try {
      /* A VOICE-CALL SESSION, NOT A MEDIA SESSION — 2026-10-30.
         `media: "audio"` is what puts Android into
         `AudioManager.MODE_IN_COMMUNICATION` (the native module stores that as
         its `defaultAudioMode` and sets it when the session starts). That mode
         is the switch that makes the hardware volume keys address
         STREAM_VOICE_CALL — the "Call volume" bar — instead of STREAM_MUSIC,
         and it is what keeps the output on the earpiece until the user asks
         for the speaker.

         `ringback: ""` because the ringback belongs to the app
         (lib/calls/ringTone.ts plays it, and `stopRingTone()` owns its
         lifetime). A second ringback from InCallManager would double the tone
         and outlive the answer.

         Automatic routing keeps headset changes and proximity blanking active.
         Explicit speaker requests are mirrored to Telecom and AudioManager. */
      InCallManager.start({ media: "audio", auto: true, ringback: "" });
      InCallManager.setSpeakerphoneOn(this.requestedSpeaker ?? this.state.speakerOn);
      setForcedSpeaker(this.requestedSpeaker ?? this.state.speakerOn);
      void setCallSpeaker(this.requestedSpeaker ?? this.state.speakerOn);
      /* LAST: the proximity sensor reports against the route the two calls
         above just chose, so it must not start before them. */
      InCallManager.startProximitySensor();
    } catch {
      /* Routing is best-effort; the call continues on the default route. */
    }
  }

  /** Media + peer-connection teardown. No signaling, no state change. */
  private teardownMedia() {
    stopRingTone();
    this.dismissRingingNotification();
    this.callGeneration++;
    this.dialPreparing = false;
    this.stopIncomingVibration();
    this.clearTimers();
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.oniceconnectionstatechange = null;
      this.pc.ontrack = null;
      this.pc.onconnectionstatechange = null;
      try {
        this.pc.close();
      } catch {}
      this.pc = null;
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => track.stop());
      this.localStream = null;
    }
    this.stopAudioRouting();
    this.pendingOfferSdp = null;
    this.queuedRemoteCandidates = [];
    this.sentCandidates = [];
    this.callLogId = null;
    this.state.callId = null;
    this.incomingCallId = null;
    this.finalized = false;
    this.answered = false;
    this.connected = false;
    this.answering = false;
    this.awaitingOffer = false;
    this.iceRestarted = false;
    this.state.muted = false;
    this.state.speakerOn = false;
    this.state.startedAt = null;
    this.state.peerName = null;
    this.state.peerAvatar = null;
    this.state.remoteStreamUrl = null;
    this.prewarmedIce = null;
    this.pendingPeerName = null;
    this.pendingPeerAvatar = null;
  }

  private resetState() {
    this.state.remoteRinging = false;
    this.state.direction = null;
    this.state.conversationId = null;
    this.state.peerId = null;
    this.state.callId = null;
    this.state.minimized = false;
    this.state.peerName = null;
    this.state.peerAvatar = null;
    this.setStatus("idle");
  }

  /** Every local ending goes through here. */
  private endLocalCall(releaseAttachment: boolean) {
    stopRingTone();
    this.teardownMedia();
    if (releaseAttachment) this.releaseCallAttachment();
    this.resetState();
  }

  /* ------------------------------------------------------------------ */
  /* The peer connection                                                 */
  /* ------------------------------------------------------------------ */

  /** The call connected. Both sides land here exactly once. */
  private markConnected() {
    if (
      this.state.status !== "outgoing" &&
      this.state.status !== "connecting" &&
      this.state.status !== "reconnecting"
    ) return;
    this.answered = true;
    this.connected = true;
    stopRingTone();
    if (this.connectWatchdog) {
      clearTimeout(this.connectWatchdog);
      this.connectWatchdog = null;
    }
    /* A brief ICE restart is still the same call; keep its original clock. */
    if (this.state.startedAt === null) this.state.startedAt = Date.now();
    this.iceRestarted = false;
    this.setStatus("in_call");
    /* THE SESSION IS A CALL THE MOMENT IT IS ONE — 2026-10-30.
       Routing already started when the call was answered, so the far end has
       a device to land on from the first frame. This is the second, decisive
       assertion: a repeated `start()` does not re-run the native routing
       setup, it re-requests audio focus with USAGE_VOICE_COMMUNICATION
       (`InCallManagerModule.startOnLifecycleThread`, the already-activated
       branch). That focus request is what Android consults when a volume key
       is pressed, and it is issued here — after the peer connection is live
       and after every answer-path teardown — rather than only before media
       existed. Idempotent: the native module guards its setup on
       `audioManagerActivated`, and `this.state.speakerOn` means a call that
       reconnects keeps whatever route the user picked. */
    this.startAudioRouting();
  }

  /**
   * "Connecting…" must not be a permanent address. One restart attempt early,
   * one last chance at the deadline; the budget runs from the ANSWER, not the
   * dial — the web module's hard-won timing, kept.
   */
  private armConnectWatchdog() {
    if (this.connectWatchdog) clearTimeout(this.connectWatchdog);
    this.connectWatchdog = setTimeout(() => {
      this.connectWatchdog = null;
      if (this.state.status === "in_call" || this.state.status === "idle") return;
      if (!this.iceRestarted && this.pc) {
        this.iceRestarted = true;
        this.attemptIceRestart(this.pc);
        this.connectWatchdog = setTimeout(() => {
          this.connectWatchdog = null;
          if (this.state.status === "in_call" || this.state.status === "idle") return;
          this.hangUp("We couldn't connect. Check your connection and try again.");
        }, Math.max(5_000, CONNECT_TIMEOUT_MS - CONNECT_RESTART_MS));
        return;
      }
      this.hangUp("We couldn't connect. Check your connection and try again.");
    }, CONNECT_RESTART_MS);
  }

  private attemptIceRestart = (pc: NativePeerConnection) => {
    if (this.state.status === "idle") return;
    (async () => {
      try {
        const offer = (await pc.createOffer({ iceRestart: true })) as any;
        await pc.setLocalDescription(offer);
        /* The restart flag is load-bearing: a mid-call offer from a peer the
           receiver sees as "idle" must not hijack the call. */
        const restartCallId = this.incomingCallId ?? this.state.callId;
        void callSignaling.broadcast(this.state.conversationId ?? "", {
          event: "offer",
          user_id: this.myId ?? "",
          payload: { sdp: offer.sdp, restart: true, callId: restartCallId ?? undefined },
        });
      } catch {
        this.hangUp("Call ended. Check your connection and try again.");
      }
    })();
  };

  private wirePeerConnection(pc: NativePeerConnection) {
    pc.onicecandidate = (event: { candidate?: NativeCandidateInit | null }) => {
      const candidate = event.candidate as RTCIceCandidateInit | null;
      if (!candidate) return;
      const init: RTCIceCandidateInit = {
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid ?? null,
        sdpMLineIndex: candidate.sdpMLineIndex ?? null,
      };
      /* Kept as well as sent: a callee that subscribed after our gathering
         finished never saw these, and replaying them on their answer is the
         difference between a call that connects and one stuck connecting. */
      this.sentCandidates.push(init);
      if (!this.state.conversationId || !this.myId) return;
      void callSignaling.broadcast(this.state.conversationId, {
        event: "ice",
        user_id: this.myId,
        payload: { candidate: init },
      });
    };

    pc.ontrack = (event: { track?: import("./webrtcStub").MediaStreamTrack; streams?: NativeMediaStream[] }) => {
      let remote = (event.streams && event.streams[0]) || null;
      if (!remote && event.track && typeof MediaStream === "function") {
        try {
          remote = new MediaStream([event.track]);
        } catch {
          return;
        }
      }
      if (!remote) return;
      /* React Native only routes remote audio to the hardware when the stream
         is attached to an RTCView; the provider mounts a 1×1 view from this
         handle — the native twin of the web's hidden `<audio autoplay>`. */
      try {
        this.state.remoteStreamUrl = remote.toURL();
        this.publish();
      } catch {}
    };

    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState;
      /* "completed" counts as connected: some builds report only `completed`. */
      if (state === "connected" || state === "completed") {
        this.markConnected();
        return;
      }
      if (
        state === "checking" &&
        (this.state.status === "in_call" || this.state.status === "reconnecting")
      ) return;
      if (
        state === "disconnected" &&
        (this.state.status === "connecting" || this.state.status === "in_call" || this.state.status === "reconnecting")
      ) {
        if (this.state.status === "in_call") this.setStatus("reconnecting");
        if (!this.iceDisconnectTimer) {
          this.iceDisconnectTimer = setTimeout(() => {
            this.iceDisconnectTimer = null;
            if (pc.iceConnectionState === "disconnected" && this.state.status !== "idle") {
              this.attemptIceRestart(pc);
            }
          }, ICE_DISCONNECT_GRACE_MS);
        }
        return;
      }
      if (state === "failed") {
        if (!this.iceRestarted && this.state.status !== "idle") {
          this.iceRestarted = true;
          this.attemptIceRestart(pc);
        } else if (this.state.status !== "idle") {
          this.hangUp("Call ended. Check your connection and try again.");
        }
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") {
        this.markConnected();
        return;
      }
      if (pc.connectionState === "failed" && this.state.status !== "idle") {
        this.hangUp("Call ended. Check your connection and try again.");
      }
    };
  }

  private async acquireMedia(): Promise<NativeMediaStream | null> {
    if (!this.hasWebRTC()) {
      this.notice(CALLS_UNAVAILABLE_MESSAGE);
      return null;
    }

    /* Ask for "Nearby devices" before audio routing starts: InCallManager only
       *checks* BLUETOOTH_CONNECT for its headset branch and silently skips
       Bluetooth when it is missing (lib/calls/callPermissions.ts). The result
       does not gate the call — microphone capture and the built-in route are
       unaffected by a refusal. */
    await ensureCallBluetoothPermission();

    try {
      /* The native module honours the standard audio constraints even though
         this copy of its MediaTrackConstraints type predates them — the cast
         documents that, the runtime keeps the processing. */
      const stream = (await mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      } as never)) as NativeMediaStream;
      return stream;
    } catch {
      this.notice("Microphone unavailable. Check the device's microphone permission and try again.");
      return null;
    }
  }

  private broadcast(signal: Omit<CallSignal, "user_id"> & { payload?: CallSignalPayload | null }) {
    const conversationId = this.state.conversationId;
    const myId = this.myId;
    if (!conversationId || !myId) return;
    void callSignaling.broadcast(conversationId, { ...signal, user_id: myId } as CallSignal);
  }

  /** Hand a late peer every candidate we gathered while they were absent. */
  private replayCandidates() {
    for (const candidate of this.sentCandidates) {
      this.broadcast({ event: "ice", payload: { candidate } });
    }
  }

  /**
   * Re-send the callee's answer while the call is still setting up — backed
   * off (1.5s, 3s, 4.5s) and self-cancelling. A caller that already applied
   * the first answer rejects the duplicate and carries on.
   */
  private retransmitAnswer(pc: NativePeerConnection, attempt = 1) {
    if (this.answerRetransmitTimer) {
      clearTimeout(this.answerRetransmitTimer);
      this.answerRetransmitTimer = null;
    }
    if (attempt > ANSWER_RETRANSMITS) return;
    this.answerRetransmitTimer = setTimeout(() => {
      this.answerRetransmitTimer = null;
      if (this.state.status !== "connecting" || this.connected) return;
      const sdp = pc.localDescription?.sdp;
      if (!sdp) return;
      this.broadcast({
        event: "answer",
        payload: { sdp, callId: this.incomingCallId ?? undefined },
      });
      this.retransmitAnswer(pc, attempt + 1);
    }, ANSWER_RETRANSMIT_MS * attempt);
  }

  /* ------------------------------------------------------------------ */
  /* Inbound signaling                                                   */
  /* ------------------------------------------------------------------ */

  private handleSignal = (signal: CallSignal, conversationId: string, peerId: string) => {
    if (!signal || signal.user_id !== peerId) return;
    if (this.state.conversationId && this.state.conversationId !== conversationId) return;

    switch (signal.event) {
      case "ringing": {
        this.receiveRingingReceipt(signal.payload?.callId);
        return;
      }
      case "offer": {
        const sdp = signal.payload?.sdp ?? null;
        const callId = typeof signal.payload?.callId === "string" ? signal.payload.callId : null;

        /* Answered from the global ring before any offer existed: this IS the
           offer we were waiting for — even a `restart` one. */
        if (this.awaitingOffer && this.state.status === "connecting") {
          // A late offer from another attempt in this conversation must not
          // replace the call the user actually accepted.
          if (!this.belongsToCurrentCall(callId)) return;
          this.pendingOfferSdp = sdp;
          if (callId) this.incomingCallId = callId;
          void this.answerPendingOffer();
          return;
        }

        if (
          signal.payload?.restart &&
          (this.state.status === "connecting" || this.state.status === "reconnecting" || this.state.status === "in_call")
        ) {
          if (!this.belongsToCurrentCall(callId)) return;
          const pc = this.pc;
          if (pc) {
            (async () => {
              try {
                await pc.setRemoteDescription({ type: "offer", sdp: signal.payload!.sdp! });
                const answer = (await pc.createAnswer()) as any;
                await pc.setLocalDescription(answer);
                this.broadcast({ event: "answer", payload: { sdp: pc.localDescription?.sdp ?? "" } });
              } catch {
                /* A failed renegotiation is the old path; ICE state decides. */
              }
            })();
          }
          return;
        }

        /* Already ringing: a retransmission refreshes the SDP; a DIFFERENT
           call gets its busy verdict here, from the device itself. */
        if (this.state.status === "incoming") {
          const sameRing = !callId || !this.incomingCallId || callId === this.incomingCallId;
          if (!sameRing) {
            /* This is a second caller's row, not the call already ringing us.
               The callee alone can write `busy` while a row is ringing; use
               the incoming offer's id so the current ring stays untouched. */
            if (callId) this.reportOutcome("busy", callId);
            this.broadcast({
              event: "busy",
              payload: callId ? { callId } : null,
            });
            return;
          }
          if (sdp) this.pendingOfferSdp = sdp;
          if (callId && !this.incomingCallId) this.incomingCallId = callId;
          return;
        }

        /* THE PICKUP RACE — a retransmission arriving while Accept's handshake
           is in flight is not a second call. Recognised the same three ways
           the web recognises it; only a genuinely different concurrent call
           reaches the busy verdict below. */
        if (
          this.state.status === "connecting" ||
          this.state.status === "reconnecting" ||
          this.state.status === "in_call"
        ) {
          const knownCallId = this.incomingCallId ?? this.state.callId;
          const sameCall = callId && knownCallId ? callId === knownCallId : null;
          if (sameCall === true || (sameCall === null && this.pc?.remoteDescription)) {
            return;
          }
        }

        if (this.state.status !== "idle") {
          const competingCallId = typeof signal.payload?.callId === "string" ? signal.payload.callId : null;
          if (competingCallId) this.reportOutcome("busy", competingCallId);
          this.broadcast({
            event: "busy",
            payload: competingCallId ? { callId: competingCallId } : null,
          });
          return;
        }

        /* The SDP is kept only if the ring actually started. */
        void this.beginIncomingRing({
          conversationId,
          callerId: peerId,
          callId,
          createdAt: Date.now(),
        }).then((started) => {
          if (started && sdp) this.pendingOfferSdp = sdp;
        });
        return;
      }

      case "answer": {
        const pc = this.pc;
        const answerCallId = typeof signal.payload?.callId === "string" ? signal.payload.callId : null;
        if (!this.belongsToCurrentCall(answerCallId)) return;
        if (
          pc &&
          (this.state.status === "outgoing" ||
            this.state.status === "connecting" ||
            this.state.status === "reconnecting")
        ) {
          const initialAnswer = this.state.status === "outgoing";
          if (initialAnswer) {
            // A timer delayed by background suspension must not let a late
            // answer resurrect an already-expired call. A timely answer wins
            // before the async SDP operation, even if that operation is slow.
            if (this.expireRingingCallIfOverdue()) return;
            this.answered = true;
            stopRingTone();
            if (this.ringingTimeout) clearTimeout(this.ringingTimeout);
            this.ringingTimeout = null;
            this.ringDeadlineAt = null;
            this.startAudioRouting();
            this.setStatus("connecting");
            if (this.pc !== pc || this.isIdle()) return;
            this.armConnectWatchdog();
          }
          void pc
            .setRemoteDescription({ type: "answer", sdp: signal.payload?.sdp ?? "" })
            .then(async () => {
              if (this.pc !== pc || !this.belongsToCurrentCall(answerCallId) || this.isIdle()) return;
              this.answered = true;
              this.armConnectWatchdog();
              this.replayCandidates();
              await this.flushQueuedCandidates(pc);
            })
            .catch(() => {
              if (initialAnswer && this.pc === pc && !this.isIdle()) {
                this.hangUp("Couldn't connect the call.");
              }
            });
        }
        return;
      }

      case "ice": {
        const candidate = signal.payload?.candidate;
        if (!candidate) return;
        const pc = this.pc;
        if (!pc || !pc.remoteDescription) {
          this.queuedRemoteCandidates.push(candidate);
          return;
        }
        void pc.addIceCandidate(candidate as RTCIceCandidateInit).catch(() => {});
        return;
      }

      case "end": {
        const endCallId = typeof signal.payload?.callId === "string" ? signal.payload.callId : null;
        if (!this.belongsToCurrentCall(endCallId)) return;
        const wasConnected = this.connected;
        if (wasConnected) this.settleCall("completed");
        else if (this.answered) this.settleCall("failed");
        else if (this.state.direction === "outgoing") this.settleCall("canceled");
        /* An unanswered callee cannot author the caller's cancellation. The
           caller already wrote it; only the server expiry writes a missed call. */
        this.endLocalCall(true);
        this.notice(wasConnected ? "Call ended." : "Call ended before it connected.");
        return;
      }

      case "busy": {
        const busyCallId = typeof signal.payload?.callId === "string" ? signal.payload.callId : null;
        if (this.state.status !== "outgoing" || !this.belongsToCurrentCall(busyCallId)) return;
        /* The callee records this row as `busy`; writing `canceled` from the
           caller would be rejected by the server's caller/callee state rules. */
        this.endLocalCall(true);
        this.notice("They're on another call right now.");
        return;
      }

      case "decline": {
        const declineCallId = typeof signal.payload?.callId === "string" ? signal.payload.callId : null;
        if (this.state.status !== "outgoing" || !this.belongsToCurrentCall(declineCallId)) return;
        /* The callee owns `declined` (or `failed`); the caller only tears down
           its local media after receiving the verdict. */
        const failedToStart = signal.payload?.outcome === "failed";
        this.endLocalCall(true);
        this.notice(failedToStart ? "Couldn't start the call." : "Call declined.");
        return;
      }
    }
  };

  private async flushQueuedCandidates(pc: NativePeerConnection) {
    const queued = this.queuedRemoteCandidates;
    this.queuedRemoteCandidates = [];
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(candidate as RTCIceCandidateInit);
      } catch {
        /* One bad candidate is not a dead call; ICE keeps the rest. */
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Inbound call                                                        */
  /* ------------------------------------------------------------------ */

  /**
   * A ring, from anywhere: the live offer on an attached thread, a
   * `notifications` row landing while the app is open, or a push tap.
   * Idempotent by call_id. A known call ID is verified against the server
   * before any notification, push tap or offer takes the screen.
   */
  private receiveRingingReceipt(callId: string | null | undefined) {
    if (!callId || callId !== this.state.callId || this.state.status !== "outgoing" || this.state.remoteRinging) return;
    if (this.expireRingingCallIfOverdue()) return;
    this.state.remoteRinging = true;
    if (this.receiptTimer) clearInterval(this.receiptTimer);
    this.receiptTimer = null;
    this.publish();
  }

  private watchRingingReceipt(callId: string) {
    let pending = false;
    const generation = this.callGeneration;
    const read = async () => {
      if (pending || generation !== this.callGeneration || this.state.status !== "outgoing" || this.state.remoteRinging) return;
      pending = true;
      try {
        const { data } = await supabase.from("call_logs").select("call_id,status,ringing_received_at")
          .eq("call_id", callId).maybeSingle();
        if (generation === this.callGeneration && data?.status === "ringing" && data.ringing_received_at) {
          this.receiveRingingReceipt(data.call_id);
        }
      } catch { /* Keep Calling if delivery cannot be confirmed. */ }
      finally { pending = false; }
    };
    // Covers a receipt committed before our realtime subscription joined.
    this.receiptTimer = setInterval(() => { void read(); }, 1500);
    void read();
  }

  /** Modal.onShow is the foreground presentation receipt, not push arrival. */
  acknowledgeIncomingPresentation = () => {
    const { status, callId } = this.state;
    if (status !== "incoming" || !callId || this.expireRingingCallIfOverdue()) return;
    this.broadcast({ event: "ringing", payload: { callId } });
    void Promise.resolve(supabase.rpc("acknowledge_call_ringing", { p_call_id: callId })).catch(() => {});
  };

  /** Realtime cancellation can be missed during resume/reconnect. Only a
   * successful, matching server answer may retire the currently ringing call. */
  private watchIncomingState(callId: string) {
    if (this.incomingStateTimer) clearInterval(this.incomingStateTimer);
    const generation = this.callGeneration;
    let pending = false;
    const read = async () => {
      if (pending || generation !== this.callGeneration || this.state.status !== "incoming" || this.answering) return;
      pending = true;
      try {
        const { data, error } = await supabase.from("call_logs")
          .select("call_id,status").eq("call_id", callId).maybeSingle();
        if (error || generation !== this.callGeneration || this.state.status !== "incoming" || this.answering ||
            this.state.callId !== callId) return;
        if (!data || data.status !== "ringing") this.cancelRing(callId);
      } catch { /* Offline is not proof of a hangup; the original deadline remains. */ }
      finally { pending = false; }
    };
    this.incomingStateTimer = setInterval(() => { void read(); }, 1500);
    void read();
  }

  async beginIncomingRing(ring: IncomingRing): Promise<boolean> {
    if (!this.hasWebRTC()) {
      this.notice(CALLS_UNAVAILABLE_MESSAGE);
      return false;
    }
    if (!this.myId || !ring.conversationId || !ring.callerId) return false;
    const identity = this.myId;
    const generation = this.callGeneration;
    let startedAt = ring.createdAt ?? Date.now();
    if (remainingRingMs(startedAt) === 0) return false;

    if (ring.callId) {
      try {
        const { data } = await supabase
          .from("call_logs")
          .select("status,started_at,conversation_id,caller_id,callee_id")
          .eq("call_id", ring.callId)
          .maybeSingle();
        const row = data as {
          status?: string; started_at?: string; conversation_id?: string;
          caller_id?: string; callee_id?: string;
        } | null;
        // An answered call is no longer an invitation. Also verify that the
        // push/offer describes this exact conversation and its participants;
        // a readable call ID alone is not proof that its other fields match.
        if (!row || row.status !== "ringing" || row.conversation_id !== ring.conversationId ||
            row.caller_id !== ring.callerId || row.callee_id !== identity) {
          void dismissIncomingCallNotification(ring.callId);
          return false;
        }
        const rawStartedAt = row.started_at;
        const serverStartedAt = typeof rawStartedAt === "string" ? Date.parse(rawStartedAt) : NaN;
        if (Number.isFinite(serverStartedAt)) startedAt = Math.min(startedAt, serverStartedAt);
      } catch {
        return false;
      }
      // Verification may have taken long enough for the call or account to
      // change; do not resurrect a stale ring on the newly signed-in account.
      if (identity !== this.myId || generation !== this.callGeneration) return false;
      if (remainingRingMs(startedAt) === 0) {
        void dismissIncomingCallNotification(ring.callId);
        return false;
      }
    }

    const current = this.state;
    if (current.status !== "idle") {
      /* Same call, second delivery: keep ringing, take the id if we had none. */
      if (
        current.status === "incoming" &&
        current.conversationId === ring.conversationId &&
        ((!current.callId && ring.callId) || current.callId === ring.callId)
      ) {
        if (!current.callId) {
          this.state.callId = ring.callId;
          this.incomingCallId = ring.callId;
          this.publish();
        }
        if (!this.answering) this.armIncomingRingExpiry(startedAt);
        return true;
      }
      return false;
    }

    if (ring.callerName) this.pendingPeerName = ring.callerName;
    if (ring.callerAvatar) this.pendingPeerAvatar = ring.callerAvatar;
    /* Pre-warm ICE servers so accept() doesn't wait on network. */
    if (!this.prewarmedIce) this.prewarmedIce = getIceServers().catch(() => []);

    this.state.conversationId = ring.conversationId;
    this.state.peerId = ring.callerId;
    this.state.direction = "incoming";
    this.state.callId = ring.callId;
    this.incomingCallId = ring.callId;
    this.state.peerName = ring.callerName ?? this.pendingPeerName ?? null;
    this.state.peerAvatar = ring.callerAvatar ?? this.pendingPeerAvatar ?? null;
    this.state.minimized = false;
    this.attachForCall(ring.conversationId, ring.callerId);
    this.armIncomingRingExpiry(startedAt);
    this.setStatus("incoming");
    if (this.state.status !== "incoming" || this.state.callId !== ring.callId) return false;
    if (ring.callId) this.watchIncomingState(ring.callId);
    /* THE RING IS THE PHONE'S, NOT OURS.
     *
     * An incoming call is announced by its notification on
     * `whisper_incoming_calls_v2`, which the patched channel manager creates
     * with `Settings.System.DEFAULT_RINGTONE_URI`: the device's actual default
     * ringtone, at the ring volume, obeying silent mode and Do Not Disturb.
     * The Kotlin patch routes every `type == "call"` push to that channel, so
     * this is intended to alert in foreground, background or cold start, subject
     * to push delivery, notification permission, device and OS policies.
     *
     * Nothing plays a bundled tone here any more. `startRingTone()` is the
     * CALLER's ringback (the tone you hear while someone else's phone rings),
     * and starting it on the callee's side both replaced the phone's ringtone
     * with ours and doubled it whenever the notification also rang. */
    if (Platform.OS !== "android") {
      /* No channel on iOS, so the in-app ring is the only announcement this
         surface can add; the push's own sound still plays. */
      this.startIncomingVibration();
    }

    return true;
  }

  /** Stand the ring down because its row is gone — silent on purpose. */
  cancelRing = (callId: string | null) => {
    if (this.state.status !== "incoming") return;
    /* The user has already pressed Accept and media is still being set up:
       this ring is no longer the caller's to withdraw. */
    if (this.answering) return;
    if (callId && this.state.callId && this.state.callId !== callId) return;
    this.endLocalCall(true);
  };

  /**
   * Accept. On the chat screen the offer is already in hand and the answer
   * goes out immediately; anywhere else the ring came from a notification
   * row, the media comes up, and the caller's retransmitted offer — within
   * ~2s — is what gets answered.
   */
  accept = async () => {
    if (this.state.status !== "incoming" || this.expireRingingCallIfOverdue()) return;
    if (!this.hasWebRTC()) {
      this.notice(CALLS_UNAVAILABLE_MESSAGE);
      if (this.incomingCallId) this.settleCall("failed");
      this.broadcast({
        event: "decline",
        payload: { ...(this.incomingCallId ? { callId: this.incomingCallId } : {}), outcome: "failed" },
      });
      this.endLocalCall(true);
      return;
    }
    /* Double-tap must not build a second peer connection under the first. */
    if (this.answering) return;
    this.answering = true;
    this.ringDeadlineAt = null;
    stopRingTone();
    this.dismissRingingNotification();
    const generation = this.callGeneration;
    const activeAnswer = () => generation === this.callGeneration && this.state.status === "incoming";
    this.stopIncomingVibration();
    if (this.ringExpiryTimeout) {
      clearTimeout(this.ringExpiryTimeout);
      this.ringExpiryTimeout = null;
    }

    const stream = await this.acquireMedia();
    if (!activeAnswer()) {
      stream?.getTracks().forEach((track) => track.stop());
      return;
    }
    if (!stream) {
      /* The user tried to answer, but the microphone could not be opened. */
      this.answering = false;
      this.broadcast({
        event: "decline",
        payload: { ...(this.incomingCallId ? { callId: this.incomingCallId } : {}), outcome: "failed" },
      });
      this.settleCall("failed");
      this.endLocalCall(true);
      return;
    }

    const iceServers = await (this.prewarmedIce ?? getIceServers());
    if (!activeAnswer()) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    this.prewarmedIce = null;

    const pc = this.createPeerConnection(iceServers);
    if (!pc) {
      stream.getTracks().forEach((track) => track.stop());
      this.answering = false;
      this.broadcast({
        event: "decline",
        payload: { ...(this.incomingCallId ? { callId: this.incomingCallId } : {}), outcome: "failed" },
      });
      this.settleCall("failed");
      this.endLocalCall(true);
      return;
    }
    this.pc = pc;
    this.localStream = stream;
    stream.getAudioTracks().forEach((track) => pc.addTrack(track, stream));
    this.wirePeerConnection(pc);
    this.startAudioRouting();

    /* Answering keeps the same full-screen shell mounted: the ring and the
       active call are one web-parity surface. The user chooses to minimize
       with the header affordance or the Message action. */
    this.state.minimized = false;
    /* ANSWERED, from this instant — not from when the answer signal returns.
       See the web module for the two bugs this killed. */
    this.answered = true;
    this.setStatus("connecting");

    if (this.pendingOfferSdp) {
      await this.answerPendingOffer();
      return;
    }

    this.awaitingOffer = true;
    if (this.state.conversationId && this.state.peerId) {
      this.attachForCall(this.state.conversationId, this.state.peerId);
    }
    this.offerWaitTimer = setTimeout(() => {
      if (!this.awaitingOffer) return;
      this.awaitingOffer = false;
      /* This person picked up but no offer arrived: FAILED is distinct from
         a deliberate decline, even if the server still sees the ring as open. */
      this.settleCall("failed");
      this.broadcast({
        event: "decline",
        payload: { ...(this.incomingCallId ? { callId: this.incomingCallId } : {}), outcome: "failed" },
      });
      this.endLocalCall(true);
      this.notice("The call ended before it connected.");
    }, OFFER_WAIT_MS);
  };

  /** The callee's answer, from whichever path delivered the offer. */
  private async answerPendingOffer() {
    const pc = this.pc;
    const sdp = this.pendingOfferSdp;
    if (!pc || !sdp) return;
    const generation = this.callGeneration;
    const activeOffer = () => generation === this.callGeneration && this.pc === pc;
    this.awaitingOffer = false;
    if (this.offerWaitTimer) {
      clearTimeout(this.offerWaitTimer);
      this.offerWaitTimer = null;
    }

    try {
      await pc.setRemoteDescription({ type: "offer", sdp });
      if (!activeOffer()) return;
      const answer = (await pc.createAnswer()) as any;
      if (!activeOffer()) return;
      await pc.setLocalDescription(answer);
      if (!activeOffer()) return;
    } catch {
      if (!activeOffer()) return;
      this.settleCall("failed");
      this.broadcast({
        event: "decline",
        payload: { ...(this.incomingCallId ? { callId: this.incomingCallId } : {}), outcome: "failed" },
      });
      this.endLocalCall(true);
      this.notice("Couldn't start the call.");
      return;
    }

    this.broadcast({
      event: "answer",
      payload: { sdp: pc.localDescription?.sdp ?? "", callId: this.incomingCallId ?? undefined },
    });
    this.retransmitAnswer(pc);
    this.replayCandidates();
    await this.flushQueuedCandidates(pc);
    if (!activeOffer()) return;
    this.armConnectWatchdog();

    /* Answering is a server transition, not just a media state: it closes the
       callee's "ringing" leg, marks the incoming-call notification read, and
       cancels the ringing banner on every device this person owns. A PUSH
       NEVER AUTHORIZES THE CALL — end_call_log re-checks the recipient. */
    if (this.incomingCallId) {
      const prior = this.state.callId;
      this.state.callId = this.incomingCallId;
      this.reportOutcome("answered");
      this.state.callId = prior ?? this.incomingCallId;
      this.publish();
      this.finalized = false; // the call is now LIVE; its end still has to be reported
    }
  }

  decline = () => {
    if (this.state.status !== "incoming") return;
    stopRingTone();
    this.dismissRingingNotification();
    this.stopIncomingVibration();
    this.broadcast({
      event: "decline",
      payload: this.incomingCallId ? { callId: this.incomingCallId } : null,
    });
    /* Declined is its own outcome, never a miss. */
    if (this.incomingCallId) {
      if (!this.state.callId) this.state.callId = this.incomingCallId;
      this.reportOutcome("declined");
    }
    this.endLocalCall(true);
  };

  /* ------------------------------------------------------------------ */
  /* Outbound call                                                       */
  /* ------------------------------------------------------------------ */

  startCall = async ({ conversationId, peerId }: { conversationId: string; peerId: string }) => {
    if (!this.hasWebRTC()) {
      this.notice(CALLS_UNAVAILABLE_MESSAGE);
      return;
    }
    if (!this.myId || !conversationId || !peerId) return;
    if (this.state.status !== "idle" || this.dialPreparing) return;
    this.dialPreparing = true;
    const generation = ++this.callGeneration;
    const activeDial = () => generation === this.callGeneration && this.state.status === "outgoing";
    try {

      /* Reserve the call with the SERVER first (start_call_log): identity/
         friendship/block checks happen before any microphone opens, the row
         exists before the offer is broadcast, and the busy verdict comes from
         the same query. On a pre-0005 database the RPC is missing; fall through
         to the legacy table insert so the app never loses calls to a pending
         migration. */
      const callId = this.mintCallId();
      let serverBusy = false;
      let serverReserved = false;
      let reservationId: string | null = null;
      let legacyInsert = false;
      try {
        const { data, error } = await supabase.rpc("start_call_log", {
          p_call_id: callId,
          p_conversation_id: conversationId,
          p_force_clear_stale: true,
        });
        if (error) {
          legacyInsert =
            error.code === "PGRST202" ||
            error.code === "42883" ||
            /does not exist/i.test(error.message ?? "");
          if (!legacyInsert) {
            this.notice(error.message || "Couldn't start the call.");
            return;
          }
        } else {
          const receipt = (data ?? {}) as { status?: string; id?: string };
          if (receipt.status === "busy") {
            serverBusy = true;
          } else {
            serverReserved = true;
            reservationId = receipt.id ?? null;
          }
        }
      } catch {
        legacyInsert = true;
      }
      if (generation !== this.callGeneration || this.state.status !== "idle") {
        if (serverReserved) this.reportOutcome("canceled", callId);
        return;
      }
      if (serverReserved) {
        this.state.callId = callId;
        this.callLogId = reservationId;
      }
      if (legacyInsert) {
        /* The reservation RPC is missing on this server (migrations not
           applied). The call still connects, but no row exists to settle —
           so no call-log card can ever appear in the chat. Loud in logs,
           silent to the user: this is a deployment gap, not their fault. */
        console.warn(
          "[calls] start_call_log unavailable on this server — the call will not appear in chat history until the call-log migrations are applied."
        );
      }
      if (serverBusy) {
        this.notice("They're on another call right now.");
        return;
      }

      this.state.conversationId = conversationId;
      this.state.peerId = peerId;
      this.state.direction = "outgoing";
      this.state.minimized = false;
      this.attachForCall(conversationId, peerId);

      /* Ringing starts BEFORE the microphone is opened — the permission prompt
         is a tap the user may take seconds to make, and the callee was not
         being called yet anyway. */
      this.answered = false;
      // The deadline starts with the outgoing screen, including the microphone
      // permission prompt. The same deadline bounds native ringback playback.
      const deadlineAt = Date.now() + RING_WINDOW_MS;
      this.ringDeadlineAt = deadlineAt;
      this.setStatus("outgoing");
      if (!activeDial()) return;
      if (serverReserved) this.watchRingingReceipt(callId);
      if (this.ringingTimeout) clearTimeout(this.ringingTimeout);
      this.ringingTimeout = setTimeout(() => {
        this.ringingTimeout = null;
        this.expireRingingCall();
      }, RING_WINDOW_MS);
      this.startAudioRouting();
      startRingTone(deadlineAt);

      const stream = await this.acquireMedia();
      if (!activeDial()) {
        stream?.getTracks().forEach((track) => track.stop());
        return;
      }
      if (!stream) {
        /* Mic refused after the server accepted: this is a failed setup, not a
           deliberate cancellation, and it still retires the callee's ring. */
        stopRingTone();
        this.settleCall("failed");
        this.endLocalCall(true);
        return;
      }

      const iceServers = await getIceServers();
      if (!activeDial()) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      /* A STUN-only dial is a coin flip on carrier networks — say so while the
         ring is still going, not after 25 seconds of "Connecting…". */
      if (!iceServers.some((server) => String(server.urls ?? "").includes("turn:"))) {
        this.notice(
          "No call relay is configured on this server, so this call may not connect across different networks."
        );
      }

      const pc = this.createPeerConnection(iceServers);
      if (!pc) {
        stream.getTracks().forEach((track) => track.stop());
        this.settleCall("failed");
        this.endLocalCall(true);
        return;
      }
      this.pc = pc;
      this.localStream = stream;
      stream.getAudioTracks().forEach((track) => pc.addTrack(track, stream));
      this.wirePeerConnection(pc);
      // Audio routing begins when the peer answers, not while ringback owns focus.

      let offerSdp = "";
      try {
        const offer = (await pc.createOffer()) as any;
        if (!activeDial() || this.pc !== pc) return;
        await pc.setLocalDescription(offer);
        if (!activeDial() || this.pc !== pc) return;
        offerSdp = pc.localDescription?.sdp ?? "";
      } catch {
        if (!activeDial() || this.pc !== pc) return;
        this.settleCall("failed");
        this.endLocalCall(true);
        this.notice("Couldn't start the call.");
        return;
      }

      /* The call_id rides the offer so the callee can finalize THE SAME row. */
      this.broadcast({
        event: "offer",
        payload: { sdp: offerSdp, callId: legacyInsert ? undefined : callId },
      });

      /* And then it keeps riding it: a callee who is not on this chat screen is
         not subscribed to this topic yet. */
      this.retransmitTimer = setInterval(() => {
        if (this.retransmitTimer && this.state.status !== "outgoing") {
          clearInterval(this.retransmitTimer);
          this.retransmitTimer = null;
          return;
        }
        /* As soon as the peer's answer is applied the signaling state leaves
           `have-local-offer`, and re-sending past that point is what reaches a
           callee who has just accepted and makes them answer busy to the call
           they are already in. */
        if (pc.signalingState !== "have-local-offer") {
          if (this.retransmitTimer) clearInterval(this.retransmitTimer);
          this.retransmitTimer = null;
          return;
        }
        this.broadcast({
          event: "offer",
          payload: { sdp: pc.localDescription?.sdp ?? offerSdp, callId: legacyInsert ? undefined : callId },
        });
      }, OFFER_RETRANSMIT_MS);

      if (legacyInsert) {
        void Promise.resolve(
          supabase
            .from("call_logs")
            .insert({
              conversation_id: conversationId,
              caller_id: this.myId,
              callee_id: peerId,
            })
            .select("id")
        )
          .then(({ data }) => {
            if (activeDial()) this.callLogId = (data?.[0] as { id?: string } | undefined)?.id ?? null;
          })
          .catch(() => {});
      }
    } finally {
      if (generation === this.callGeneration) this.dialPreparing = false;
    }
  };

  /* ------------------------------------------------------------------ */
  /* Controls                                                            */
  /* ------------------------------------------------------------------ */

  /**
   * The app came back to the foreground. A backgrounded native app can kill
   * the transport without a final state change, exactly like a paused
   * WebView — judge the pipe before the pill keeps counting over a ghost.
   */
  checkHealth = () => {
    // Timers may have been suspended in the background. Converge immediately
    // on resume instead of presenting or accepting an already-expired ring.
    if (this.expireRingingCallIfOverdue()) return;
    if (
      this.state.status !== "in_call" &&
      this.state.status !== "connecting" &&
      this.state.status !== "reconnecting"
    ) return;
    const pc = this.pc;
    if (!pc) return;
    if (pc.connectionState === "failed" || pc.iceConnectionState === "failed") {
      this.hangUp("Call ended.");
      return;
    }
    if (pc.iceConnectionState === "disconnected" && !this.iceDisconnectTimer) {
      this.iceDisconnectTimer = setTimeout(() => {
        this.iceDisconnectTimer = null;
        if (pc.iceConnectionState === "disconnected" && this.state.status !== "idle") {
          this.attemptIceRestart(pc);
        }
      }, ICE_DISCONNECT_GRACE_MS);
    }
  };

  /**
   * The local-side hangup. A 30-second give-up is MISSED; hanging up first is
   * CANCELED; picked-up-but-never-carried-media is FAILED — the outcome keys
   * on `connected`, not `answered`.
   */
  hangUp = (notify: string | null = "Call ended.", reason: "timeout" | "user" = "user") => {
    if (this.state.status === "idle") return;
    const outcome: "completed" | "failed" | "missed" | "canceled" = this.connected
      ? "completed"
      : this.answered
        ? "failed"
        : reason === "timeout" && this.state.status === "outgoing"
          ? "missed"
          : "canceled";
    this.settleCall(outcome);
    this.broadcast({
      event: "end",
      payload: this.state.callId ? { callId: this.state.callId } : null,
    });
    this.endLocalCall(true);
    if (notify) this.notice(notify);
  };

  toggleMute = () => {
    const stream = this.localStream;
    if (!stream || this.state.status === "idle") return;
    const nextEnabled = this.state.muted;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = nextEnabled;
    });
    this.state.muted = !nextEnabled;
    this.publish();
  };

  /** Earpiece ⇄ speaker, through the OS audio session. */
  private requestedSpeaker: boolean | null = null;
  private speakerSwitching = false;
  toggleSpeaker = async () => {
    if (this.speakerSwitching || !["outgoing", "connecting", "reconnecting", "in_call"].includes(this.state.status)) return;
    this.speakerSwitching = true;
    const previous = this.state.speakerOn, callId = this.state.callId;
    const next = !previous;
    this.requestedSpeaker = next;
    try {
      // Keep InCallManager's persistent force-route state in agreement with
      // Android's communication device; its listener otherwise forces earpiece.
      setForcedSpeaker(next);
      InCallManager.setSpeakerphoneOn(next);
      await routeOSCallSpeaker(next);
      if (this.state.callId !== callId || !["outgoing", "connecting", "reconnecting", "in_call"].includes(this.state.status)) return;
      const routed = await setCallSpeaker(next);
      if (this.state.callId !== callId || !["outgoing", "connecting", "reconnecting", "in_call"].includes(this.state.status)) return;
      if (routed === false) {
        setForcedSpeaker(previous);
        InCallManager.setSpeakerphoneOn(previous);
        void routeOSCallSpeaker(previous);
        void setCallSpeaker(previous);
        this.notice("Couldn't change the call audio. Please try again.");
        return;
      }
      this.state.speakerOn = next;
      this.publish();
    } catch {
      if (this.state.callId === callId && ["outgoing", "connecting", "reconnecting", "in_call"].includes(this.state.status)) {
        setForcedSpeaker(previous);
        InCallManager.setSpeakerphoneOn(previous);
        void routeOSCallSpeaker(previous);
        void setCallSpeaker(previous);
        this.notice("Couldn't change the call audio. Please try again.");
      }
    } finally { this.requestedSpeaker = null; this.speakerSwitching = false; }
  };

  /** Collapse into the top pill, or expand back over the screen. */
  setMinimized = (minimized: boolean) => {
    if (this.state.status === "idle" || this.state.minimized === minimized) return;
    this.state.minimized = minimized;
    this.publish();
  };

  /**
   * Force-clear phantom ringing/answered rows for the current user — called
   * on app resume while idle. The RPC cancels EVERY non-terminal row the user
   * is part of; without it, backgrounding the app mid-ring leaves a row the
   * next startCall reads as busy.
   */
  forceClearPhantom = async () => {
    const uid = this.myId;
    if (!uid) return;
    if (this.state.status !== "idle") return;
    try {
      await supabase.rpc("force_clear_my_calls", { p_user_id: uid });
    } catch {}
  };
}

export const callSession = new CallSession();

