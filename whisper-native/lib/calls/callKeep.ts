import { NativeModules, Platform, TurboModuleRegistry } from "react-native";

/**
 * THE ONE DOOR TO THE OS TELEPHONY LAYER.
 *
 * `react-native-callkeep` tells CallKit (iOS) and Telecom/ConnectionService
 * (Android) that a call exists, so the OS provides the ring presentation, the
 * lock-screen answer/decline affordances and the call audio session. It sits
 * ON TOP of Whisper's own call system: `lib/calls/callSession.ts` still owns
 * the state machine and WebRTC, `lib/calls/safeInCallManager.ts` still owns
 * audio routing, and the FCM + foreground-service path still delivers the ring
 * when the app is not on screen.
 *
 * Nothing else in the app imports `react-native-callkeep`.
 *
 * WHY THE MODULE IS LOADED LAZILY, NOT AT THE TOP OF THIS FILE
 *
 * `react-native-callkeep` builds a `NativeEventEmitter` from
 * `NativeModules.RNCallKeep` at import time. In Expo Go — and in any build
 * where the native module was not linked — that value is `undefined`, and on
 * iOS the emitter's constructor throws on a null module. A top-level import
 * from this file would therefore take down `app/_layout.tsx` and the whole
 * app before a single screen rendered. This is the same Expo Go boundary the
 * rest of the repo draws with `lib/safe*.ts`, kept in one file here so the
 * package has exactly one import site.
 *
 * Every entry point below is a no-op when the module is absent, and every
 * native call is wrapped: a CallKeep failure must never fail a call.
 */

type CallKeepModule = typeof import("react-native-callkeep")["default"];

/** The native side of the package, under either module system. */
function hasNativeCallKeep(): boolean {
  try {
    return (
      Boolean(TurboModuleRegistry.get("RNCallKeep")) ||
      Boolean((NativeModules as Record<string, unknown> | undefined)?.RNCallKeep)
    );
  } catch {
    return false;
  }
}

let resolved: CallKeepModule | null | undefined;

/** The loaded package, or null when this build cannot present OS calls. */
function callKeep(): CallKeepModule | null {
  if (resolved !== undefined) return resolved;
  resolved = null;
  if (Platform.OS !== "android" && Platform.OS !== "ios") return resolved;
  if (!hasNativeCallKeep()) return resolved;
  try {
    // Literal specifier on purpose: Metro resolves it statically, and the
    // guard above means it is only evaluated where the module is linked.
    const loaded = require("react-native-callkeep") as
      | { default?: CallKeepModule }
      | CallKeepModule;
    resolved = ((loaded as { default?: CallKeepModule })?.default ?? loaded) as CallKeepModule;
  } catch (error) {
    if (__DEV__) console.warn("[callkeep] module unavailable", error);
    resolved = null;
  }
  return resolved;
}

/**
 * Setup is asynchronous, and a ring can arrive on a cold start before it
 * resolves (the FCM ring is delivered while the bundle is still evaluating).
 * The promise is kept so a report can wait for the phone account instead of
 * being dropped.
 */
let setupPromise: Promise<boolean> | null = null;
let accountReady = false;
type OSCall = { active: boolean; registered: boolean };
const osCalls = new Map<string, OSCall>();
const endedCalls = new Set<string>();
let connectionEventsInstalled = false;

function watchConnectionCreation(module: CallKeepModule) {
  if (connectionEventsInstalled || typeof module.addEventListener !== "function") return;
  connectionEventsInstalled = true;
  const created = (payload: unknown) => {
    const uuid = (payload as { callUUID?: string } | null)?.callUUID;
    if (!uuid) return;
    // Telecom creates connections asynchronously. If hang-up won that race,
    // end the late connection too; never reactivate a finished call.
    try {
      if (endedCalls.has(uuid)) { module.endCall(uuid); return; }
      if (osCalls.get(uuid)?.active) module.setCurrentCallActive(uuid);
    } catch (error) { console.warn("[callkeep] connection state update failed", error); }
  };
  try {
    module.addEventListener("didDisplayIncomingCall", created);
    module.addEventListener("didReceiveStartCallAction", created);
  } catch (error) { console.warn("[callkeep] connection event subscription failed", error); }
}

/**
 * Call this ONCE at app launch, in `app/_layout.tsx`, before navigation.
 * Registers the CallKit provider (iOS) and the Telecom phone account
 * (Android). Idempotent: a second call is ignored.
 */
