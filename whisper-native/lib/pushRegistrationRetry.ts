/* Event-driven push registration. There is no polling or background service:
 * one initial attempt, then at most one in flight on a foreground/reconnect
 * event. A reconnect during a failed attempt gets one follow-up rather than
 * being lost. The foreground cooldown keeps ordinary app switching cheap. */
export const PUSH_FOREGROUND_RETRY_INTERVAL_MS = 30_000;
export const PUSH_RECONNECT_RETRY_INTERVAL_MS = 5_000;

type Subscribe = (listener: () => void) => () => void;

type RegistrationRetryOptions = {
  register: () => Promise<unknown>;
  onForeground: Subscribe;
  onReconnect: Subscribe;
  now?: () => number;
};

export function startPushRegistrationRetry(options: RegistrationRetryOptions): () => void {
  const now = options.now ?? Date.now;
  let stopped = false;
  let inFlight = false;
  let pendingReconnect = false;
  let lastAttempt = -Infinity;
  let lastReconnect = -Infinity;

  const attempt = async (reason: "initial" | "foreground" | "reconnect"): Promise<void> => {
    if (stopped) return;
    if (inFlight) {
      if (reason === "reconnect") pendingReconnect = true;
      return;
    }
    const time = now();
    if (reason === "foreground" && time - lastAttempt < PUSH_FOREGROUND_RETRY_INTERVAL_MS) return;
    if (reason === "reconnect" && time - lastReconnect < PUSH_RECONNECT_RETRY_INTERVAL_MS) return;
    if (reason === "reconnect") lastReconnect = time;
    lastAttempt = time;
    inFlight = true;
    let registered = false;
    try {
      registered = Boolean(await options.register());
    } catch {
      // Registration may have processed a token; never print the exception.
      console.warn("[push] registration retry failed");
    } finally {
      inFlight = false;
      const retry = pendingReconnect && !registered && !stopped;
      pendingReconnect = false;
      if (retry) void attempt("reconnect");
    }
  };

  const stopForeground = options.onForeground(() => { void attempt("foreground"); });
  const stopReconnect = options.onReconnect(() => { void attempt("reconnect"); });
  void attempt("initial");

  return () => {
    stopped = true;
    pendingReconnect = false;
    stopForeground();
    stopReconnect();
  };
}
