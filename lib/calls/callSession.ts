"use client";

import { callSignaling, type CallSignal } from "./signaling";
import { getIceServers } from "./iceServers";
import { primeRingAudio, startRingTone, stopRingTone } from "./ringTone";
import { requireOnline } from "@/lib/offline";
import { vibrate, HAPTIC } from "@/lib/haptics";
import { supabase } from "@/lib/supabase/client";

/**
 * The 1:1 voice call — one engine, owned by nobody in particular.
 *
 * WHY THIS IS A MODULE AND NOT A HOOK
 *
 * It used to be `useVoiceCall`, called by the chat page. That was the wrong
 * owner: a hook's life is its component's life, so the call died the moment the
 * user navigated — and a call that cannot survive leaving the chat screen also
 * cannot be *answered* anywhere else, because answering means holding the peer
 * connection while the chat page is not mounted. The incoming-call overlay that
 * used to appear on the dashboard therefore had no honest accept path: it
 * navigated to the chat page and hoped the offer was still in the air.
 *
 * So the call moved out here: a framework-free state machine, instantiated once,
 * mirrored into React through `subscribe`/`getSnapshot`. The provider in
 * components/calls/CallSessionProvider.tsx renders its surfaces; the chat page
 * only starts calls and reads state. Navigating away is now a view change, not a
 * hang-up — the call keeps running behind the minimized pill.
 *
 * MEDIA PATH
 *
 * The Opus audio flows device-to-device over WebRTC. Nothing about it — no
 * frame, no chunk, no recording — ever touches Supabase or Cloudinary. What
 * crosses the realtime channel is the handshake (SDP, ICE, and the four control
 * words), and what crosses Postgres is a single log row (started/ended/missed).
 * That separation is the product promise: "no call recording" is true because
 * there is nowhere to record to.
 *
 * ANSWERING FROM ANYWHERE (the part that needed new signaling)
 *
 * A broadcast is not a queue: a callee who is on the dashboard when the call
 * starts is not subscribed to the conversation's call topic, so the one offer
 * the caller sent is gone by the time they tap Accept. Two changes close that
 * gap, both on the caller side:
 *
 *   1. the offer is RE-BROADCAST every `OFFER_RETRANSMIT_MS` while the call is
 *      ringing. A late callee answers the freshest copy, within one interval.
 *   2. the caller's ICE candidates are BUFFERED and replayed the moment an
 *      answer lands, because a callee who subscribed late missed them all —
 *      which is exactly the "Connecting…" that never became a call.
 *
 * The callee side matches: an offer that arrives while already ringing is a
 * retransmission, not a second call, so it refreshes the pending SDP instead of
 * answering "busy" to itself.
 *
 * ALL MUTABLE STATE LIVES ON THE INSTANCE
 *
 * Signaling and ICE events arrive asynchronously, often several in one tick.
 * Every handler reads status from `this.state` synchronously — never from a
 * closure captured a render ago, which is how a busy call used to be able to
 * answer its own renegotiation. React sees an immutable snapshot per change.
 */

export type CallStatus =
  | "idle"
  | "outgoing"
  | "incoming"
  | "connecting"
  | "reconnecting"
  | "in_call";

/** Safe (non-credential) ICE connection diagnostics for the UI/Diagnostic panel. */
export type IceDiagnostics = {
  iceConnectionState: RTCPeerConnectionState | RTCIceConnectionState | null;
  connectionState: RTCPeerConnectionState | null;
  signalingState: RTCSignalingState | null;
  iceGatheringState: RTCIceGatheringState | null;
  /** Candidate type of the selected pair: host/srflx/prflx/relay, or null. */
  selectedCandidateType: "host" | "srflx" | "prflx" | "relay" | null;
};

/** What the UI renders from. Immutable between publishes. */
export type CallSnapshot = {
  status: CallStatus;
  /** Which side we are on, or null while idle. */
  direction: "incoming" | "outgoing" | null;
  conversationId: string | null;
  peerId: string | null;
  /** call_logs.call_id of the current attempt; every server transition keys on it. */
  callId: string | null;
  /** ms epoch the call connected, for the duration readout. */
  startedAt: number | null;
  muted: boolean;
  speakerSupported: boolean;
  speakerOn: boolean;
  videoEnabled: boolean;
  videoSupported: boolean;
  cameraOn: boolean;
  /** Collapsed into the floating top pill instead of taking the screen. */
  minimized: boolean;
  /**
   * THE HONEST RING, caller side.
   *
   * True only after the CALLEE's device has said so — the `ringing` signal and
   * the `call_logs.ringing_received_at` receipt that the native app has always
   * written (`202611010009_call_delivery_receipts.sql`). Until then the caller
   * is placing a call, not ringing a phone, and the sheet says "Calling…".
   *
   * A queued push is not evidence that anything is ringing: the callee may have
   * call alerts off, the app may be force-stopped, or the socket may be asleep.
   * This flag is the difference between "we sent it" and "their phone rang".
   */
  remoteRinging: boolean;
  /** Prefetched peer display for instant call screen (FCM caller_name/avatar) */
  peerName: string | null;
  peerAvatar: string | null;
  /** Safe ICE / connection diagnostics — never includes credentials or SDP. */
  ice: IceDiagnostics;
  /** Local MediaStream (for local camera preview + mute state). */
  localStream: MediaStream | null;
  /** Remote MediaStream (for remote audio/video rendering). */
  remoteStream: MediaStream | null;
  /** Audio analyser node for waveform visualization (in_call only). */
  audioAnalyser: AnalyserNode | null;
};

/** A ring handed over from a `notifications` row or a push tap. */
export type IncomingRing = {
  conversationId: string;
  callerId: string;
  callId: string | null;
  /**
   * The `notifications` row this ring came from, when it came from one.
   *
   * A row-derived ring is already gated on `is_read = false` (the server
   * marks the row read the moment the call ends — 202609120004 — so a row
   * that is still unread is a call that is still live). A ring with no row
   * (a push tap, an offer that arrived first) is verified against
   * `call_logs` in `beginIncomingRing` instead: without that check a tap on
   * a stale notification rang for a call that had already ended, because
   * the payload ring carries a fresh timestamp and nothing older to judge
   * it by.
   */
  rowId?: string | null;
  /** ms epoch, from the row. Used to keep a stale ring from taking the screen. */
  createdAt?: number;
  callerName?: string | null;
  callerAvatar?: string | null;
};

/** Terminal states, in the server's words (call_logs.status). */
const TERMINAL_CALL_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "canceled",
  "declined",
  "missed",
  "expired",
  "busy",
  "failed",
]);

/** A conversation the app is currently looking at, so it can hear a ring. */
export type AttachedThread = {
  conversationId: string;
  peerId: string;
  /** Calls exist only between accepted friends; outside that, no channel. */
  enabled: boolean;
};

/**
 * No answer in 30 seconds is a missed call.
 *
 * It used to be 45s on web, and that was a lie with a clock on it: the native
 * app stops ringing at 30s (`whisper-native/lib/calls/incomingCallChannelCore`,
 * which matches `acknowledge_call_ringing`'s own 30-second window), so the web
 * dialer spent its last 15 seconds ringing a phone that had already given up.
 * One window, everywhere: 30 seconds.
 */
const OUTGOING_TIMEOUT_MS = 30_000;
/** The callee's ring window — the same 30s the receipt RPC and the native app use. */
const RING_WINDOW_MS = 30_000;
/** How often a caller re-reads `ringing_received_at` in case the signal was lost. */
const RING_RECEIPT_POLL_MS = 1_500;
/** How long "disconnected" may linger before an ICE restart is attempted. */
const ICE_DISCONNECT_GRACE_MS = 2_500;
/** How often a ringing caller re-sends its offer to whoever subscribes late. */
const OFFER_RETRANSMIT_MS = 2_000;
/** How long an accepted-but-offer-less callee waits for that retransmission. */
const OFFER_WAIT_MS = 15_000;
/**
 * The answer gets retried too.
 *
 * The offer is re-sent every two seconds, but the answer was sent exactly
 * once — and it is the one signal whose loss is invisible: the callee has
 * finished its half of the handshake and shows "Connecting…", the caller never
 * hears back and shows "Connecting…", and both sit there until a watchdog
 * hangs up a call that was one lost packet from working. Three copies, each a
 * little later than the last; a caller that already applied the first one
 * rejects the duplicates and carries on.
 */
const ANSWER_RETRANSMIT_MS = 1_500;
const ANSWER_RETRANSMITS = 3;
/**
 * How long "Connecting…" may last before ICE is restarted, then abandoned.
 *
 * This used to be 15s, which was long enough to be cruel: a callee who picked
 * up at the far end of the ring window had most of that budget already spent
 * when the answer was sent, and the watchdog then hung up a call that ICE was
 * about to finish connecting. The budget is now measured from the answer, with
 * two restarts inside it.
 */
const CONNECT_TIMEOUT_MS = 25_000;
/** First restart comes early — a stalled pair is usually fixable in one try. */
const CONNECT_RESTART_MS = 12_000;

const IDLE: CallSnapshot = {
  status: "idle",
  direction: null,
  conversationId: null,
  peerId: null,
  callId: null,
  startedAt: null,
  muted: false,
  speakerSupported: false,
  speakerOn: false,
  videoEnabled: false,
  videoSupported: false,
  cameraOn: false,
  minimized: false,
  remoteRinging: false,
  peerName: null,
  peerAvatar: null,
  ice: {
    iceConnectionState: null,
    connectionState: null,
    signalingState: null,
    iceGatheringState: null,
    selectedCandidateType: null,
  },
  localStream: null,
  remoteStream: null,
  audioAnalyser: null,
};

