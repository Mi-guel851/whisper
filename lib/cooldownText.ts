/**
 * Shared cooldown formatting — pure, client-safe. Used by the server routes
 * (which compute the remaining seconds) and by the countdown UIs (which only
 * display them). Kept separate from lib/serverRateLimit.ts because that module
 * imports next/server and must never reach a browser bundle.
 */

/** "1 minute 42 seconds" — the live countdown text both cooldown UIs show. */
export function formatCooldown(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes <= 0) return `${rest} second${rest === 1 ? "" : "s"}`;
  if (rest === 0) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  return `${minutes} minute${minutes === 1 ? "" : "s"} ${rest} second${rest === 1 ? "" : "s"}`;
}

/**
 * Live countdown hook state helper: given a retry-after in seconds, returns a
 * deadline timestamp for components to tick against.
 */
export function cooldownDeadline(retryAfterSeconds: number): number {
  return Date.now() + Math.max(1, Math.ceil(retryAfterSeconds)) * 1000;
}
