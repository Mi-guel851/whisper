/** Native resources stop directly on blur/background, even if React freezes a
 * retained route. React state/animations are not the resource ownership gate. */
export function createMediaScope(initialActive = false) {
  let active = initialActive;
  const listeners = new Set<() => void>();
  return {
    isActive: () => active,
    setActive(next: boolean) {
      if (active === next) return;
      active = next;
      if (!active) for (const stop of [...listeners]) { try { stop(); } catch { console.warn("[media] Cleanup failed."); } }
    },
    subscribe(stop: () => void) {
      listeners.add(stop);
      if (!active) { try { stop(); } catch { console.warn("[media] Cleanup failed."); } }
      return () => { listeners.delete(stop); };
    },
  };
}
export type MediaScope = ReturnType<typeof createMediaScope>;
