import { AppState, NativeEventEmitter, NativeModules, type AppStateStatus } from "react-native";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { ConnectivityDetail } from "./connectivityCore";
import { runResume } from "./resumeCoordinator";

/** One shared network state. Android system callbacks restore connectivity
 * immediately; bounded probes cover older binaries and uncertain networks.
 * Transport errors cannot override newer validated-network/server evidence. */

export type NetworkState = "online" | "offline" | "reconnecting" | "syncing";

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || "";
const PROBE_URL = SUPABASE_URL ? `${SUPABASE_URL.replace(/\/$/, "")}/auth/v1/health` : "";
const PROBE_TIMEOUT_MS = 6000;
const BACKOFF_MS = [1_000, 2_000, 3_000, 5_000] as const;

type Listener = () => void;

let state: NetworkState = "online";
let lastReachableAt = 0;
let reachableEpoch = 0;
let probeTimer: ReturnType<typeof setTimeout> | null = null;
let probeAttempt = 0;
let probing = false;
let activeProbe: AbortController | null = null;
let nativeConnected: boolean | null = null;
let nativeInternetValidated: boolean | null = null;
let started = false;

const listeners = new Set<Listener>();
const reconnectListeners = new Set<() => void>();
const detailListeners = new Set<Listener>();

/**
 * The finer transport picture (see connectivityCore): distinguishes no
 * radio, radio-without-internet, internet-with-dead-backend and reachable.
 * The coarse NetworkState above keeps its existing meaning for every
 * current consumer; this detail is additive and starts at "unknown" —
 * the optimistic initial "online" state must not masquerade as proof.
 */
let connectivityDetail: ConnectivityDetail = { transport: "unknown", internet: "unknown", backend: "unknown" };
function setConnectivityDetail(patch: Partial<ConnectivityDetail>) {
  const next: ConnectivityDetail = { ...connectivityDetail, ...patch };
  if (
    next.transport === connectivityDetail.transport &&
    next.internet === connectivityDetail.internet &&
    next.backend === connectivityDetail.backend
  )
    return;
  connectivityDetail = next;
  for (const listener of [...detailListeners]) {
    try { listener(); } catch { console.warn("[net] detail listener failed"); }
  }
}
export function getConnectivityDetail(): ConnectivityDetail {
  return connectivityDetail;
}
export function subscribeConnectivity(listener: Listener): () => void {
  detailListeners.add(listener);
  return () => {
    detailListeners.delete(listener);
  };
}

function setState(next: NetworkState) {
  if (state === next) return;
  state = next;
  for (const listener of [...listeners]) {
    try { listener(); } catch { console.warn("[net] state listener failed"); }
  }
}

export function getNetworkState(): NetworkState {
  return state;
}

