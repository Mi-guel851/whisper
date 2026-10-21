/**
 * ONE WRITE PER KEY AT A TIME.
 *
 * Feed buttons are optimistic: the icon flips on the frame the finger lands, and
 * the request follows. That is the right feel, but it makes a fast double-tap
 * dangerous for any action whose server call is a *toggle*:
 *
 *   tap 1  reads `saved = false` → flips the UI to true → sends "save"
 *   tap 2  runs before React re-renders, still reads `saved = false`
 *          → flips the UI to true again → sends "save" again
 *
 * The second call does not undo the first — it repeats it. The row ends up saved
 * once while the count the user saw moved twice, or (for a delete-style toggle)
 * the server ends in the opposite state to the button. The same hazard exists for
 * reposts and poll votes, and it is exactly the "duplicate likes/comments/
 * reposts" class of bug that a retry-heavy mobile network makes easy to hit.
 *
 * This helper is the smallest correct answer: a per-key in-flight latch. A tap
 * that arrives while its key is still writing is *ignored* rather than queued —
 * queuing would replay the stale intent the user has already moved past, and a
 * debounce would still let two intents through after the window.
 *
 * It is deliberately not a general-purpose mutex: no waiting, no ordering, no
 * promises. Callers `begin` (which returns false when the key is busy) and
 * `end` in a `finally`, so a thrown request can never wedge a button.
 */

export type PendingActions = {
  /** True while a write for `key` is in flight. */
  isPending: (key: string) => boolean;
  /** Claims `key`. Returns false when a write is already in flight. */
  begin: (key: string) => boolean;
  /** Releases `key`. Safe to call when it was never claimed. */
  end: (key: string) => void;
  /** How many keys are writing — used by tests and diagnostics. */
  size: () => number;
};

export function createPendingActions(): PendingActions {
  const pending = new Set<string>();
  return {
    isPending: (key) => pending.has(key),
    begin: (key) => {
      if (!key || pending.has(key)) return false;
      pending.add(key);
      return true;
    },
    end: (key) => {
      pending.delete(key);
    },
    size: () => pending.size,
  };
}
