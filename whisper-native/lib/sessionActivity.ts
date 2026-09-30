export const INACTIVITY_LIMIT_MS = 21 * 24 * 60 * 60 * 1000;
export const activityKey = (userId: string) => `whisper:last-active:${userId}`;

/** Unknown or corrupt timestamps must never turn a recoverable session into a logout. */
export function isInactive(lastActive: string | null, now = Date.now()): boolean {
  if (!lastActive) return false;
  const stamp = Number(lastActive);
  return Number.isFinite(stamp) && stamp > 0 && now >= stamp && now - stamp >= INACTIVITY_LIMIT_MS;
}