export function subscribeNetwork(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isOnline(): boolean {
  return state === "online" || state === "syncing";
}

/**
 * Registers work that should run the moment connectivity returns.
 *
 * Returns an unsubscribe. Used by the outbox, by the feed's silent refresh and
 * by the conversation screen's reconciliation — all three need "tell me when I
 * can talk to the server again", and none of them should be polling for it.
 */
export function onReconnect(listener: () => void): () => void {
  reconnectListeners.add(listener);
  return () => {
    reconnectListeners.delete(listener);
  };
}

function runReconnectListeners() {
  for (const listener of [...reconnectListeners]) {
    try {
      listener();
    } catch (error) {
      console.warn("[net] reconnect listener failed:", error);
    }
  }
}

const foregroundListeners = new Set<() => void>();

/**
 * Registers work that should run every time the app returns to the foreground.
 *
 * Different question from `onReconnect`, and a different answer: a phone that
 * was in a pocket for twenty minutes may come back with the radio restored (so
 * nothing looks broken, and `onReconnect` correctly never fires) while work
 * queued before the break is still waiting. The outbox is the consumer — see
 * `startOutbox`. Listeners must be cheap: this runs on every resume, and it runs
 * even while the app believes it is online.
 */
export function onForeground(listener: () => void): () => void {
  foregroundListeners.add(listener);
  return () => {
    foregroundListeners.delete(listener);
  };
}

function runForegroundListeners() {
  for (const listener of [...foregroundListeners]) {
    try {
      listener();
    } catch (error) {
      console.warn("[net] foreground listener failed:", error);
    }
  }
}

/** True when an error came from the transport rather than from the server. */
export function isTransportError(error: unknown): boolean {
  if (!error) return false;
  // A programming TypeError is not evidence that the radio went offline.
  // PostgREST often wraps a rejected fetch in a plain { message, details }
  // object. String(object) is only "[object Object]", so those network
  // failures used to be mistaken for server answers and trigger long fallback
  // chains instead of the offline/cache path.
  const message = error instanceof Error
    ? error.message
    : typeof error === "object" && typeof (error as { message?: unknown }).message === "string"
      ? (error as { message: string }).message
      : String(error);
  return (
    /network (?:request )?(?:failed|failure|error|send interrupted)/i.test(message) ||
    /fetch failed/i.test(message) ||
    /failed to fetch/i.test(message) ||
    /timeout/i.test(message) ||
    /timed out/i.test(message) ||
    /unable to resolve host/i.test(message) ||
    /connection (refused|reset|closed)/i.test(message) ||
    /socket/i.test(message) ||
    /aborted/i.test(message) ||
    /ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN/i.test(message)
  );
}

/**
 * A Supabase/Postgrest result is reachable evidence when it carries any error
 * the server authored — a message, a code, a status — as opposed to no answer
 * at all. `{ data: null, error: null }` (a failed `.single()` returning nothing)
 * is also a server answer.
 */
export function reportReachable() {
  if (nativeConnected === false) return;
  restoreConnection(true);
}

function restoreConnection(serverAnswered: boolean) {
  reachableEpoch += 1;
  if (serverAnswered) lastReachableAt = Date.now();
  setConnectivityDetail({
    transport: "connected",
    internet: "online",
    backend: serverAnswered ? "reachable" : connectivityDetail.backend,
  });
  probeAttempt = 0;
  activeProbe?.abort();
  if (probeTimer) {
    clearTimeout(probeTimer);
    probeTimer = null;
  }
  if (state === "offline" || state === "reconnecting") {
    // We were down and the server just answered: go through RECONNECTING so
    // the UI can show "Back online — syncing" instead of snapping silently.
    setState("reconnecting");
    setState("syncing");
    // Consumers may send immediately; isOnline() must already be true.
    runReconnectListeners();
    /* Coordinated catch-up (sync, inbox repair, badges) runs staggered
       behind the immediate flushes above, coalesced with any foreground
       pass in the same burst — see lib/resumeCoordinator.ts. */
    runResume("reconnect");
    // SYNCING is a short, honest, transient flag: pending work is flushing.
    setTimeout(() => {
      if (state === "syncing") setState("online");
    }, 1200);
    return;
  }
  if (state !== "syncing") setState("online");
}

export function reportUnreachable(error?: unknown, evidenceAtStart?: number) {
  if (evidenceAtStart !== undefined && evidenceAtStart !== reachableEpoch) return;
  // An Android-validated Internet connection is stronger evidence than a
  // single failed backend request. Screens still receive that request error.
  if (nativeInternetValidated === true) return;
  if (error !== undefined && !isTransportError(error)) {
    // The server answered (with a refusal). We are online.
    reportReachable();
    return;
  }
  setConnectivityDetail({
    backend: "unreachable",
    transport: nativeConnected === false ? "offline" : connectivityDetail.transport,
    /* A validated connection already returned above, so reaching here with
       one means the failure is the backend's, not the transport's. */
    internet: nativeConnected === false ? "offline" : connectivityDetail.internet,
  });
  if (state === "offline") {
    scheduleProbe();
    return;
  }
  setState("offline");
  scheduleProbe();
}

/**
 * Marks the start of a flush. Screens read this to render a quiet "Syncing…"
 * chip rather than a spinner — the app stays fully usable while it runs.
 */
export function beginSync() {
  if (state === "online") setState("syncing");
}

export function endSync() {
  if (state === "syncing") setState("online");
}

function scheduleProbe() {
  if (AppState.currentState === "background" || AppState.currentState === "inactive") return;
  if (!PROBE_URL || probing) return;
  if (probeTimer) return;
  const delay = BACKOFF_MS[Math.min(probeAttempt, BACKOFF_MS.length - 1)];
  probeAttempt += 1;
  probeTimer = setTimeout(() => {
    probeTimer = null;
    void probe();
  }, delay);
}

async function probe() {
  if (!PROBE_URL || probing) return;
  probing = true;
  const evidenceAtStart = reachableEpoch;
  const controller = new AbortController();
  activeProbe = controller;
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(PROBE_URL, { method: "GET", signal: controller.signal });
    // Any HTTP answer at all means the network path works.
    if (response.status > 0) reportReachable();
    else if (reachableEpoch === evidenceAtStart) {
      setConnectivityDetail({ backend: "unreachable" });
      setState("offline");
    }
  } catch {
    // An old radio request can reject after a newer message already reached
    // the server. That stale failure must not take the app offline again.
    if (reachableEpoch === evidenceAtStart && state !== "offline") {
      setConnectivityDetail({
        backend: "unreachable",
        internet: nativeConnected === false ? "offline" : connectivityDetail.internet,
      });
      setState("offline");
    }
  } finally {
    clearTimeout(timer);
    if (activeProbe === controller) activeProbe = null;
    probing = false;
    // Scheduling while probing=true silently discarded every subsequent probe.
    if (state === "offline") scheduleProbe();
  }
}

