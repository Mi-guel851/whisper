import type { FeedPost } from "./types";
import type { Intent } from "./intentQueueCore";

/** Reconstruct optimistic likes from server snapshots after a cold offline open. */
export function pendingFeedLikes(rows: Array<Pick<FeedPost, "id" | "like_count" | "viewer_liked">>, intents: Intent[], owner: string | null) {
  const posts = new Map(rows.map(row => [row.id, row]));
  return intents.flatMap(intent => {
    const row = posts.get(intent.targetId);
    if (!owner || intent.ownerId !== owner || intent.kind !== "feed.like" || !row) return [];
    const liked = Boolean(row.viewer_liked);
    const count = Math.max(0, Number(row.like_count) || 0);
    return [{ postId: row.id, liked: intent.desired,
      count: Math.max(0, count + Number(intent.desired) - Number(liked)),
      baseline: { liked, count } }];
  });
}
