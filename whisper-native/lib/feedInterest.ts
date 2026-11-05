/** Bounded visibility accounting, no frame callback or per-cell timers. The
 * caller schedules batched writes after scroll/navigation work settles. */
export type TrackedFeedInterestEvent = {
  post_id: string;
  kind: "read" | "skip";
  dwell_ms: number;
};

export function createFeedInterestTracker(
  emit: (events: TrackedFeedInterestEvent[]) => void,
  now = Date.now
) {
  const visible = new Map<string, number>();
  const recorded = new Set<string>();
  return {
    update(ids: string[]) {
      const current = new Set(ids);
      const at = now();
      const events: TrackedFeedInterestEvent[] = [];
      for (const [id, started] of visible) {
        if (!current.has(id)) {
          visible.delete(id);
          const elapsed = at - started;
          if (recorded.has(id) || elapsed < 450) continue;
          events.push({
            post_id: id,
            kind: elapsed >= 1500 ? "read" : "skip",
            dwell_ms: Math.min(120_000, Math.round(elapsed)),
          });
          recorded.add(id);
          if (recorded.size > 2000) recorded.delete(recorded.values().next().value!);
        }
      }
      for (const id of ids.slice(0, 30)) {
        if (!visible.has(id)) visible.set(id, at);
      }
      if (events.length) emit(events.slice(0, 40));
    },
    reset() {
      visible.clear();
      recorded.clear();
    },
  };
}
