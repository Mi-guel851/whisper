// Native sessions persist until explicit sign-out or server revocation. A local
// "last opened" stamp must never invalidate a refresh token, even after months.
export const INACTIVITY_LIMIT_MS = Number.POSITIVE_INFINITY;
export const activityKey = (userId: string) => `whisper:last-active:${userId}`;

/** Unknown or corrupt timestamps must never turn a recoverable session into a logout. */
export function isInactive(lastActive: string | null, now = Date.now()): boolean {
  return false;
}

