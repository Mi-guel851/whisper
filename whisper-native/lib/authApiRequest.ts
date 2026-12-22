import { AUTH_REQUEST_TIMEOUT_MS, withAuthTimeout } from "./authTimeout";

/**
 * Bounded auth API mutations, including response-body consumption. No retries:
 * a timeout is inconclusive, never evidence that a security change succeeded.
 * Aborting releases the transport even when React Native's fetch stalls.
 */
export async function authApiRequest(
  operation: string,
  url: string,
  options: Omit<RequestInit, "signal">,
  timeoutMs = AUTH_REQUEST_TIMEOUT_MS,
): Promise<{ ok: boolean; status: number; error: string | null }> {
  const controller = new AbortController();
  try {
    return await withAuthTimeout(operation, async () => {
      const response = await fetch(url, { ...options, signal: controller.signal });
      const body: unknown = await response.json().catch(() => null);
      const error = body && typeof body === "object" && "error" in body && typeof body.error === "string"
        ? body.error : null;
      return { ok: response.ok, status: response.status, error };
    }, timeoutMs);
  } finally {
    controller.abort();
  }
}
