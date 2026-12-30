import { useSyncExternalStore } from "react";

/**
 * THE FIRST REAL FRAME.
 *
 * There is no JS launch splash any more (the deliberate five-second floor was
 * removed 2026-12-31: "super speed fast performance like WhatsApp; remove the
 * loading splash screen, app opens immediately"). The OS splash
 * (expo-splash-screen, black ground) is the only launch surface, and the root
 * layout hides it the moment the first real destination has painted.
 *
 * This module is the one signal that survives that change: "a destination
 * route has actually painted a frame in this process". It exists for the
 * consumers that must not act over a not-yet-painted destination — chiefly
 * TermsGate, whose consent modal dismissing onto an unpainted dashboard is
 * how first open went blank black until background/foreground forced a
 * redraw (the blank-after-Agree bug). Gating consent on this signal keeps
 * that fix without resurrecting a timed splash phase.
 *
 * Module state, not React state, for the same reason the old launch gate was:
 * a provider remount above the shell must not un-paint a frame that already
 * painted. Once per JS process; a real cold start resets it naturally.
 */

let painted = false;
const listeners = new Set<() => void>();

/** Called by the root layout after the destination's first painted frame. */
export function markFirstFramePainted(): void {
  if (painted) return;
  painted = true;
  for (const listener of [...listeners]) listener();
}

export function isFirstFramePainted(): boolean {
  return painted;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useFirstFramePainted(): boolean {
  return useSyncExternalStore(subscribe, isFirstFramePainted, isFirstFramePainted);
}

/** Development and tests only — a shipping build never calls this. */
export function resetFirstFrameForTesting(): void {
  painted = false;
  for (const listener of [...listeners]) listener();
}
