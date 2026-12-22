import { useEffect, useRef } from "react";

/**
 * WHISPER NATIVE — swipe-back gate (overlay blocks)
 *
 * While ANY modal surface owns the screen — bottom sheet, morph sheet,
 * popup modal, feed drawer, photo viewer, emoji panel, photo editor — an
 * edge swipe must not pop the screen underneath it. The surfaces register a
 * block for as long as they are visible (`useSwipeBackBlock`); the
 * swipe-back pan checks the gate at touch-down (components/
 * SwipeBackScreen.tsx) and fails before it can activate, so the overlay
 * keeps the touch and nothing pops.
 *
 * The store is plain module state behind a useSyncExternalStore-shaped
 * interface: no React Native imports, so it is unit-testable in node and
 * safe to import from any component, including the sheets themselves.
 */

const blocks = new Set<string>();
const listeners = new Set<() => void>();
let blockedSnapshot = false;
let counter = 0;

function emit() {
  const blocked = blocks.size > 0;
  if (blocked === blockedSnapshot) return;
  blockedSnapshot = blocked;
  for (const listener of listeners) listener();
}

/** Hold the gate closed under `id` until `releaseSwipeBack(id)`. */
export function blockSwipeBack(id: string): void {
  if (blocks.has(id)) return;
  blocks.add(id);
  emit();
}

/** Release one previously registered block. */
export function releaseSwipeBack(id: string): void {
  if (!blocks.delete(id)) return;
  emit();
}

/** True while at least one overlay is holding the gate. */
export function isSwipeBackBlocked(): boolean {
  return blocks.size > 0;
}

export function subscribeSwipeBackBlocked(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Snapshot for useSyncExternalStore — identity-stable between changes. */
export function getSwipeBackBlockedSnapshot(): boolean {
  return blockedSnapshot;
}

/**
 * Block swipe-back on the host screen while `active` is true. One stable id
 * per component instance; released on deactivate and on unmount, so a sheet
 * that unmounts mid-animation can never wedge the gate shut.
 */
export function useSwipeBackBlock(active: boolean): void {
  const idRef = useRef<string | null>(null);
  if (idRef.current === null) {
    counter += 1;
    idRef.current = `swipe-back-block:${counter}`;
  }
  useEffect(() => {
    if (!active) return;
    const id = idRef.current as string;
    blockSwipeBack(id);
    return () => releaseSwipeBack(id);
  }, [active]);
}
