import { useSyncExternalStore } from "react";

/**
 * THE LAUNCH GATE.
 *
 * WHY THIS IS A MODULE, NOT REACT STATE
 *
 * The splash used to be `useState(true)` inside `RootShell`. That is fine until
 * something above `RootShell` re-mounts — a theme provider keying on the
 * palette, an error boundary reset, a Fast Refresh in development, a
 * session-driven navigator swap on a real device — and then the launch
 * animation plays *again*, over a running app, in the middle of navigation.
 * That is the "splash reappears after login / when returning from a screen"
 * defect.
 *
 * Module state survives every remount inside the same JS process and is
 * naturally reset when the OS actually recreates the process (a real cold
 * start). That is exactly the required semantics: once per app open.
 *
 * THE TWO TIMERS
 *
 *   MIN_SPLASH_MS  ~1.4s. The launch choreography — the ambient bloom, the
 *                  wordmark settle, the dash filling — is authored to read as
 *                  intentional in this window. It used to be five seconds,
 *                  which the 2026-10 speed pass cut down to the cold-start
 *                  budget: the splash may never be the slow part of opening
 *                  the app. This is a floor, not a delay — everything the
 *                  launch actually waits for (the art decode, the first route
 *                  mount) is what releases it once the floor has passed.
 *   MAX_SPLASH_MS  9s. A hard ceiling. If session restore, the theme read or a
 *                  route mount has not reported ready by then, the app is
 *                  revealed anyway. A launch screen that outlives its welcome
 *                  is a bug, not a feature, and this is what guarantees the
 *                  splash can never become the permanent overlay.
 *
 * NEITHER IS A BLOCKING DELAY. `MIN_SPLASH_MS` is a deadline read by the
 * progress animation and the completion check; initialization runs concurrently
 * the whole time. Nothing awaits it.
 */

export const MIN_SPLASH_MS = 1_400;
export const MAX_SPLASH_MS = 9_000;

export type SplashPhase = "showing" | "hiding" | "done";

type State = {
  phase: SplashPhase;
  /** Milliseconds since the process's first React render. */
  startedAt: number;
};

/** Set once per JS process. Never reassigned after the first render. */
let startedAt: number | null = null;
let state: State = { phase: "showing", startedAt: 0 };
const listeners = new Set<() => void>();

function emit() {
  for (const listener of [...listeners]) listener();
}

function setPhase(phase: SplashPhase) {
  if (state.phase === phase) return;
  state = { ...state, phase };
  emit();
}

/** Called once, from the root layout's first render. Idempotent. */
export function markLaunch(): number {
  if (startedAt === null) {
    startedAt = Date.now();
    state = { phase: "showing", startedAt };
  }
  return startedAt;
}

export function launchStartedAt(): number {
  return startedAt ?? markLaunch();
}

export function elapsedSinceLaunch(): number {
  return Date.now() - launchStartedAt();
}

/**
 * The earliest moment the splash is allowed to leave.
 *
 * `stillLoading` is the "something genuinely has not resolved" input. The first
 * call after `MIN_SPLASH_MS` releases the splash; the `MAX_SPLASH_MS` ceiling
 * overrides it unconditionally.
 */
export function splashCanFinish(stillLoading: boolean): boolean {
  const elapsed = elapsedSinceLaunch();
  if (elapsed >= MAX_SPLASH_MS) return true;
  if (elapsed < MIN_SPLASH_MS) return false;
  return !stillLoading;
}

export function beginHide() {
  setPhase("hiding");
}

export function finish() {
  setPhase("done");
}

export function getPhase(): SplashPhase {
  return state.phase;
}

export function getSnapshot(): State {
  return state;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSplashPhase(): SplashPhase {
  return useSyncExternalStore(subscribe, getPhase, getPhase);
}

/**
 * Restarts the gate. Development and tests only — a shipping build never calls
 * this outside of the process starting.
 */
export function resetLaunchGateForTesting() {
  startedAt = null;
  state = { phase: "showing", startedAt: 0 };
  emit();
}
