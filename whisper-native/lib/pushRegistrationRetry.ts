/* Event-driven registration plus three finite retries while active/reachable.
 * There is no permanent JS polling or background service. A reconnect during
 * a failed attempt gets one follow-up; foreground churn remains throttled. */
export const PUSH_FOREGROUND_RETRY_INTERVAL_MS = 30_000;
export const PUSH_RECONNECT_RETRY_INTERVAL_MS = 5_000;

type Subscribe = (listener: () => void) => () => void;

type RegistrationRetryOptions = {
  register: () => Promise<unknown>;
  onForeground: Subscribe;
  onReconnect: Subscribe;
  now?: () => number;
  canRetry?: () => boolean;
  schedule?: (work: () => void, ms: number) => () => void;
};

export function startPushRegistrationRetry(options: RegistrationRetryOptions): () => void {
  const now = options.now ?? Date.now;
  let stopped = false;
  let inFlight = false;
  let pendingReconnect = false;
  let lastAttempt = -Infinity;
  let lastReconnect = -Infinity;
  let retryIndex = 0;
  let cancelRetry: (() => void) | null = null;
  const schedule = options.schedule ?? ((work, ms) => { const timer = setTimeout(work, ms); return () => clearTimeout(timer); });
  const retryDelays = [8000, 30000, 120000];

  const attempt = async (reason: "initial" | "foreground" | "reconnect" | "retry"): Promise<void> => {
    if (stopped) return;
    if (inFlight) {
      if (reason === "reconnect") pendingReconnect = true;
      return;
    }
    const time = now();
    if (reason === "foreground" && time - lastAttempt < PUSH_FOREGROUND_RETRY_INTERVAL_MS) return;
    if (reason === "reconnect" && time - lastReconnect < PUSH_RECONNECT_RETRY_INTERVAL_MS) return;
    if (reason === "reconnect") lastReconnect = time;
    cancelRetry?.(); cancelRetry = null;
    if (reason !== "retry") retryIndex = 0;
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
      else if (registered) retryIndex = 0;
      else if (!stopped && options.canRetry?.() && retryIndex < retryDelays.length) {
        cancelRetry = schedule(() => {
          cancelRetry = null;
          if (!stopped && options.canRetry?.()) void attempt("retry");
        }, retryDelays[retryIndex++]);
      }
    }
  };

  const stopForeground = options.onForeground(() => { void attempt("foreground"); });
  const stopReconnect = options.onReconnect(() => { void attempt("reconnect"); });
  void attempt("initial");

  return () => {
    stopped = true;
    cancelRetry?.(); cancelRetry = null;
    pendingReconnect = false;
    stopForeground();
    stopReconnect();
  };
}