/** Pending sends can check now instead of waiting for the idle 30s backoff. */
export function checkConnectionNow() {
  if (isOnline() || AppState.currentState === "background" || AppState.currentState === "inactive") return;
  if (probeTimer) clearTimeout(probeTimer);
  probeTimer = null;
  void probe();
}

/**
 * `fetch` with a timeout, reporting the outcome to this layer.
 *
 * Use it for every direct `fetch` in the app (Cloudinary uploads, the
 * translation helper, push registration). Supabase's own client cannot be
 * wrapped here, so the `withReachability` helper below covers those call sites.
 */
export async function reachableFetch(input: RequestInfo, init?: RequestInit, timeoutMs = 20_000) {
  const evidenceAtStart = reachableEpoch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(input, { ...init, signal: controller.signal });
    clearTimeout(timer);
    reportReachable();
    return response;
  } catch (error) {
    reportUnreachable(error, evidenceAtStart);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Instruments any async Supabase call with reachability reporting.
 *
 * Supabase resolves with `{ data, error }` instead of rejecting, so a raw
 * `await supabase.from(...)` gives `reportReachable` no chance to see a
 * Postgrest failure — and gives `reportUnreachable` no chance to see a dead
 * radio. This wrapper reads both shapes.
 */
export async function withReachability<T extends { error?: { message?: string } | null }>(
  run: () => PromiseLike<T>
): Promise<T> {
  const evidenceAtStart = reachableEpoch;
  try {
    const result = await run();
    if (result && "error" in result) {
      if (result.error) reportUnreachable(result.error, evidenceAtStart);
      else reportReachable();
    } else {
      reportReachable();
    }
    return result;
  } catch (error) {
    reportUnreachable(error, evidenceAtStart);
    throw error;
  }
}

/** True when the last successful contact with the server was within `ms`. */
export function recentlyReachable(ms = 30_000): boolean {
  return Date.now() - lastReachableAt < ms;
}

type NativeConnectivity = {
  start(): void; stop(): void; refresh(): void;
  addListener(eventName: string): void; removeListeners(count: number): void;
};
function observeNativeConnectivity(): () => void {
  const native = NativeModules?.WhisperConnectivity as NativeConnectivity | undefined;
  if (!native || typeof NativeEventEmitter !== "function") return () => {};
  const subscription = new NativeEventEmitter(native).addListener("WhisperConnectivityChanged", (event: {connected?: boolean; validated?: boolean}) => {
    if (typeof event?.connected !== "boolean") return;
    nativeConnected = event.connected;
    nativeInternetValidated = event.validated === true;
    setConnectivityDetail({
      transport: event.connected ? "connected" : "offline",
      /* Connected-but-unvalidated is its own honest state: the radio is up
         but internet reachability is not yet proven. Never upgrade it to
         "online" on association alone. */
      internet: nativeInternetValidated ? "online" : event.connected ? "unknown" : "offline",
      backend: event.connected ? connectivityDetail.backend : "unknown",
    });
    if (!nativeConnected) reportUnreachable(new TypeError("Network request failed"));
    else if (nativeInternetValidated) restoreConnection(false);
    else checkConnectionNow();
  });
  try { native.start(); } catch { /* Keep the bounded probe fallback. */ }
  return () => {
    subscription.remove();
    try { native.stop(); } catch { }
    nativeConnected = null; nativeInternetValidated = null;
  };
}

let appStateSubscription: ReturnType<typeof AppState.addEventListener> | null = null;

/**
 * Starts the layer. Idempotent — safe to call from more than one provider.
 *
 * On foreground the probe runs immediately if the app believes it is offline,
 * because the commonest real-world transition is "phone came out of a tunnel".
 */
export function startNetworkMonitor(): () => void {
  if (started) return () => {};
  started = true;
  const stopNative = observeNativeConnectivity();

  const handleAppState = (next: AppStateStatus) => {
    if (next !== "active") {
      if (probeTimer) clearTimeout(probeTimer);
      probeTimer = null;
      return;
    }
    /* Foreground work first — it is registered work the app already owes, and
       it must not depend on this layer's own diagnosis of the radio. A queued
       message drains on resume even when we still believe we are online. */
    try { (NativeModules?.WhisperConnectivity as NativeConnectivity | undefined)?.refresh(); } catch { }
    runForegroundListeners();
    runResume("foreground");
    if (state === "offline") {
      probeAttempt = 0;
      if (probeTimer) {
        clearTimeout(probeTimer);
        probeTimer = null;
      }
      void probe();
    }
  };

  appStateSubscription = AppState.addEventListener("change", handleAppState);

  return () => {
    started = false;
    stopNative();
    activeProbe?.abort();
    appStateSubscription?.remove();
    appStateSubscription = null;
    if (probeTimer) {
      clearTimeout(probeTimer);
      probeTimer = null;
    }
  };
}

const subscribeNever = () => () => {};
const getOnlineState = (): NetworkState => "online";

/**
 * Re-renders the caller whenever the state changes.
 *
 * `enabled: false` is for recycled timeline rows (see components/Avatar):
 * they must not each hold a subscription that re-renders them on every
 * connectivity flip mid-fling. A disabled caller reads a constant "online"
 * and never re-renders for network reasons; the hook order is unchanged.
 */
export function useNetworkState(enabled = true): NetworkState {
  const subscribe = useCallback(
    (listener: Listener) => (enabled ? subscribeNetwork(listener) : subscribeNever()),
    [enabled]
  );
  const getSnapshot = useCallback(
    () => (enabled ? getNetworkState() : getOnlineState()),
    [enabled]
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useIsOnline(): boolean {
  const current = useNetworkState();
  return current === "online" || current === "syncing";
}

/**
 * Runs `effect` every time connectivity is restored, including the first time
 * after mount if the app is already online. Kept separate from `onReconnect`
 * so screens can use a stable callback reference without re-subscribing.
 */
export function useReconnect(effect: () => void) {
  const ref = useRef(effect);
  ref.current = effect;
  useEffect(() => {
    return onReconnect(() => ref.current());
  }, []);
}
