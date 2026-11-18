/** A finite, shared budget for actual artwork players, never a per-frame React loop.
 * Excess visible glyphs stay static; they do not accumulate pending work. */
export function createLottiePlaybackBudget(maxActive = 2, cooldownMs = 10000, historyLimit = 512) {
  const history = new Map<string, number>();
  const active = new Map<string, () => void>();
  return {
    claim(key: string, stop: () => void, now = Date.now()) {
      if (active.has(key) || active.size >= maxActive || now - (history.get(key) ?? -Infinity) < cooldownMs) return null;
      history.delete(key); history.set(key, now);
      while (history.size > historyLimit) history.delete(history.keys().next().value!);
      active.set(key, stop);
      let released = false;
      return () => { if (!released) { released = true; if (active.get(key) === stop) active.delete(key); } };
    },
    stopAll() { const stops = [...active.values()]; active.clear(); for (const stop of stops) stop(); },
    stats: () => ({ active: active.size, history: history.size }),
  };
}
