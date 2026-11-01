import { AppState, type AppStateStatus } from "react-native";
import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * THE NETWORK STATE LAYER — ONLINE / OFFLINE / RECONNECTING / SYNCING.
 *
 * WHY THIS IS HAND-ROLLED
 *
 * The textbook answer is `@react-native-community/netinfo`. It is not in
 * `package.json`, it is a native module, and adding it means every existing
 * development build on every tester's phone has to be rebuilt before the app
 * will launch — a hard failure for a project that ships APKs out-of-band. So
 * the state is derived from two signals the app already has, which turn out to
 * be better than a radio-state callback anyway:
 *
 *   1. REQUEST OUTCOMES. Every Supabase call goes through `reportReachable()` /
 *      `reportUnreachable()` (see `cached*` in `lib/offlineCache.ts` and the
 *      `withReachability` wrapper here). A `TypeError: Network request failed`
 *      is a *transport* failure and means offline; a Postgrest error with a
 *      message is an application-level failure and means the server answered,
 *      so the user is online even when the request failed. That distinction is
 *      one NetInfo cannot make and it is the one that matters: "the server
 *      refused" must never be treated as "the server is missing".
 *
 *   2. A PROBE. While offline — and only while offline — a lightweight GET
 *      against the Supabase auth health endpoint runs on a backoff
 *      (2s → 5s → 10s → 20s → 30s cap). When it succeeds the app transitions
 *      through RECONNECTING into SYNCING and every subscriber's `onReconnect`
 *      runs. Nothing polls while online; the last request outcome is the
 *      signal.
 *
 * WHAT THIS PREVENTS, CONCRETELY
 *
 * `lib/profile.ts#isProfileComplete` returned `false` when its query failed. On
 * a plane, that turned a signed-in, fully-onboarded account into a redirect to
 * /complete-profile — "server unavailable" read as "profile incomplete". The
 * network layer is what lets that call distinguish the two.
 */

export type NetworkState = "online" | "offline" | "reconnecting" | "syncing";

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || "";
const PROBE_URL = SUPABASE_URL ? `${SUPABASE_URL.replace(/\/$/, "")}/auth/v1/health` : "";
const PROBE_TIMEOUT_MS = 6000;
const BACKOFF_MS = [2_000, 5_000, 10_000, 20_000, 30_000] as const;

type Listener = () => void;

let state: NetworkState = "online";
let lastReachableAt = 0;
let reachableEpoch = 0;
let probeTimer: ReturnType<typeof setTimeout> | null = null;
let probeAttempt = 0;
let probing = false;
let started = false;

const listeners = new Set<Listener>();
const reconnectListeners = new Set<() => void>();

function setState(next: NetworkState) {
  if (state === next) return;
  state = next;
  for (const listener of [...listeners]) listener();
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
  if (error instanceof TypeError) return true;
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
    /network request failed/i.test(message) ||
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
  reachableEpoch += 1;
  lastReachableAt = Date.now();
  probeAttempt = 0;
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
    // SYNCING is a short, honest, transient flag: pending work is flushing.
    setTimeout(() => {
      if (state === "syncing") setState("online");
    }, 1200);
    return;
  }
  if (state !== "syncing") setState("online");
}

export function reportUnreachable(error?: unknown) {
  if (error !== undefined && !isTransportError(error)) {
    // The server answered (with a refusal). We are online.
    reportReachable();
    return;
  }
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
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(PROBE_URL, { method: "GET", signal: controller.signal });
    // Any HTTP answer at all means the network path works.
    if (response.status > 0) reportReachable();
    else if (reachableEpoch === evidenceAtStart) setState("offline");
  } catch {
    // An old radio request can reject after a newer message already reached
    // the server. That stale failure must not take the app offline again.
    if (reachableEpoch === evidenceAtStart && state !== "offline") setState("offline");
  } finally {
    clearTimeout(timer);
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(input, { ...init, signal: controller.signal });
    clearTimeout(timer);
    reportReachable();
    return response;
  } catch (error) {
    reportUnreachable(error);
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
  try {
    const result = await run();
    if (result && "error" in result) {
      if (result.error) reportUnreachable(result.error);
      else reportReachable();
    } else {
      reportReachable();
    }
    return result;
  } catch (error) {
    reportUnreachable(error);
    throw error;
  }
}

/** True when the last successful contact with the server was within `ms`. */
export function recentlyReachable(ms = 30_000): boolean {
  return Date.now() - lastReachableAt < ms;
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

  const handleAppState = (next: AppStateStatus) => {
    if (next !== "active") {
      if (probeTimer) clearTimeout(probeTimer);
      probeTimer = null;
      return;
    }
    /* Foreground work first — it is registered work the app already owes, and
       it must not depend on this layer's own diagnosis of the radio. A queued
       message drains on resume even when we still believe we are online. */
    runForegroundListeners();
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
    appStateSubscription?.remove();
    appStateSubscription = null;
    if (probeTimer) {
      clearTimeout(probeTimer);
      probeTimer = null;
    }
  };
}

/** Re-renders the caller whenever the state changes. */
export function useNetworkState(): NetworkState {
  return useSyncExternalStore(subscribeNetwork, getNetworkState, getNetworkState);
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
