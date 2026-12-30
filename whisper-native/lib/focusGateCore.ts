/**
 * Focus gate for keep-alive tab screens (phase 4 structural).
 *
 * NativeTabs keeps every visited tab mounted, so a blurred tab's realtime /
 * local-store subscribers used to reconcile (DB re-reads, setState, list
 * repaints) for events nobody could see — competing with the focused tab
 * for the JS thread on every incoming message. The gate turns that into:
 * while blurred, subscribers only record that they are dirty; on focus the
 * screen reconciles exactly once. Badges and persistence live outside the
 * gate (root badge watcher, local-first sync), so correctness never waits
 * for a tab to be looked at.
 *
 * Pure and import-free so Node tests can load it directly.
 */
export type FocusGate = {
  /** True while the owning screen is focused. Starts blurred: a
   *  keep-alive tab can mount behind another tab, and its initial load
   *  (which runs outside the gate) must not be confused with live work. */
  readonly focused: boolean;
  readonly dirty: boolean;
  /** Record a focus change. Returns true when this focus must reconcile
   *  (the gate was dirty); the dirty flag is consumed by that answer. */
  setFocused(focused: boolean): boolean;
  /** An event arrived. Returns true when it may be applied immediately
   *  (focused); when blurred it only marks the gate dirty. */
  noteEvent(): boolean;
  /** Consume the dirty flag without a focus change (manual refresh). */
  consumeDirty(): boolean;
};

export function createFocusGate(): FocusGate {
  let focused = false;
  let dirty = false;
  return {
    get focused() {
      return focused;
    },
    get dirty() {
      return dirty;
    },
    setFocused(next: boolean): boolean {
      focused = next;
      if (!next || !dirty) return false;
      dirty = false;
      return true;
    },
    noteEvent(): boolean {
      if (focused) return true;
      dirty = true;
      return false;
    },
    consumeDirty(): boolean {
      const was = dirty;
      dirty = false;
      return was;
    },
  };
}
