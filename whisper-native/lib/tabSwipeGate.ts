/**
 * WHISPER NATIVE — tab-swipe yield gate (touch-scoped blocks)
 *
 * Phase 2 widens the tab swipe from edge corridors to the full page
 * (lib/tabSwipe.ts). The horizontal children that live on tab pages —
 * people/featured/friends rails, chip rows, text inputs — must keep their
 * touches, so they are wrapped in `components/TabSwipeYield.tsx`, which
 * registers a block here for exactly the duration of one touch
 * (touch-down → touch-up/cancel). `components/TabSwipeNavigator.tsx`
 * mirrors this store into a shared value and fails its pan before
 * activation while a yield is held, so the rail scrolls / the input keeps
 * its selection handles and no tab switch can start from that touch.
 *
 * This is deliberately separate from `lib/swipeBackGate.ts`: that gate is
 * overlay-scoped (a sheet is open) and also blocks pushed-screen swipe-back,
 * while this one is touch-scoped and must never block swipe-back — a rail
 * on a pushed screen (friends hub, public feed) is wrapped only if it also
 * appears on a tab, and holding this gate there is harmless because the tab
 * pan only mounts around the `(tabs)` shell.
 *
 * The store is plain module state behind a useSyncExternalStore-shaped
 * interface, mirroring `swipeBackGate.ts`: no React Native imports, so it is
 * unit-testable in node. A held block auto-expires after
 * `TAB_SWIPE_YIELD_MAX_MS` as a wedge guard: if a touch-end is ever lost
 * (native view recycled mid-touch), tab swipe recovers on its own instead
 * of staying dead until relaunch.
 */

export const TAB_SWIPE_YIELD_MAX_MS = 15_000;

const holds = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
let yieldedSnapshot = false;
let counter = 0;

function emit() {
  const yielded = holds.size > 0;
  if (yielded === yieldedSnapshot) return;
  yieldedSnapshot = yielded;
  for (const listener of listeners) listener();
}

/** Hold the yield under `id` until `endTabSwipeYield(id)` or expiry. */
export function beginTabSwipeYield(id: string): void {
  const existing = holds.get(id);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    holds.delete(id);
    emit();
  }, TAB_SWIPE_YIELD_MAX_MS);
  /* Node (tests) must not be kept alive by a wedge-guard timer. */
  const maybeUnref = timer as unknown as { unref?: () => void };
  if (typeof maybeUnref.unref === "function") maybeUnref.unref();
  holds.set(id, timer);
  emit();
}

/** Release one previously registered yield. */
export function endTabSwipeYield(id: string): void {
  const timer = holds.get(id);
  if (!timer) return;
  clearTimeout(timer);
  holds.delete(id);
  emit();
}

/** True while any horizontal child owns the current touch. */
export function isTabSwipeYielded(): boolean {
  return holds.size > 0;
}

export function subscribeTabSwipeYield(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Snapshot for useSyncExternalStore — identity-stable between changes. */
export function getTabSwipeYieldSnapshot(): boolean {
  return yieldedSnapshot;
}

/** Next stable yield id for a component instance. */
export function nextTabSwipeYieldId(): string {
  counter += 1;
  return `tab-swipe-yield:${counter}`;
}
