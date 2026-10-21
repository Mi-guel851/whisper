import { toggleLike as toggleLikeRow } from "./feed";
import { readPostLikeSnapshot } from "./feedLikes";
import { registerIntentKind } from "./intentQueue";

/**
 * Feed intents registered with the global queue. Imported for its side effect
 * by the feed engagement hook, so the executor exists before any tap can queue.
 *
 * `feed.like` is desired-state: `desired === true` means "liked". `toggleLike`
 * takes the CURRENT state, so the call passes `!desired`. Replaying a
 * desired-state like twice is harmless (the insert treats a duplicate as already
 * done, and the delete of a missing row changes nothing).
 */
export const FEED_LIKE_KIND = "feed.like";

type LikeResult = { postId: string; ownerId: string; desired: boolean; count: number | null; liked: boolean };
const reconciledListeners = new Set<(result: LikeResult) => void>();
export function onFeedLikeReconciled(listener: (result: LikeResult) => void): () => void {
  reconciledListeners.add(listener);
  return () => { reconciledListeners.delete(listener); };
}

registerIntentKind(FEED_LIKE_KIND, async (postId, desired, ownerId) => {
  let changed: boolean;
  try {
    ({ changed } = await toggleLikeRow(postId, ownerId, !desired));
  } catch (error) {
    if ((error as { code?: string })?.code !== "23505" || !desired) throw error;
    const snapshot = await readPostLikeSnapshot(postId, ownerId);
    if (!snapshot?.liked) throw error;
    for (const listener of reconciledListeners) listener({ postId, ownerId, desired, ...snapshot });
    return;
  }
  if (changed) return;
  /* No row was changed: the outbox considers the desired state delivered, but
     its optimistic count must not keep a fictitious +1 or -1. */
  const snapshot = await readPostLikeSnapshot(postId, ownerId);
  for (const listener of reconciledListeners) listener({
    postId, ownerId, desired, count: snapshot?.count ?? null, liked: snapshot?.liked ?? desired,
  });
});