export function setupCallKeep(): void {
  if (setupPromise) return;
  const module = callKeep();
  if (!module) {
    setupPromise = Promise.resolve(false);
    return;
  }
  try {
    setupPromise = Promise.resolve(
      module.setup({
        ios: {
          appName: "Whisper",
          supportsVideo: false,
          maximumCallGroups: "1",
          maximumCallsPerCallGroup: "1",
          /* A Whisper call is not a phone call and must not appear in the
             phone app's recents. */
          includesCallsInRecents: false,
        },
        android: {
          alertTitle: "Phone Account Required",
          alertDescription: "Whisper needs a phone account to ring like a real call.",
          cancelButton: "Not now",
          okButton: "Allow",
          additionalPermissions: [],
          /* SELF-MANAGED. Whisper already owns its call UI (the full-screen
             ring and `InCallSheet`) and its own foreground service, so Android
             must not also draw a Telecom-owned call screen on top of them.
             Self-managed mode registers the connection — which is what buys
             the call audio session, the volume-key behaviour and the focus —
             while the presentation stays ours. */
          selfManaged: true,
          /* Do not tear down a live call when a JS reload happens in
             development; the state machine, not the bundle, owns the call. */
          endCallsWhenReactNativeStops: false,
        },
      })
    )
      .then(async () => {
        // CallKeep returns false for normal Android self-managed setup. It is
        // a "show account settings" result, not registration success.
        /* Android only (the API is a no-op elsewhere): marks the app able to
           receive calls so Telecom routes ringing to it. */
        if (Platform.OS === "android") {
          const available = await module.isConnectionServiceAvailable();
          const account = available && await module.hasPhoneAccount();
          if (!account) { setupPromise = null; return false; }
          module.setAvailable(true);
        }
        accountReady = true;
        watchConnectionCreation(module);
        return true;
      })
      .catch((error) => {
        setupPromise = null;
        console.warn("[callkeep] setup failed", error);
        return false;
      });
  } catch (error) {
    console.warn("[callkeep] setup failed", error);
    accountReady = false;
    setupPromise = null;
  }
}

/** True once `setupCallKeep()` has reported a usable phone account. */
export function isCallKeepReady(): boolean {
  return accountReady;
}

function reportOSCall(uuid: string, report: (module: CallKeepModule) => void): void {
  const module = callKeep();
  if (!module || !uuid || osCalls.has(uuid)) return;
  const entry: OSCall = { active: false, registered: false };
  endedCalls.delete(uuid);
  osCalls.set(uuid, entry);
  setupCallKeep();
  void (setupPromise ?? Promise.resolve(false)).then(async ready => {
    if (osCalls.get(uuid) !== entry) return; // ended while setup was pending
    if (!ready) { osCalls.delete(uuid); return; }
    if (Platform.OS === "android" && !await module.hasPhoneAccount()) {
      accountReady = false; setupPromise = null;
      osCalls.delete(uuid);
      console.warn("[callkeep] Android phone account is unavailable");
      return;
    }
    if (osCalls.get(uuid) !== entry) return;
    try {
      report(module);
      entry.registered = true;
      if (entry.active) module.setCurrentCallActive(uuid);
    } catch (error) {
      osCalls.delete(uuid);
      console.warn("[callkeep] call registration failed", error);
    }
  }).catch(error => {
    if (osCalls.get(uuid) === entry) osCalls.delete(uuid);
    accountReady = false; setupPromise = null;
    console.warn("[callkeep] registration unavailable", error);
  });
}

/** Register dialing as an outgoing Telecom/CallKit call, before media starts. */
export function reportOutgoingCall(uuid: string, handle: string, displayName: string): void {
  reportOSCall(uuid, module => module.startCall(uuid, handle, displayName, "generic", false));
}

/**
 * Tell the OS an incoming call has arrived. Called once per ring, from
 * `showRing()` in `CallSessionProvider`, with the UUID that call keeps for its
 * whole life.
 *
 * `handle` is the identifier the OS shows under the name (a number, normally).
 * `displayName` is the line the user actually reads.
 */
export function reportIncomingCall(
  callUUID: string,
  handle: string,
  displayName: string
): void {
  reportOSCall(callUUID, module => module.displayIncomingCall(callUUID, handle, displayName, "generic", false));
}

/**
 * Tell the OS the call was answered. Called when the session reaches
 * `in_call` — whether the answer came from the in-app button or from the
 * system call UI.
 */
