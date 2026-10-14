import { toggleLike as toggleLikeRow } from "./feed";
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

registerIntentKind(FEED_LIKE_KIND, async (postId, desired, ownerId) => {
  await toggleLikeRow(postId, ownerId, !desired);
});
