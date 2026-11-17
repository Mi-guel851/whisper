/**
 * Optimistic-row animation identity (web).
 *
 * A sent emoji is first shown as a local row with a temporary id; when the
 * realtime echo (or the insert response) lands, that row is swapped for the
 * server row and its id changes. The swap must not restart the emoji
 * animation, and it must not look like a new message arrived, so the animated
 * renderer keys its playback on the id the row has *always* had.
 *
 * This map is in-memory only: nothing here is persisted, cached, sent, or
 * written to the message payload. It is bounded FIFO so a long session cannot
 * grow it without limit.
 */

const MAX_ALIASES = 512;

const aliases = new Map<string, string>();

/** Record that `serverId` is the same row the client rendered as `clientId`. */
export function rememberAnimationKey(serverId: string, clientId: string): void {
  if (!serverId || !clientId || serverId === clientId) return;
  if (aliases.has(serverId)) aliases.delete(serverId);
  aliases.set(serverId, clientId);
  while (aliases.size > MAX_ALIASES) {
    const oldest = aliases.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    aliases.delete(oldest);
  }
}

/** The stable key to animate under — the client id while one is remembered. */
export function animationKeyFor(id: string): string {
  return aliases.get(id) ?? id;
}

/** Forget an alias (message deleted): the next row with that id is new. */
export function forgetAnimationKey(id: string): void {
  aliases.delete(id);
}

export const __test = { size: () => aliases.size, clear: () => aliases.clear() };