export function reportCallAnswered(callUUID: string): void {
  const module = callKeep();
  if (!module || !callUUID) return;
  const entry = osCalls.get(callUUID);
  if (entry) {
    entry.active = true;
    if (!entry.registered) return;
  }
  try {
    module.setCurrentCallActive(callUUID);
  } catch (error) {
    console.warn("[callkeep] setCurrentCallActive failed", error);
  }
}

/**
 * Tell the OS the call ended. Called on every terminal path — decline,
 * hang-up, timeout, remote end — through the session's `idle` transition.
 */
export function reportCallEnded(callUUID: string): void {
  const module = callKeep();
  if (!module || !callUUID) return;
  const entry = osCalls.get(callUUID);
  osCalls.delete(callUUID);
  endedCalls.add(callUUID);
  while (endedCalls.size > 128) endedCalls.delete(endedCalls.values().next().value!);
  if (entry && !entry.registered) return;
  try {
    module.endCall(callUUID);
  } catch (error) {
    console.warn("[callkeep] endCall failed", error);
  }
}

/**
 * Register the OS-initiated actions. Returns the cleanup; call it on unmount.
 *
 * `answerCall` / `endCall` are what the lock-screen buttons emit on both
 * platforms. CallKeep exposes this through its supported `endCall` event;
 * the session guards make duplicate OS callbacks idempotent.
 */
export function subscribeCallKeepActions(callbacks: {
  onAnswer: (callUUID: string) => void;
  onDecline: (callUUID: string) => void;
  onEnd: (callUUID: string) => void;
}): () => void {
  const module = callKeep();
  if (!module) return () => {};

  const guard = (fn: (uuid: string) => void) => (payload?: { callUUID?: string }) => {
    try {
      fn(typeof payload?.callUUID === "string" ? payload.callUUID : "");
    } catch (error) {
      console.warn("[callkeep] action handler failed", error);
    }
  };

  const answer = guard(callbacks.onAnswer);
  /* endCall is the OS "end" action for outgoing/in-call calls too, not just
     a decline of a ringing one: routing it to onDecline made the system
     hang-up button a no-op once a call connected (decline() only acts on
     "incoming"), leaving mic/WebRTC running after the OS UI closed. */
  const end = guard(callbacks.onEnd);
  const handles: Array<{ remove?: () => void } | undefined> = [];

  try {
    handles.push(module.addEventListener("answerCall", answer));
    handles.push(module.addEventListener("endCall", end));

  } catch (error) {
    console.warn("[callkeep] could not subscribe to call actions", error);
  }

  return () => {
    for (const handle of handles) {
      try {
        handle?.remove?.();
      } catch {}
    }
    /* Belt and braces: `removeEventListener(type)` drops every listener of
       that type, which is also what covers a handle that never returned. */
    for (const type of ["answerCall", "endCall"] as const) {
      try {
        module.removeEventListener(type);
      } catch {}
    }
  };
}

/**
 * A UUID v4 for one call's OS identity.
 *
 * The same shape `callSession.mintCallId()` uses: `crypto.randomUUID` when
 * Hermes provides it, otherwise an RFC 4122 v4 string built from `Math.random`.
 * Kept here rather than adding `uuid` + `react-native-get-random-values` — a
 * native module whose only job would be randomness Hermes already has a path
 * to.
 */
export function mintCallUUID(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {}
  const rand = () => Math.floor((1 + Math.random()) * 0x10000).toString(16).slice(1);
  return `${rand()}${rand()}-${rand()}-4${rand().slice(1)}-a${rand().slice(1)}-${rand()}${rand()}${rand()}`;
}


/** Telecom must agree with AudioManager or it can restore the previous route. */
export async function routeOSCallSpeaker(speaker: boolean): Promise<void> {
  if (Platform.OS !== "android") return;
  const module = callKeep();
  const uuid = [...osCalls.entries()].find(([, call]) => call.active && call.registered)?.[0];
  if (!module || !uuid) return;
  try {
    let route = "Phone";
    if (!speaker) {
      const routes = await module.getAudioRoutes();
      route = routes.find((entry) => entry.name === "Bluetooth" || entry.name === "Headset")?.name ?? route;
    }
    await module.setAudioRoute(uuid, speaker ? "Speaker" : route);
  } catch { /* AudioManager is the fallback when Telecom has not created its connection yet. */ }
}
