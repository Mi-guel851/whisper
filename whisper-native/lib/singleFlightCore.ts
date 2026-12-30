/**
 * SINGLE-FLIGHT, WITH A FRESHNESS WINDOW.
 *
 * Several independent triggers can ask for the same load in the same moment
 * (screen focus + AppState foreground + reconnect all fire together when a
 * phone wakes). Running the load once per trigger multiplies network and
 * JS-thread work for an identical answer; joining the in-flight promise is
 * the fix.
 *
 * The window matters as much as the joining: a load that started long ago
 * may be reading state from before whatever just changed, so a caller that
 * arrives after `maxAgeMs` starts a fresh load instead of joining a stale
 * one. Callers that just committed a mutation (unlock, unblock) pass
 * `force` — even a just-started load may predate their write.
 *
 * Pure and import-free so Node tests can load it directly.
 */
export type SingleFlight = {
  run: <T>(key: string, task: () => Promise<T>, options?: { force?: boolean }) => Promise<T>;
};

export function createSingleFlight(options?: {
  maxAgeMs?: number;
  now?: () => number;
}): SingleFlight {
  const maxAgeMs = options?.maxAgeMs ?? 1_500;
  const now = options?.now ?? Date.now;
  let inFlight: { key: string; startedAt: number; promise: Promise<unknown> } | null = null;

  return {
    run<T>(key: string, task: () => Promise<T>, runOptions?: { force?: boolean }): Promise<T> {
      if (
        !runOptions?.force &&
        inFlight &&
        inFlight.key === key &&
        now() - inFlight.startedAt <= maxAgeMs
      ) {
        return inFlight.promise as Promise<T>;
      }
      const promise = task();
      const entry = { key, startedAt: now(), promise: promise as Promise<unknown> };
      inFlight = entry;
      const clear = () => {
        if (inFlight === entry) inFlight = null;
      };
      /* Both branches handled: a rejected load must not leave a poisoned
         entry that every later caller joins and re-throws. */
      promise.then(clear, clear);
      return promise;
    },
  };
}