/**
 * Call diagnostics, off by default.
 *
 * "It disconnects when they pick up" is a report that names a symptom and no
 * cause, and this engine's failures are all invisible from the outside: a
 * signal that should have been ignored, a watchdog that fired, a busy that won
 * a race against an answer. What is logged here is a bare state transition and
 * a short reason — never SDP, never ICE candidate contents, never a user id —
 * so an operator can turn it on (`localStorage.setItem("whisper:call-debug",
 * "1")`, reload, reproduce) without turning the console into a session dump.
 */
function isDebugEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem("whisper:call-debug") === "1";
  } catch {
    return false;
  }
}

const DEBUG = isDebugEnabled();

function callDebug(...args: unknown[]) {
  if (!DEBUG) return;
  console.log("[call]", new Date().toISOString().slice(11, 23), ...args);
}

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

  private pc: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
  private remoteAudio: HTMLAudioElement | null = null;
  private pendingOfferSdp: string | null = null;
  /** ICE from the peer that landed before the remote description was set. */
  private queuedRemoteCandidates: RTCIceCandidateInit[] = [];
  /** Our own ICE, kept so a late peer can be handed the whole set on answer. */
  private sentCandidates: RTCIceCandidateInit[] = [];
  private callLogId: string | null = null;
  /** Call ids whose row is already marked as a video call (202610210001). One
      write per call, no matter how often the camera is toggled. */
  private videoMarked = new Set<string>();
  /** For the CALLEE: the call_id carried by the live offer. */
  private incomingCallId: string | null = null;
  private finalized = false;
  private answered = false;
  /** Web Audio for the voice waveform visualization. */
  private audioContext: AudioContext | null = null;
  private audioAnalyser: AnalyserNode | null = null;
  private audioSource: MediaStreamAudioSourceNode | null = null;
  /**
   * Media is actually flowing. NOT the same as `answered`, and telling them
   * apart is the difference between an honest call log and a lie.
   *
   * `answered` becomes true the instant a person picks up. `connected` becomes
   * true only when ICE completes — when there is a path between the two
   * devices and audio can cross it. A call can be answered and never connect
   * (both peers behind a NAT with no relay, which is the common cellular
   * case), and that call must be recorded as a failed connection, not as a
   * "Voice call · 0:25" that never carried a word.
   */
  private connected = false;
  /**
   * Autoplay was refused for the peer's audio. Retried from every control the
   * user can press during a call, because each of those is a user gesture and
   * a gesture is exactly what the policy is waiting for.
   */
  private remoteAudioBlocked = false;
  /** Set while Accept is building the peer connection, so a double-tap
      cannot open a second one underneath the first. */
  private answering = false;
  /** Set when Accept was pressed before any offer arrived. */
  private awaitingOffer = false;
  private iceRestarted = false;
  private prewarmedIce: Promise<RTCIceServer[]> | null = null;
  private pendingPeerName: string | null = null;
  private pendingPeerAvatar: string | null = null;

  /**
   * Autoplay was refused, so the peer is audible only to a future gesture.
   * A WebAudio-less retry, on a slow cadence, because the Android WebView's
   * autoplay policy is the one that refuses in the first place and the user
   * is looking at a call, not at a video ad: the call that connected while
   * silent must not wait for the user to discover it.
   */
  private remoteAudioRetryTimer: ReturnType<typeof setInterval> | null = null;

  private ringingTimeout: ReturnType<typeof setTimeout> | null = null;
  /** Polls `call_logs.ringing_received_at` while our own call is ringing out. */
  private receiptTimer: ReturnType<typeof setInterval> | null = null;
  /** Set once this tab has told the caller that its ring is on screen. */
  private ringAcknowledged = false;
  /** `start_call_log` said it could not raise any alert for this callee. */
  private peerAlertsOff = false;
  /** Detach for the visibility watcher that lives as long as an incoming ring. */
  private ringAckVisibility: (() => void) | null = null;
  private ringExpiryTimeout: ReturnType<typeof setTimeout> | null = null;
  private vibrationTimer: ReturnType<typeof setInterval> | null = null;
  private iceRestartTimer: ReturnType<typeof setTimeout> | null = null;
  private retransmitTimer: ReturnType<typeof setInterval> | null = null;
  private answerRetransmitTimer: ReturnType<typeof setTimeout> | null = null;
  private offerWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private connectWatchdog: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    /* setSinkId (output-device switching) is desktop-Chrome-only; mobile
       WebViews route WebRTC audio through the OS audio session and expose no
       web API for it. The call surfaces hide the speaker button when this is
       false rather than show one that cannot do its job. */
    this.state.speakerSupported =
      typeof window !== "undefined" &&
      typeof HTMLMediaElement !== "undefined" &&
      "setSinkId" in HTMLMediaElement.prototype;
    /* getUserMedia video availability indicates camera support. The button
       is hidden on devices that will always reject it. */
    this.state.videoSupported =
      typeof window !== "undefined" &&
      typeof navigator !== "undefined" &&
      !!navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === "function";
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

  private debug(...args: unknown[]) {
    callDebug(...args);
  }

  /**
   * Does a control signal belong to the call this device is handling?
   *
   * A `busy`, a `decline` or an `end` is a sentence about ONE call, and the
   * receiver has to be able to tell which. Without the call_id a signal is
   * indistinguishable from a straggler — a `busy` sent by a peer's engine
   * during an earlier attempt, redelivered a second later, used to be enough to
   * hang up the call the two people had just successfully connected. A missing
   * id means "legacy peer, judge by state" (true); a mismatched id means "not
   * about this call" (false).
   */
  private belongsToCurrentCall(callId: string | null | undefined): boolean {
    if (!callId) return true;
    const mine = this.incomingCallId ?? this.state.callId;
    if (!mine) return true;
    return mine === callId;
  }

  /**
   * Read through a method, not the property: WebRTC and realtime callbacks
   * mutate `this.state` during an `await`, so a narrowing TypeScript took
   * before that await is stale by the time it is used. Asking again is both
   * what the compiler needs and what the runtime needs.
   */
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
    // Keep snapshot live references up-to-date for the React UI.
    this.state.localStream = this.localStream;
    this.state.remoteStream = this.remoteStream;
    this.state.audioAnalyser = this.audioAnalyser;
    this.snapshot = { ...this.state };
    for (const listener of this.listeners) listener();
  }

  /** Update ICE diagnostics and publish. Safe to call repeatedly. */
  private updateIceDiagnostics() {
    const pc = this.pc;
    this.state.ice = {
      iceConnectionState: pc?.iceConnectionState ?? null,
      connectionState: pc?.connectionState ?? null,
      signalingState: pc?.signalingState ?? null,
      iceGatheringState: pc?.iceGatheringState ?? null,
      selectedCandidateType: null,
    };
    // Best-effort selected candidate pair via getStats (never logs/returns candidate addresses).
    if (pc && typeof (pc as RTCPeerConnection & { getStats?: () => Promise<RTCStatsReport> }).getStats === "function") {
      void (pc as RTCPeerConnection).getStats().then((stats) => {
        try {
          let candidateType: IceDiagnostics["selectedCandidateType"] = null;
          let selectedPairId: string | null = null;
          stats.forEach((report) => {
            const r = report as RTCStats & { selected?: boolean; localCandidateId?: string; candidateType?: string; selectedCandidatePairId?: string; nominated?: boolean; state?: string };
            if (r.type === "transport" && r.selectedCandidatePairId) {
              selectedPairId = r.selectedCandidatePairId;
            }
            // Older spec path: nominated+succeeded candidate-pair
            if (r.type === "candidate-pair" && r.nominated && r.state === "succeeded") {
              selectedPairId = r.id;
            }
          });
          if (selectedPairId) {
            const pair = stats.get(selectedPairId) as RTCStats & { localCandidateId?: string } | undefined;
            const localId = pair?.localCandidateId;
            if (localId) {
              const local = stats.get(localId) as RTCStats & { candidateType?: string } | undefined;
              const ct = local?.candidateType;
              if (ct === "host" || ct === "srflx" || ct === "prflx" || ct === "relay") {
                candidateType = ct;
              }
            }
          }
          this.state.ice.selectedCandidateType = candidateType;
          this.publish();
        } catch {
          /* getStats shape varies by browser; diagnostics are best-effort. */
        }
      }).catch(() => {});
    }
    this.publish();
  }

  private notice(message: string) {
    for (const listener of this.noticeListeners) listener(message);
  }

  private setStatus(next: CallStatus) {
    this.state.status = next;
    this.publish();
  }

  /** The signed-in user. The provider owns auth; the engine only needs the id. */
  setIdentity(userId: string | null) {
    if (this.myId === userId) return;
    this.myId = userId;
    /* Channels are authorized per user: a resolved session opens whatever the
       app already asked for, a lost one closes everything. */
    this.syncChannels();
    if (!userId && this.state.status !== "idle") {
      /* Signed out mid-call: there is nobody to bill the row to and no channel
         authorization left, so the call ends locally and quietly. */
      this.teardownMedia();
      this.releaseCallAttachment();
      this.resetState();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Conversation attachments                                            */
  /* ------------------------------------------------------------------ */

  /**
   * The conversations this device wants a call channel for, by reason.
   *
   * Two reasons, independently: `thread:<id>` is the chat page saying "I am
   * looking at this thread, it can ring", and `call:<id>` is a live call or ring
   * that must keep its handshake channel even after the user navigates away
   * from the thread that started it. A conversation stays attached while
   * anything still wants it.
   */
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
   * Reconcile the open channels with what is wanted right now.
   *
   * Declarative rather than attach/detach pairs because the identity arrives
   * asynchronously: the chat page registers its thread on mount, which is often
   * BEFORE `supabase.auth.getSession()` has answered, and an imperative attach
   * at that moment would silently open nothing — the user would then never hear
   * a ring on the very screen the call is for. Every input (a thread mounting, a
   * call starting, the session resolving) simply re-runs this.
   */
  private syncChannels() {
    if (!this.myId) {
      /* No session, no authorization to any topic. The requests stay on the
         list; the moment the identity lands this runs again and opens them. */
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

    /* Stale-ring convergence (server-side, not timer-side): call_logs is in
       the realtime publication and readable by participants, so when ANY
       device of either party settles the row — answered elsewhere, declined,
       or the expiry sweep closed it — every surface here stands down too.
       Without it, the overlay on the other device would offer "Accept" for a
       call that no longer exists. */
    const logChannel = supabase
      .channel(`call-logs-${conversationId}-${this.myId ?? "anon"}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "call_logs",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const row = payload.new as { status?: string };
          if (
            (this.state.status === "incoming" || this.state.status === "outgoing") &&
            this.state.conversationId === conversationId &&
            row.status &&
            row.status !== "ringing"
          ) {
            /* `answered` is not an ending — it is the opposite. The callee's
               Accept writes the row to `answered` from inside end_call_log
               before the answer signal reaches this side, and the DB commit can
               beat the broadcast. Treating that row as a finalization used to
               hang up the caller on the exact event of the callee picking up:
               "Call ended before it connected." Only a status that means the
               call is over may stand this surface down. */
            if (row.status === "answered") {
              this.debug("log: peer picked up (row answered)");
              return;
            }
            this.dismissIncomingAlerts();
            /* Only an un-answered leg is torn down by a remote finalization;
               a live call (answered) keeps running no matter what the log
               says — its own media/ICE state decides when it ends. */
            if (!this.answered) {
              this.debug("log: remote finalization, status =", row.status);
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

  /** The chat page's hook-in: "I am looking at this thread, it can ring." */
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
      (`answered`, `declined`, `missed`, …) is addressed by. */
  private mintCallId(): string {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
    /* Entropy-free fallback for ancient WebViews; uniqueness only needs to be
       good enough that one person's two attempts differ, and `uuid` type means
       the shape must parse. */
    const rand = () => Math.floor((1 + Math.random()) * 0x10000).toString(16).slice(1);
    return `${rand()}${rand()}-${rand()}-4${rand().slice(1)}-a${rand().slice(1)}-${rand()}${rand()}${rand()}`;
  }

  /**
   * Report an outcome to the server state machine (202609100006).
   *
   * `end_call_log` is the ONLY supported transition: it re-checks identity,
   * rejects illegal moves (a row already answered on another device cannot be
   * "declined" again) and fires missed-call notification/cancellation from
   * inside the same transaction. An illegal transition returns
   * `{ignored:true}` rather than an error — the machine working, not a fault.
   *
   * A database without the migration falls back to the legacy direct update
   * (one-shot, exactly like the old finalizeCallLog) so an un-migrated server
   * keeps the pre-0005 behavior instead of losing call bookkeeping entirely.
   */
  private reportOutcome = (
    outcome: "answered" | "declined" | "busy" | "canceled" | "missed" | "completed" | "failed"
  ) => {
    const callId = this.state.callId;
    if (!callId) return;
    if (outcome !== "answered") {
      if (this.finalized) return;
      this.finalized = true;
    }
    /*
     * The report is retried once, because its loss is the visible bug: a
     * network blip at hang-up time (the moment mobile links change over
     * most) used to leave the row open, and an open `answered` row is what
     * tells the next caller "they're on another call". The 10-minute server
     * window (202609120004) is the backstop; this is the fast half.
     */
    const attempt = (retry: boolean) => {
      void Promise.resolve(supabase.rpc("end_call_log", { p_call_id: callId, p_outcome: outcome }))
        .then(({ error }) => {
          if (!error) return;
          const missing =
            error.code === "PGRST202" || error.code === "42883" || /does not exist/i.test(error.message ?? "");
          if (missing && outcome !== "answered") {
            void Promise.resolve(
              supabase
                .from("call_logs")
                .update({ ended_at: new Date().toISOString(), missed: outcome === "missed" })
                .eq("id", this.callLogId)
            ).catch(() => {});
            return;
          }
          if (retry) {
            /* A rejected transition (the peer reached the server first) and
               a transient error both land here; only the second attempt is
               the last word — after it the server sweep and the other side's
               own transition converge the row. */
            setTimeout(() => attempt(false), 1_500);
          }
        })
        .catch(() => {
          if (retry) setTimeout(() => attempt(false), 1_500);
        });
    };
    attempt(true);
  };

  /** Pre-0005 databases only: a bare update against the row id, kept as the
      degraded path so an un-migrated server still records call ends the way it
      always did. With the migration applied, `reportOutcome` never reaches it
      (the RPC exists), and rows are keyed by call_id instead. */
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

  /** The one entry point every end/answer/decline uses: the server transition
      table when it exists, the legacy update when the RPC is missing. */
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

  private clearTimers() {
    for (const field of [
      "ringingTimeout",
      "ringExpiryTimeout",
      "receiptTimer",
      "iceRestartTimer",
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

  private stopIncomingVibration() {
    if (this.vibrationTimer) {
      clearInterval(this.vibrationTimer);
      this.vibrationTimer = null;
    }
  }

  private stopRemoteAudioRetry() {
    if (this.remoteAudioRetryTimer) {
      clearInterval(this.remoteAudioRetryTimer);
      this.remoteAudioRetryTimer = null;
    }
  }

  private startRemoteAudioRetry() {
    if (this.remoteAudioRetryTimer || !this.remoteAudioBlocked) return;
    this.remoteAudioRetryTimer = setInterval(() => {
      if (!this.remoteAudioBlocked || this.state.status === "idle" || !this.pc) {
        this.stopRemoteAudioRetry();
        return;
      }
      /* Each play() that is refused is harmless; the one that is accepted
         clears the flag (in resumeRemoteAudio) and stops the loop. */
      this.resumeRemoteAudio();
    }, 2_500);
  }

  private startIncomingVibration() {
    this.stopIncomingVibration();
    /* A triple pulse now, then on a 3s cadence for the life of the ring —
       the haptics module applies the user's vibration setting and the
       native/web fallback. Felt as much as heard. */
    vibrate([300, 250, 300]);
    this.vibrationTimer = setInterval(() => vibrate([300, 250, 300]), 3_000);
  }

  /**
   * Force-clear phantom ringing/answered rows for the current user — called on
   * unmount and resume.
   *
   * Only ever when the engine is idle. The RPC cancels EVERY non-terminal row
   * the user is part of, and the provider calls this from an unmount cleanup:
   * on Android a backgrounded WebView is unmounted routinely, so without this
   * guard, backgrounding the app during a live call marked the call `canceled`
   * server-side — the two people kept talking while their call log said it was
   * over, and the other side's row watcher saw a finalization arrive mid-call.
   * Phantom state is, by definition, a call nobody is on.
   */
  forceClearPhantom = async () => {
    const uid = this.myId;
    if (!uid) return;
    if (this.state.status !== "idle") return;
    try {
      await supabase.rpc("force_clear_my_calls", { p_user_id: uid });
    } catch {}
  };

  /** Media + peer-connection teardown. No signaling, no state change. */
  private teardownMedia() {
    stopRingTone();
    this.stopIncomingVibration();
    this.stopRemoteAudioRetry();
    this.clearTimers();
    // Tear down Web Audio analyser
    if (this.audioSource) {
      try { this.audioSource.disconnect(); } catch {}
      this.audioSource = null;
    }
    if (this.audioAnalyser) {
      try { this.audioAnalyser.disconnect(); } catch {}
      this.audioAnalyser = null;
    }
    if (this.audioContext) {
      try { void this.audioContext.close(); } catch {}
      this.audioContext = null;
    }
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.oniceconnectionstatechange = null;
      this.pc.ontrack = null;
      this.pc.onconnectionstatechange = null;
      this.pc.onsignalingstatechange = null;
      this.pc.close();
      this.pc = null;
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => track.stop());
      this.localStream = null;
    }
    if (this.remoteStream) {
      this.remoteStream.getTracks().forEach((track) => track.stop());
      this.remoteStream = null;
    }
    if (this.remoteAudio) {
      this.remoteAudio.srcObject = null;
      this.remoteAudio = null;
    }
    this.remoteAudioBlocked = false;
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
    this.state.videoEnabled = false;
    this.state.cameraOn = false;
    this.state.startedAt = null;
    this.state.peerName = null;
    this.state.peerAvatar = null;
    this.state.ice = { ...IDLE.ice };
    this.state.localStream = null;
    this.state.remoteStream = null;
    this.state.audioAnalyser = null;
    this.prewarmedIce = null;
    this.pendingPeerName = null;
    this.pendingPeerAvatar = null;
  }

  private resetState() {
    this.state.direction = null;
    this.state.conversationId = null;
    this.state.peerId = null;
    this.state.callId = null;
    this.state.minimized = false;
    this.state.peerName = null;
    this.state.peerAvatar = null;
    this.setStatus("idle");
  }

  /** Wire a Web Audio analyser to the LOCAL microphone stream so the UI can
      draw a voice waveform. Attached after the call connects (requires a
      non-suspended AudioContext, which on mobile must be created from a user
      gesture — Accept is exactly that). */
  private attachAudioAnalyser(stream: MediaStream) {
    try {
      const AC: typeof AudioContext =
        (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext!;
      const ctx = new AC();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.72;
      src.connect(analyser);
      this.audioContext = ctx;
      this.audioSource = src;
      this.audioAnalyser = analyser;
      if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    } catch {
      /* Audio analyser is cosmetic; it must never block a call. */
    }
  }

  /**
   * Every local ending goes through here: tear the media down, tell nobody
   * (the caller does that), release the call's channel and drop to idle.
   */
  private endLocalCall(releaseAttachment: boolean) {
    stopRingTone();
    if (this.receiptTimer) {
      clearInterval(this.receiptTimer);
      this.receiptTimer = null;
    }
    this.ringAckVisibility?.();
    this.ringAcknowledged = false;
    this.peerAlertsOff = false;
    this.state.remoteRinging = false;
    this.teardownMedia();
    if (releaseAttachment) this.releaseCallAttachment();
    this.resetState();
  }

  /** Retire any system-level "Incoming call" banner this browser still shows
      (web push path: the notification is tagged `call-<callId>` by the
      service worker). The server fires the FCM-side cancel for native
      devices; this covers the web, where no FCM is involved and the tab that
      received the push is the only place a stale banner could linger. */
  private dismissIncomingAlerts() {
    const callId = this.incomingCallId;
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.ready
      .then((registration) => {
        registration.active?.postMessage({
          type: "dismiss-notifications",
          tags: [callId ? `call-${callId}` : null].filter(Boolean),
        });
      })
      .catch(() => {});
  }

  /* ------------------------------------------------------------------ */
  /* The peer connection                                                 */
  /* ------------------------------------------------------------------ */

  private resumeRemoteAudio() {
    const audio = this.remoteAudio;
    if (!audio || !this.remoteAudioBlocked) return;
    void audio.play().then(
      () => {
        this.remoteAudioBlocked = false;
        this.stopRemoteAudioRetry();
      },
      () => {}
    );
  }

  private ensureRemoteAudio(): HTMLAudioElement {
    if (!this.remoteAudio) {
      const el = new Audio();
      el.autoplay = true;
      /* `playsInline` is honoured by the mobile WebViews and absent from
         some TS DOM lib versions — set it through a cast so the runtime
         behaviour is kept without depending on the type definition. */
      (el as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
      this.remoteAudio = el;
    }
    return this.remoteAudio;
  }

  /** The call connected. Both sides land here exactly once. */
  private markConnected() {
    if (this.state.status === "in_call") return;
    if (this.state.status !== "outgoing" && this.state.status !== "connecting" && this.state.status !== "reconnecting") return;
    this.answered = true;
    this.connected = true;
    this.iceRestarted = false;
    this.debug("connected");
    stopRingTone();
    if (this.connectWatchdog) {
      clearTimeout(this.connectWatchdog);
      this.connectWatchdog = null;
    }
    // Attach waveform analyser on first connect (user gesture already happened on Accept/Dial).
    if (!this.audioAnalyser && this.localStream) this.attachAudioAnalyser(this.localStream);
    this.state.startedAt = this.state.startedAt ?? Date.now();
    this.setStatus("in_call");
    this.updateIceDiagnostics();
    vibrate(HAPTIC.success);
  }

  /**
   * "Connecting…" must not be a permanent address.
   *
   * ICE fails quietly on symmetric NATs with no usable TURN, and the only
   * symptom is a spinner — which is precisely the bug this replaced. One
   * restart attempt early (stalled candidate pairs usually heal on the first
   * one), one last chance at the deadline, and if neither rescues it the call
   * ends with a sentence instead of hanging there until the user gives up.
   *
   * The budget runs from the ANSWER, not from the dial: a callee who picks up
   * at the end of the ring window must get the same chance to connect as one
   * who picks up immediately.
   */
  private armConnectWatchdog() {
    if (this.connectWatchdog) clearTimeout(this.connectWatchdog);
    this.connectWatchdog = setTimeout(() => {
      this.connectWatchdog = null;
      if (this.state.status === "in_call" || this.state.status === "idle") return;
      if (!this.iceRestarted && this.pc) {
        this.iceRestarted = true;
        this.debug("connecting: first ICE restart");
        this.attemptIceRestart(this.pc);
        /* The second and final window: the deadline, with no restart left. */
        this.connectWatchdog = setTimeout(() => {
          this.connectWatchdog = null;
          if (this.state.status === "in_call" || this.state.status === "idle") return;
          this.debug("connecting: gave up after restart", this.pc?.iceConnectionState);
          this.hangUp("We couldn't connect. Check your connection and try again.");
        }, Math.max(5_000, CONNECT_TIMEOUT_MS - CONNECT_RESTART_MS));
        return;
      }
      this.hangUp("We couldn't connect. Check your connection and try again.");
    }, CONNECT_RESTART_MS);
  }

  private attemptIceRestart = (pc: RTCPeerConnection) => {
    if (this.state.status === "idle") return;
    (async () => {
      try {
        const offer = await pc.createOffer({ iceRestart: true });
        await pc.setLocalDescription(offer);
        /* The restart flag is load-bearing: a mid-call offer from a peer
           the receiver sees as "idle" must not hijack the call (see
           signaling). */
        const restartCallId = this.incomingCallId ?? this.state.callId;
        void callSignaling.broadcast(this.state.conversationId ?? "", {
          event: "offer",
          user_id: this.myId ?? "",
          /* The id travels with the restart too: without it the peer cannot
             tell a renegotiation of the call in hand from the first offer of a
             call it is not in. */
          payload: { sdp: offer.sdp, restart: true, callId: restartCallId ?? undefined },
        });
      } catch {
        this.hangUp("Call ended. Check your connection and try again.");
      }
    })();
  };

  private wirePeerConnection(pc: RTCPeerConnection) {
    pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      const candidate = event.candidate.toJSON();
      /* Kept as well as sent. A callee that subscribed after our gathering
         finished never saw these, and re-sending them when their answer
         arrives is the difference between a call that connects and one that
         sits on "Connecting…" until someone hangs up. */
      this.sentCandidates.push(candidate);
      if (!this.state.conversationId || !this.myId) return;
      void callSignaling.broadcast(this.state.conversationId, {
        event: "ice",
        user_id: this.myId,
        payload: { candidate },
      });
    };

    pc.ontrack = (event) => {
      // Maintain a single remote MediaStream that collects all remote tracks
      // (audio + optional video) for the UI to render.
      const incomingStream = event.streams[0];
      if (incomingStream) {
        if (!this.remoteStream || this.remoteStream.id !== incomingStream.id) {
          this.remoteStream = incomingStream;
        }
      } else {
        if (!this.remoteStream) this.remoteStream = new MediaStream();
        this.remoteStream.addTrack(event.track);
      }
      const audio = this.ensureRemoteAudio();
      audio.srcObject = this.remoteStream;
      void audio.play().then(
        () => {
          this.remoteAudioBlocked = false;
          this.stopRemoteAudioRetry();
        },
        () => {
          /* Autoplay blocked. Not a dead call — the user is looking at a call
             surface with their finger on the screen, so the next tap (mute,
             speaker, minimize) is a gesture this can retry on. The retry
             timer covers the WebViews (Android's chief among them) whose
             policy refuses the play outright: a call that is connected but
             silent must not wait for the user to notice it is silent. */
          this.remoteAudioBlocked = true;
          this.startRemoteAudioRetry();
        }
      );
      this.publish();
    };

    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState;
      this.debug("iceConnectionState =", state);
      this.updateIceDiagnostics();
      /* "completed" counts as connected. Chrome reports `connected` then
         `completed` once every pair is checked, and some builds — Firefox on
         some networks, the Android WebView among them — report only
         `completed`. Waiting for the word "connected" alone is how a working
         call stayed stuck on "Connecting…". */
      if (state === "connected" || state === "completed") {
        this.markConnected();
        return;
      }
      /* Mid-restart checking is normal. If already in a call, show
         "Reconnecting…" briefly rather than hanging up. */
      if (state === "checking" && this.state.status === "in_call") {
        this.setStatus("reconnecting");
        return;
      }
      if (state === "disconnected" && (this.state.status === "connecting" || this.state.status === "in_call" || this.state.status === "reconnecting")) {
        if (this.state.status === "in_call") this.setStatus("reconnecting");
        /* A momentary "disconnected" usually heals on its own; give it the
           grace, then restart ICE rather than strand the call. */
        if (!this.iceRestartTimer) {
          this.iceRestartTimer = setTimeout(() => {
            this.iceRestartTimer = null;
            if (pc.iceConnectionState === "disconnected" && this.state.status !== "idle") {
              this.debug("disconnected beyond grace — restarting ICE");
              this.attemptIceRestart(pc);
            }
          }, ICE_DISCONNECT_GRACE_MS);
        }
        return;
      }
      if (state === "failed") {
        /* One restart, then the sentence. Restarting on every repeat of the
           same failed state is how a doomed pair gets retried forever. */
        if (!this.iceRestarted && this.state.status !== "idle") {
          this.iceRestarted = true;
          this.setStatus("reconnecting");
          this.attemptIceRestart(pc);
        } else if (this.state.status !== "idle") {
          this.hangUp("Call ended. Check your connection and try again.");
        }
      }
    };

    pc.onconnectionstatechange = () => {
      this.debug("connectionState =", pc.connectionState);
      this.updateIceDiagnostics();
      /* The aggregate state is the second opinion: a transport that reaches
         `connected` did so even if the ICE event was missed. */
      if (pc.connectionState === "connected") {
        this.markConnected();
        return;
      }
      /* `disconnected` here is not a verdict — it is the state ICE sits in
         while a restart is negotiated, and it very often returns to
         `connected` on its own. The ICE handler owns that grace window; the
         aggregate state only ends the call when it is truly `failed`. */
      if (pc.connectionState === "failed" && this.state.status !== "idle") {
        /* ICE restart ran and did not save it: end cleanly, with the log
           row closed, instead of leaving both sides ringing forever. */
        this.debug("connection failed, ending");
        this.hangUp("Call ended. Check your connection and try again.");
      }
    };

    pc.onsignalingstatechange = () => {
      this.debug("signalingState =", pc.signalingState);
      this.updateIceDiagnostics();
    };
  }

  private async acquireMedia(): Promise<MediaStream | null> {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      this.debug("getUserMedia(audio) failed:", (err as Error)?.name);
      this.notice(this.describeMediaError(err, "microphone"));
      return null;
    }
  }

  private async acquireCamera(): Promise<MediaStream | null> {
    try {
      return await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    } catch (err) {
      this.debug("getUserMedia(video) failed:", (err as Error)?.name);
      this.notice(this.describeMediaError(err, "camera"));
      return null;
    }
  }

  private describeMediaError(err: unknown, device: "microphone" | "camera"): string {
    const name = (err as DOMException)?.name;
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      return device === "microphone"
        ? "Microphone permission denied. Allow microphone access and try again."
        : "Camera permission denied. Allow camera access and try again.";
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return device === "microphone"
        ? "No microphone found on this device."
        : "No camera found on this device.";
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      return `The ${device} is already in use by another app.`;
    }
    if (name === "SecurityError") {
      return "Camera/microphone access requires a secure (HTTPS) connection.";
    }
    return `${device === "microphone" ? "Microphone" : "Camera"} unavailable. Check permissions and try again.`;
  }

  private broadcast(signal: Omit<CallSignal, "user_id"> & { payload?: CallSignal["payload"] }) {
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
   * Re-send the callee's answer while the call is still setting up.
   *
   * Backed off (1.5s, 3s, 4.5s) and self-cancelling: it stops the moment the
   * call connects, ends, or the retries run out. A caller that already applied
   * the first answer throws InvalidStateError on the duplicate — per spec, an
   * answer is not valid in the `stable` signaling state — and the handler
   * swallows exactly that, so a retry can never disturb a call that is fine.
   */
  private retransmitAnswer(pc: RTCPeerConnection, attempt = 1) {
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
      this.debug("answer: retransmit", attempt);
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

  /**
   * THE CALLEE'S DEVICE SAID IT IS RINGING.
   *
   * Called from two places on purpose: the realtime `ringing` signal (fast, can
   * be lost) and the `ringing_received_at` poll (slow, authoritative — it is a
   * committed column written by `acknowledge_call_ringing`). The native app has
   * done both since 2026-11-01; the web did neither, which is why a web dialer
   * announced "Ringing…" at the instant it SENT an invitation and went on
   * saying it while the other phone sat silent in a pocket.
   *
   * Guarded so a late receipt from an earlier attempt cannot claim this call,
   * and so a receipt that arrives after we already answered is a no-op.
   */
  private receiveRingingReceipt(callId: string | null | undefined) {
    if (!callId || callId !== this.state.callId) return;
    if (this.state.status !== "outgoing" || this.state.remoteRinging) return;
    this.state.remoteRinging = true;
    if (this.receiptTimer) {
      clearInterval(this.receiptTimer);
      this.receiptTimer = null;
    }
    this.publish();
    this.debug("startCall: the callee's phone is ringing");
  }

  /**
   * Re-read the receipt while we are still calling.
   *
   * A broadcast can be missed in exactly the moment it matters most: the callee
   * acknowledges while our channel is rejoining, or the tab was backgrounded
   * when it arrived. The column is the durable copy, and one indexed read of a
   * single row every 1.5 seconds for at most 30 seconds is cheaper than a call
   * that lies about a phone ringing.
   */
  private watchRingingReceipt(callId: string) {
    if (this.receiptTimer) clearInterval(this.receiptTimer);
    const read = async () => {
      if (this.state.status !== "outgoing" || this.state.remoteRinging || this.state.callId !== callId) return;
      try {
        const { data } = await supabase
          .from("call_logs")
          .select("call_id,status,ringing_received_at")
          .eq("call_id", callId)
          .maybeSingle();
        if (this.state.callId !== callId || this.state.status !== "outgoing") return;
        const row = data as { call_id?: string; status?: string; ringing_received_at?: string | null } | null;
        if (row?.status === "ringing" && row.ringing_received_at) {
          this.receiveRingingReceipt(row.call_id ?? callId);
        }
      } catch {
        /* Offline: keep "Calling…" — an unconfirmed ring is not a ring. */
      }
    };
    this.receiptTimer = setInterval(() => { void read(); }, RING_RECEIPT_POLL_MS);
    void read();
  }

  /**
   * THE CALLEE'S HALF: "this ring is on a screen, in front of a person."
   *
   * Only a *presented* ring counts — the native app sends this from
   * `Modal.onShow`, not from push arrival, and this engine sends it only while
   * the document is visible. A background tab that received a push has not
   * rung anything a human can see, and telling the caller it did would be the
   * exact lie this protocol exists to remove.
   */
  acknowledgeIncomingPresentation = () => {
    const { status, callId } = this.state;
    if (status !== "incoming" || !callId || this.ringAcknowledged) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    this.ringAcknowledged = true;
    this.broadcast({ event: "ringing", payload: { callId } });
    void Promise.resolve(supabase.rpc("acknowledge_call_ringing", { p_call_id: callId })).catch(() => {});
  };

  /** Ack now if the tab is visible, or the first moment it becomes visible. */
  private watchRingPresentation() {
    this.ringAckVisibility?.();
    const handler = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        this.acknowledgeIncomingPresentation();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handler);
      this.ringAckVisibility = () => {
        document.removeEventListener("visibilitychange", handler);
        this.ringAckVisibility = null;
      };
    }
    handler();
  }

  private handleSignal = (signal: CallSignal, conversationId: string, peerId: string) => {
    if (!signal || signal.user_id !== peerId) return;
    if (this.state.conversationId && this.state.conversationId !== conversationId) return;

    switch (signal.event) {
      case "ringing": {
        /* The peer's phone is ringing — not "the offer arrived". */
        this.receiveRingingReceipt(signal.payload?.callId ?? null);
        return;
      }
      case "offer": {
        const sdp = signal.payload?.sdp ?? null;
        const callId = typeof signal.payload?.callId === "string" ? signal.payload.callId : null;

        /* Answered from the global ring before any offer existed: this IS the
           offer we were waiting for — even a `restart` one, because a caller
           that had to re-gather candidates is still the same caller. Checked
           before the restart branch for exactly that reason: the restart branch
           answers without completing the accept, and the callee's own
           offer-wait timer would then end the call they just took. */
        if (this.awaitingOffer && this.state.status === "connecting") {
          this.debug("offer: the one we were waiting for");
          this.pendingOfferSdp = sdp;
          if (callId) this.incomingCallId = callId;
          void this.answerPendingOffer();
          return;
        }

        if (
          signal.payload?.restart &&
          (this.state.status === "connecting" || this.state.status === "in_call")
        ) {
          /* A restart for a call we are already in. Same call id, or a legacy
             peer that never sent one — either way it is a renegotiation of the
             connection in hand, not a second call. */
          if (!this.belongsToCurrentCall(callId)) return;
          const pc = this.pc;
          if (pc) {
            (async () => {
              try {
                await pc.setRemoteDescription({ type: "offer", sdp: signal.payload!.sdp! });
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                this.broadcast({ event: "answer", payload: { sdp: pc.localDescription?.sdp ?? "" } });
              } catch {
                /* A failed renegotiation is the old path; the next ICE
                   state will either heal it or end the call. */
              }
            })();
          }
          return;
        }

        /* Already ringing: the caller's retransmission, OR a second dialer.
           A retransmission refreshes the SDP (the newest one has the fullest
           candidate list) and keeps ringing — treating it as a second call
           would answer "busy" to the one call we are actually ringing for.
           A DIFFERENT call gets its verdict here, from the device itself:
           the server no longer treats a fresh ring as busy (a user who
           navigated to the call screen must not read as busy to their own
           retry), so without this signal the second dialer would ring for
           the full 45 seconds and then log a miss for a device that was
           busy, not absent. */
        if (this.state.status === "incoming") {
          const sameRing = !callId || !this.incomingCallId || callId === this.incomingCallId;
          if (!sameRing) {
            this.debug("offer: busy — already ringing for a different call");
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

        /* THE PICKUP RACE — the bug that made every answered call hang up.
         *
         * The caller re-sends its offer every two seconds for as long as it is
         * ringing. The instant this side taps Accept, its status becomes
         * "connecting", so the next retransmission (at most 2,000ms later)
         * arrives while the answer handshake is still in flight. The old code
         * fell through to the catch-all below and answered `busy` — to its own
         * call, on its own channel. The caller took that busy as a verdict,
         * wrote the row `canceled` and hung up: the callee had just picked up,
         * and the call died in their hand.
         *
         * A retransmission is not a second call. It is recognised three ways:
         * the call id it carries is the one this device is already handling,
         * the offer carries no id at all but we have already applied a remote
         * description for this conversation (the handshake is done), or the
         * status is "in_call". All are no-ops; the catch-all below is now only
         * for a genuinely different, concurrent call. */
        if (this.state.status === "connecting" || this.state.status === "in_call") {
          const knownCallId = this.incomingCallId ?? this.state.callId;
          const sameCall = callId && knownCallId ? callId === knownCallId : null;
          if (sameCall === true || (sameCall === null && this.pc?.remoteDescription)) {
            this.debug("offer: duplicate retransmission ignored while", this.state.status);
            return;
          }
        }

        if (this.state.status !== "idle") {
          this.debug("offer: busy verdict for", callId ?? "(no id)", "while", this.state.status);
          this.broadcast({
            event: "busy",
            payload: typeof signal.payload?.callId === "string" ? { callId: signal.payload.callId } : null,
          });
          return;
        }

        /* The SDP is kept only if the ring actually started: an offer that
           verifies to a dead call must not leave its SDP lying around for
           the next ring to answer with. */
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
        /* An answer to a call that is already over (or to a previous attempt on
           this channel) must not resurrect or re-configure anything. */
        if (!this.belongsToCurrentCall(answerCallId)) {
          this.debug("answer: ignored, different call");
          return;
        }
        if (pc && (this.state.status === "outgoing" || this.state.status === "connecting")) {
          void pc
            .setRemoteDescription({ type: "answer", sdp: signal.payload?.sdp ?? "" })
            .then(async () => {
              this.answered = true;
              if (this.state.status === "outgoing") {
                stopRingTone();
                this.setStatus("connecting");
              }
              this.debug("answer: remote description applied");
              this.armConnectWatchdog();
              /* They subscribed late, so they missed our gathering. */
              this.replayCandidates();
              await this.flushQueuedCandidates(pc);
            })
            .catch((err) => {
              this.debug("answer: setRemoteDescription failed", err?.name);
            });
        }
        return;
      }

      case "ice": {
        const candidate = signal.payload?.candidate;
        if (!candidate) return;
        const pc = this.pc;
        if (!pc || !pc.remoteDescription) {
          /* Arrived ahead of the handshake. Dropping it costs a slow start or
             a failed connect, so it waits in a queue that is flushed the
             moment the remote description is set. */
          this.queuedRemoteCandidates.push(candidate);
          return;
        }
        void pc.addIceCandidate(candidate).catch(() => {});
        return;
      }

      case "end": {
        /* The other side hung up. A live call completes; an unanswered one
           the peer walked away from is recorded CANCELED by whoever reaches
           the server first (the transition table drops the loser's write),
           never MISSED — "they left" is not "they missed it". */
        const endCallId = typeof signal.payload?.callId === "string" ? signal.payload.callId : null;
        /* Only THIS call may be ended by this signal. A hang-up from an
           earlier attempt still in flight used to be able to take down the
           call the two people had just connected. */
        if (!this.belongsToCurrentCall(endCallId)) {
          this.debug("end: ignored, different call");
          return;
        }
        /* Read before the teardown: endLocalCall resets `connected`, and the
           sentence below is about the call that just ended, not about the
           idle engine it leaves behind. */
        const wasConnected = this.connected;
        this.debug("end: peer hung up, connected =", wasConnected);
        this.settleCall(wasConnected ? "completed" : this.answered ? "failed" : "canceled");
        /* A callee receiving `end` while still ringing: the system banner is
           retired from the same place the server retires it (data-only FCM
           via notify-on-notification), but a browser without a service
           worker still needs the local close. */
        if (this.state.status === "incoming") this.dismissIncomingAlerts();
        this.endLocalCall(true);
        /* Say what actually happened. "Call ended." on a call that never
           carried audio teaches the user that the button is broken; the
           sentence below tells them to try again, which is the truth. */
        this.notice(wasConnected ? "Call ended." : "Call ended before it connected.");
        return;
      }

      case "busy": {
        /* Busy is a verdict on a DIAL, and only a dial. Once the peer's answer
           has landed — status "connecting" or a live call — the handshake is
           past the point where anyone else's busy can be about it, and a
           stray one used to be enough to hang up the call being set up. */
        const busyCallId = typeof signal.payload?.callId === "string" ? signal.payload.callId : null;
        if (this.state.status !== "outgoing" || !this.belongsToCurrentCall(busyCallId)) {
          this.debug("busy: ignored while", this.state.status);
          return;
        }
        /* Busy is not missed: the callee's device answered the signaling by
           refusing it. Record the attempt, skip the missed alert. */
        this.debug("busy: peer refused the dial");
        this.settleCall("canceled");
        this.endLocalCall(true);
        this.notice("They're on another call right now.");
        return;
      }

      case "decline": {
        /* The callee owns the authoritative `declined` transition. Reporting
           `canceled` here races that write and can win before the callee's RPC. */
        const declineCallId = typeof signal.payload?.callId === "string" ? signal.payload.callId : null;
        /* A decline only means something to a caller who is still ringing —
           an answered call cannot be declined, and a decline that raced the
           answer must lose. */
        if (this.state.status !== "outgoing" || !this.belongsToCurrentCall(declineCallId)) {
          this.debug("decline: ignored while", this.state.status);
          return;
        }
        this.debug("decline: peer declined");
        this.endLocalCall(true);
        this.notice("Call declined.");
        return;
      }
    }
  };

  private async flushQueuedCandidates(pc: RTCPeerConnection) {
    const queued = this.queuedRemoteCandidates;
    this.queuedRemoteCandidates = [];
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(candidate);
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
   *
   * Idempotent by call_id, because the same call routinely arrives twice —
   * the offer over broadcast and the row over postgres_changes — and a ring
   * that restarts its own tone halfway through is a bug people hear.
   *
   * A ring with no row of its own is verified against the server before it
   * takes the screen (the row is the call's only proof of life); a
   * row-derived ring is already gated on `is_read = false`, and the server
   * marks the row read the moment the call ends, so an unread row is a live
   * call.
   *
   * Resolves `true` when the ring is up (freshly shown, or already up for
   * this same call) and `false` when it was refused — no row, a row that is
   * already over, or a ring whose window passed. Callers gate the SDP and
   * any other state on that: an offer that does not start a ring must not
   * leave its SDP lying around for the next one to answer with.
   */
  async beginIncomingRing(ring: IncomingRing): Promise<boolean> {
    if (!ring.conversationId || !ring.callerId) return false;
    if (typeof ring.createdAt === "number" && Date.now() - ring.createdAt > RING_WINDOW_MS) return false;

    if (ring.callId && !ring.rowId) {
      const { data: row } = await supabase
        .from("call_logs")
        .select("status,started_at")
        .eq("call_id", ring.callId)
        .maybeSingle();
      if (!row) {
        this.debug("ring: no server row for this call — not ringing");
        return false;
      }
      if (TERMINAL_CALL_STATUSES.has(row.status as string)) {
        this.debug("ring: row already", row.status, "— not ringing");
        return false;
      }
      if (row.status === "ringing") {
        const startedAt: string | undefined = (row as { started_at?: string }).started_at;
        const startedMs = typeof startedAt === "string" ? Date.parse(startedAt) : NaN;
        if (Number.isFinite(startedMs) && Date.now() - startedMs > RING_WINDOW_MS) {
          this.debug("ring: the server's ring window passed — not ringing");
          return false;
        }
      }
    }
    // Store prefetched name/avatar for instant screen (no Supabase round trip)
    if (ring.callerName) this.pendingPeerName = ring.callerName;
    if (ring.callerAvatar) this.pendingPeerAvatar = ring.callerAvatar;
    // Pre-warm ICE servers so accept() doesn't wait on network
    if (!this.prewarmedIce) {
      this.prewarmedIce = getIceServers().catch(() => []);
      // fire-and-forget; accept() will await the same promise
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
        return true;
      }
      /* A different call, while one is already ringing or live. The device's
         busy verdict (in the offer path) is what tells the other side;
         nothing to render here. */
      return false;
    }

    this.state.conversationId = ring.conversationId;
    this.state.peerId = ring.callerId;
    this.state.direction = "incoming";
    this.state.callId = ring.callId;
    this.incomingCallId = ring.callId;
    this.state.peerName = ring.callerName ?? this.pendingPeerName ?? null;
    this.state.peerAvatar = ring.callerAvatar ?? this.pendingPeerAvatar ?? null;
    this.state.minimized = false;
    this.attachForCall(ring.conversationId, ring.callerId);
    this.setStatus("incoming");
    startRingTone();
    this.startIncomingVibration();
    this.ringAcknowledged = false;
    /* Tell the caller — and the server — that this ring is actually on a
       screen. Without this the caller cannot distinguish "their phone is
       ringing" from "we posted a push into the void". */
    this.watchRingPresentation();

    /* The same 30s the caller dials for, and the same 30s the receipt RPC
       accepts (`acknowledge_call_ringing`); the server's 60s sweep is only the
       backstop for a tab that died mid-ring. */
    const elapsed = typeof ring.createdAt === "number" ? Date.now() - ring.createdAt : 0;
    this.ringExpiryTimeout = setTimeout(() => {
      if (this.state.status !== "incoming") return;
      this.endLocalCall(true);
      this.notice("Missed call.");
    }, Math.max(0, RING_WINDOW_MS - elapsed));
    return true;
  }

  /**
   * Stand the ring down because its row is gone: marked read or deleted by
   * another device (answered on the phone in the other hand), declined there,
   * or retired by the server's expiry sweep.
   *
   * Silent on purpose. The user did not miss anything — they were the one who
   * acted, on another screen — and a toast explaining a screen that just
   * closed is noise.
   */
  cancelRing = (callId: string | null) => {
    if (this.state.status !== "incoming") return;
    /* The user has already pressed Accept and the media is still being set up —
       the status is still "incoming" through the permission prompt, but this
       ring is no longer the caller's to withdraw. A row that goes read at that
       moment (the same account acting on another device) must not tear down the
       call being built. */
    if (this.answering) return;
    if (callId && this.state.callId && this.state.callId !== callId) return;
    this.dismissIncomingAlerts();
    this.endLocalCall(true);
  };

  /**
   * Accept.
   *
   * Two shapes, one method. On the chat page the offer is already in hand and
   * the answer goes out immediately. Anywhere else the ring came from a
   * notification row, so there is no offer yet: the media comes up, the
   * conversation's channel is attached, and the caller's retransmitted offer —
   * within ~2s — is what gets answered. That wait is why `OFFER_WAIT_MS`
   * exists, and why the caller retransmits at all.
   */
  accept = async () => {
    if (this.state.status !== "incoming") return;
    /* Double-tap (or a stray ?answer=true alongside a manual tap) must not
       build a second peer connection under the first. */
    if (this.answering) return;
    this.answering = true;
    stopRingTone();
    this.stopIncomingVibration();
    if (this.ringExpiryTimeout) {
      clearTimeout(this.ringExpiryTimeout);
      this.ringExpiryTimeout = null;
    }

    const stream = await this.acquireMedia();
    if (!stream) {
      /* Decline by failing: tell the caller, and drop back to idle. */
      this.answering = false;
      this.broadcast({ event: "decline" });
      this.settleCall("declined");
      this.endLocalCall(true);
      return;
    }

    const iceServers = await (this.prewarmedIce ?? getIceServers());
    this.prewarmedIce = null;

    /* The waits above are long: the microphone prompt can sit on screen for
       seconds, and the ring can end under it (caller gave up, ring window
       closed). Building a peer connection on an engine that has already gone
       idle is how a call screen used to sit on "Connecting…" for a peer that
       had hung up — so the answer stops here instead. */
    if (this.isIdle()) {
      stream.getTracks().forEach((track) => track.stop());
      this.answering = false;
      return;
    }

    const pc = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 2 });
    this.pc = pc;
    this.localStream = stream;
    stream.getAudioTracks().forEach((track) => pc.addTrack(track, stream));
    this.wirePeerConnection(pc);

    /* Answering keeps the SAME full-screen call page up: the ring and the
       live call are one surface, and pickup only swaps its status and its
       buttons. Collapsing into the pill is the user's choice (the back
       button, or Send Message), never something that happens under a tap. */
    this.state.minimized = false;
    /* ANSWERED, from this instant — not from the moment the peer's `answer`
       signal comes back through the channel. Two reasons, both of them bugs
       that were real: (1) if the answer signal is lost, the retransmitted
       offer's fallback path and the connect watchdog would otherwise record a
       call the user took as CANCELED; (2) `answering` is what tells the rest of
       this class "a person is on this call now", so nothing may tear it down
       on a technicality. */
    this.answered = true;
    this.setStatus("connecting");
    this.debug("accept: answering, callId =", this.incomingCallId ?? this.state.callId ?? "(none)");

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
      /* This person picked up and no offer ever arrived: the row already says
         `answered`, so the honest ending is FAILED, not CANCELED. */
      this.settleCall(this.connected ? "completed" : "failed");
      this.broadcast({ event: "end" });
      this.endLocalCall(true);
      this.notice("The call ended before it connected.");
    }, OFFER_WAIT_MS);
  };

  /** The callee's answer, from whichever path delivered the offer. */
  private async answerPendingOffer() {
    const pc = this.pc;
    const sdp = this.pendingOfferSdp;
    if (!pc || !sdp) return;
    this.awaitingOffer = false;
    if (this.offerWaitTimer) {
      clearTimeout(this.offerWaitTimer);
      this.offerWaitTimer = null;
    }

    try {
      await pc.setRemoteDescription({ type: "offer", sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
    } catch {
      this.settleCall("declined");
      this.broadcast({ event: "decline" });
      this.endLocalCall(true);
      this.notice("Couldn't start the call.");
      return;
    }

    this.broadcast({
      event: "answer",
      payload: { sdp: pc.localDescription?.sdp ?? "", callId: this.incomingCallId ?? undefined },
    });
    /* And then a couple more times, because a single lost answer used to
       leave both sides on "Connecting…" with no way back. */
    this.retransmitAnswer(pc);
    /* Their gathering happened while we were elsewhere. */
    this.replayCandidates();
    await this.flushQueuedCandidates(pc);
    this.armConnectWatchdog();

    /* Answering is a server transition, not just a media state: it closes the
       callee's "ringing" leg (status -> answered), marks the incoming-call
       notification read, and cancels the ringing banner on every device this
       person owns. A PUSH NEVER AUTHORIZES THE CALL — this only lands for the
       user the row was addressed to (end_call_log re-checks), and it only
       changes state because they pressed Accept in a live, channel-authorized
       session. */
    if (this.incomingCallId) {
      const prior = this.state.callId;
      this.state.callId = this.incomingCallId;
      this.reportOutcome("answered");
      this.state.callId = prior ?? this.incomingCallId;
      this.publish();
      this.finalized = false; // the call is now LIVE; its end still has to be reported
      this.dismissIncomingAlerts();
    }
  }

  decline = () => {
    if (this.state.status !== "incoming") return;
    stopRingTone();
    this.stopIncomingVibration();
    this.broadcast({
      event: "decline",
      payload: this.incomingCallId ? { callId: this.incomingCallId } : null,
    });
    /* Declined is its own outcome, never a miss: the server writes
       `declined`, and the caller sees "Call declined" rather than "No
       answer". */
    if (this.incomingCallId) {
      if (!this.state.callId) this.state.callId = this.incomingCallId;
      this.reportOutcome("declined");
    }
    this.dismissIncomingAlerts();
    this.endLocalCall(true);
    vibrate(HAPTIC.warning);
  };

  /* ------------------------------------------------------------------ */
  /* Outbound call                                                       */
  /* ------------------------------------------------------------------ */

  startCall = async ({ conversationId, peerId }: { conversationId: string; peerId: string }) => {
    if (!this.myId || !conversationId || !peerId) return;
    if (this.state.status !== "idle") return;
    if (!requireOnline((message) => this.notice(message), "Calling")) return;
    primeRingAudio();

    /* ------------------------------------------------------------------
       Reserve the call with the SERVER first (start_call_log, 0005).
       ------------------------------------------------------------------
       Order matters three times over:
         * identity/friendship/block/ban checks happen before any microphone
           is opened, so a call that will be refused never blinks the recording
           indicator;
         * the row is created BEFORE the offer is broadcast, so the callee's
           push alert exists for a caller who navigates away one millisecond
           later — and it exists only for a call the server actually accepted;
         * the busy verdict comes from the same query, so the "They're busy"
           path needs no second round trip and no log entry at all.
       On a pre-0005 database the RPC is missing; fall through to the legacy
       table insert (same as before this change) so the app never loses calls
       to a pending migration. */
    const callId = this.mintCallId();
    let serverBusy = false;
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
        const receipt = (data ?? {}) as { status?: string; id?: string; alerted?: boolean };
        if (receipt.status === "busy") {
          serverBusy = true;
        } else {
          this.state.callId = callId;
          this.callLogId = receipt.id ?? null;
          /* `alerted` is the server saying whether it could raise ANY alert for
             this callee — its push settings, not our network (`start_call_log`
             inserts the incoming-call row only for a profile with call alerts
             on). False is the one case where "Ringing…" would be a fabrication
             before a single packet has been sent, so say it now, quietly, and
             keep dialing: the call still connects if their app is open. */
          if (receipt.alerted === false) {
            this.peerAlertsOff = true;
          }
        }
      }
    } catch {
      legacyInsert = true;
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

    /* Ringing starts BEFORE the microphone is opened. The permission prompt is
       a tap the user may take seconds to make, and every one of those seconds
       used to be spent behind a blank screen with the ring not started and the
       45-second clock not running: the callee was not being called yet, and the
       caller could not tell. The row already exists server-side (start_call_log
       ran first), so this is the honest state. */
    this.answered = false;
    this.state.remoteRinging = false;
    this.ringAcknowledged = false;
    this.setStatus("outgoing");
    startRingTone();
    /* One sentence, once, when the server has already told us the phone will
       stay silent. Not a toast per retry — this is the truth about THIS call. */
    if (this.peerAlertsOff) {
      this.notice("Their call alerts are off, so their phone may not ring.");
    }
    this.watchRingingReceipt(callId);
    /* THE DIAL CLOCK STARTS WITH THE RING — not after the microphone prompt and
       not after the ICE-server fetch.
       The old code armed this timer at the bottom of `startCall`, after
       `acquireMedia()` and `getIceServers()`: a permission prompt the user took
       ten seconds to answer, or a slow `/api/calls/turn-credentials`, silently
       bought the call that many extra seconds, which is why web "never hung up
       after 30 seconds" while the phone had stopped ringing long before. */
    if (this.ringingTimeout) clearTimeout(this.ringingTimeout);
    this.ringingTimeout = setTimeout(() => {
      if (this.state.status === "outgoing") this.hangUp(null, "timeout");
    }, OUTGOING_TIMEOUT_MS);
    this.debug("startCall: calling", callId);

    const stream = await this.acquireMedia();
    if (!stream) {
      /* Mic refused AFTER the server accepted: the ringing row exists, so it
         has to be closed, not orphaned. */
      stopRingTone();
      this.settleCall("canceled");
      this.endLocalCall(true);
      return;
    }

    const iceServers = await getIceServers();

    /* A STUN-only dial is a coin flip on carrier networks: two phones behind
       restrictive NATs have no path without a relay, and the only symptom of
       that is 25 seconds of "Connecting…" followed by a failure. The user
       deserves the sentence while the ring is still going, not after. */
    if (!iceServers.some((server) => String(server.urls ?? "").includes("turn:"))) {
      this.notice(
        "No call relay is configured on this server, so this call may not connect across different networks."
      );
    }

    /* The sheet is on screen from the first ring, so End is tappable while the
       microphone prompt is up; if it was tapped, this call is over and the
       stream that just arrived must not be wired into a fresh connection. */
    if (this.isIdle()) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    const pc = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 2 });
    this.pc = pc;
    this.localStream = stream;
    stream.getAudioTracks().forEach((track) => pc.addTrack(track, stream));
    this.wirePeerConnection(pc);

    let offerSdp = "";
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      offerSdp = pc.localDescription?.sdp ?? "";
    } catch {
      this.settleCall("canceled");
      this.endLocalCall(true);
      this.notice("Couldn't start the call.");
      return;
    }

    /* The call_id rides the offer so the callee can finalize THE SAME row on
       decline/answer instead of guessing by conversation. */
    this.broadcast({
      event: "offer",
      payload: { sdp: offerSdp, callId: legacyInsert ? undefined : callId },
    });

    /* And then it keeps riding it. A callee who is not on this chat page is
       not subscribed to this topic yet, so the single offer above would be
       the whole call for them — re-sent every two seconds, the newest copy is
       waiting whenever they tap Accept. */
    this.retransmitTimer = setInterval(() => {
      if (this.retransmitTimer && this.state.status !== "outgoing") {
        clearInterval(this.retransmitTimer);
        this.retransmitTimer = null;
        return;
      }
      /* Second guard on the same race: as soon as the peer's answer is applied
         the signaling state leaves `have-local-offer`, and re-sending the offer
         after that is what used to reach a callee who had just accepted and
         make it answer "busy" to the call it was already in. */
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
      /* Pre-0005 fallback, kept exactly as it behaved before: the row exists
         from the first ring, not from the connect. */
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
          this.callLogId = (data?.[0] as { id?: string } | undefined)?.id ?? null;
        })
        .catch(() => {});
    }

    /* The 45-second give-up was armed above, before the microphone opened —
       a phone gives up eventually, and the sweep server-side is the backstop
       if this timer never fires at all (tab killed, phone rebooted). */
  };

  /* ------------------------------------------------------------------ */
  /* Controls                                                            */
  /* ------------------------------------------------------------------ */

  /**
   * The app came back. Called by the provider on visibility/resume, because
   * a paused WebView (Android backgrounding, screen lock) kills the
   * transport WITHOUT firing the final state change — the engine wakes up
   * still "in_call" over a dead pipe, the timer still counting, no audio.
   *
   * If the transport is dead, the call is over: end it now, with the row
   * closed, instead of leaving a counting pill over a ghost. A transport
   * that merely reports "disconnected" gets the same grace-and-restart the
   * live path gets — the grace timer did not run while we were paused, so
   * it is armed here rather than waited for.
   */
  checkHealth = () => {
    if (this.state.status !== "in_call" && this.state.status !== "connecting") return;
    const pc = this.pc;
    if (!pc) return;
    if (pc.connectionState === "failed" || pc.iceConnectionState === "failed") {
      this.debug("resume: transport dead, ending the call");
      this.hangUp("Call ended.");
      return;
    }
    if (pc.iceConnectionState === "disconnected" && !this.iceRestartTimer) {
      this.iceRestartTimer = setTimeout(() => {
        this.iceRestartTimer = null;
        if (pc.iceConnectionState === "disconnected" && this.state.status !== "idle") {
          this.attemptIceRestart(pc);
        }
      }, ICE_DISCONNECT_GRACE_MS);
    }
  };

  /**
   * The local-side hangup. `notify` is shown to the local user; the peer
   * is told via the "end" signal.
   * `reason` distinguishes the two no-answer endings the server needs apart:
   * a 45-second give-up is MISSED (the callee gets the chat entry + alert);
   * hanging up first is CANCELED (chat entry only — a caller who changes
   * their mind is not a missed call).
   *
   * The outcome keys on `connected`, not `answered`: a call that was picked
   * up but never carried media is FAILED, so the log reads "couldn't connect"
   * instead of a duration for a conversation that did not happen.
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
    /* The transition table in end_call_log ignores anything illegal, so a
       callee pressing this (or a double hangup) converges on the server
       instead of fighting it. */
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
    this.resumeRemoteAudio();
    const nextEnabled = this.state.muted;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = nextEnabled;
    });
    this.state.muted = !nextEnabled;
    this.publish();
    vibrate(HAPTIC.tap);
  };

  private outputSwitching = false;
  toggleSpeaker = async () => {
    const audio = this.remoteAudio;
    if (!audio || !("setSinkId" in audio) || this.outputSwitching) return;
    this.outputSwitching = true;
    this.resumeRemoteAudio();
    try {
      const media = navigator.mediaDevices as MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> };
      let deviceId = "default";
      if (!this.state.speakerOn) {
        if (media.selectAudioOutput) deviceId = (await media.selectAudioOutput()).deviceId;
        else {
          const outputs = (await media.enumerateDevices()).filter(d => d.kind === "audiooutput" && d.deviceId && d.deviceId !== "communications" && d.deviceId !== "default");
          const speaker = outputs.find(d => /speaker|built.?in/i.test(d.label));
          if (!speaker) { this.state.speakerSupported = false; this.publish(); return; }
          deviceId = speaker.deviceId;
        }
      }
      await audio.setSinkId(deviceId);
      this.state.speakerOn = deviceId !== "default";
      this.publish();
      vibrate(HAPTIC.tap);
    } catch { /* Permission/device refusal does not claim that the output changed. */ }
    finally { this.outputSwitching = false; }
  };

  /**
   * Records that this call had a camera on it — `public.call_logs.call_type`
   * goes from 'audio' to 'video' (202610210001).
   *
   * The timeline has to be able to say "Video call", and the only honest
   * source for that is the server. It is written once per call, by a
   * participant, through a definer RPC that refuses finished calls: a client
   * cannot relabel history, and a late packet from a hung tab cannot rewrite a
   * call that already ended. A deployment without the migration simply keeps
   * the 'audio' default rather than failing the call.
   */
  private markVideoCall = (callId: string | null | undefined, attempt = 0) => {
    if (!callId || this.videoMarked.has(callId)) return;
    this.videoMarked.add(callId);
    void (async () => {
      try {
        const { error } = await supabase.rpc("set_call_video", { p_call_id: callId });
        if (!error) return;
        const missing =
          error.code === "PGRST202" ||
          error.code === "42883" ||
          /does not exist|Could not find the function/i.test(error.message ?? "");
        if (missing) {
          this.debug("call_type is not migration-ready; the row stays audio");
          return;
        }
        if (attempt < 2) {
          this.videoMarked.delete(callId);
          setTimeout(() => this.markVideoCall(callId, attempt + 1), 1200);
          return;
        }
        /* Not fatal: the call itself is unaffected, and the log keeps the
           truthful default rather than inventing the type locally. */
        this.debug("video call type was not recorded:", error.message);
      } catch {
        /* Offline or the RPC is unavailable: same outcome as above. The call
           is already a call; only its label is missing. */
      }
    })();
  };

  /**
   * Toggle the local camera. First enable acquires the camera, adds the video
   * track to the peer connection (triggers a renegotiation), and marks camera
   * on. Disable stops all camera tracks and removes them. Audio call still
   * works if camera is denied; only the video half fails.
   */
  toggleVideo = async () => {
    if (this.state.status === "idle") return;
    const pc = this.pc;
    const stream = this.localStream;
    if (!pc || !stream) return;
    this.resumeRemoteAudio();

    if (this.state.cameraOn) {
      // Turn camera off
      stream.getVideoTracks().forEach((t) => {
        t.stop();
        stream.removeTrack(t);
        const sender = pc.getSenders().find((s) => s.track === t);
        if (sender) void pc.removeTrack(sender);
      });
      this.state.cameraOn = false;
      this.state.videoEnabled = false;
      this.publish();
      vibrate(HAPTIC.tap);
      return;
    }

    // Turn camera on
    const cam = await this.acquireCamera();
    if (!cam) return;
    const videoTrack = cam.getVideoTracks()[0];
    if (!videoTrack) { cam.getTracks().forEach((t) => t.stop()); return; }
    stream.addTrack(videoTrack);
    const sender = pc.addTrack(videoTrack, stream);
    // Trigger renegotiation for the new track
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.broadcast({
        event: "offer",
        payload: { sdp: pc.localDescription?.sdp ?? "", restart: false, callId: this.incomingCallId ?? this.state.callId ?? undefined },
      });
    } catch (e) {
      this.debug("video renegotiation failed:", (e as Error)?.name);
      // Roll back
      stream.removeTrack(videoTrack);
      videoTrack.stop();
      if (sender) try { pc.removeTrack(sender); } catch {}
      return;
    }
    this.state.cameraOn = true;
    this.state.videoEnabled = true;
    /* The camera is live: this call is a video call from here on, and the
       timeline must say so after the thread is closed and reopened. */
    this.markVideoCall(this.incomingCallId ?? this.state.callId);
    this.publish();
    vibrate(HAPTIC.tap);
  };

  /** Navigate to chat / send message — exposed as an action the UI can route. */
  openMessageThread = (router: { push: (url: string) => void } | null = null) => {
    const cid = this.state.conversationId;
    if (!cid) return;
    this.setMinimized(true);
    if (router && typeof router.push === "function") {
      router.push(`/chat/${cid}`);
    }
    /* No window.location fallback: /chat/<id> is a claimed App Link, so a
       plain full-page navigation from a mobile browser would be hijacked
       into the native app mid-call. SPA navigation only. */
  };

  /** Collapse into the top pill, or expand back over the screen. */
  setMinimized = (minimized: boolean) => {
    if (this.state.status === "idle" || this.state.minimized === minimized) return;
    this.resumeRemoteAudio();
    this.state.minimized = minimized;
    this.publish();
    vibrate(HAPTIC.tap);
  };
}

export const callSession = new CallSession();
