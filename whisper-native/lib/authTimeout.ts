/**
 * A hard, shared budget for Supabase Auth operations in React Native.
 *
 * React Native's `fetch` has no reliable default timeout. `lib/supabase.ts`
 * already aborts auth/REST transport requests after this interval; this outer
 * promise race also bounds persisted-session reads and SDK initialization that
 * can wait before a network request is made. A timed-out operation is not
 * cancelled by the race, but the underlying fetch has its own AbortController
 * budget and any later settlement is safely observed by `Promise.race`.
 */
export const AUTH_REQUEST_TIMEOUT_MS = 10_000;

export class AuthRequestTimeoutError extends Error {
  readonly operation: string;
  readonly timeoutMs: number;

  constructor(operation: string, timeoutMs = AUTH_REQUEST_TIMEOUT_MS) {
    super(`${operation} timed out after ${Math.ceil(timeoutMs / 1000)} seconds.`);
    this.name = "AuthRequestTimeoutError";
    this.operation = operation;
    this.timeoutMs = timeoutMs;
  }
}

/** Resolve the Auth operation or reject it after the shared ten-second budget. */
export async function withAuthTimeout<T>(
  operation: string,
  request: () => PromiseLike<T>,
  timeoutMs = AUTH_REQUEST_TIMEOUT_MS
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timedOut = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new AuthRequestTimeoutError(operation, timeoutMs)), timeoutMs);
    });
    return await Promise.race([Promise.resolve().then(request), timedOut]);
  } catch (cause) {
    if (cause instanceof Error) throw cause;
    throw new Error(`${operation} failed: ${String(cause ?? "unknown error")}`);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Run async work started by `onAuthStateChange` through the same request
 * budget, reporting failures without making Supabase's auth event loop wait.
 */
export function observeAuthCallback(operation: string, result: unknown): void {
  if (!result || typeof (result as { then?: unknown }).then !== "function") return;
  void withAuthTimeout(operation, () => Promise.resolve(result)).catch((error) => {
    console.warn(`[auth] ${operation} failed:`, error);
  });
}
