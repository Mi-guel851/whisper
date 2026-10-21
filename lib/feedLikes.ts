"use client";

import { supabase } from "@/lib/supabase/client";
import { fillMissingLikeState, likeSummary, type LikeSummary } from "@/lib/feedLikeCore";
import type { FeedPost } from "@/lib/feed";

/** Direct post lookups (root and ancestor permalinks) bypass the ranked RPC.
 * Hydrate ONLY visible posts and ONLY missing like fields, in one batch. A
 * refused read leaves the state unknown, not an invented zero or false. */
export async function hydrateMissingFeedLikes(posts: FeedPost[], viewerId: string | null): Promise<FeedPost[]> {
  const missing = posts.filter((post) =>
    !post.id.startsWith("pending-") &&
    (typeof post.like_count !== "number" || typeof post.viewer_liked !== "boolean")
  );
  if (!missing.length) return posts;
  const ids = [...new Set(missing.map((post) => post.id))];
  const { data, error } = await supabase.from("public_feed_likes")
    .select("post_id,user_id").in("post_id", ids);
  if (error) {
    console.warn("[feed] Could not hydrate direct post likes:", error.message);
    return posts;
  }
  const filled = new Map(fillMissingLikeState(missing, data ?? [], viewerId).map((post) => [post.id, post]));
  return posts.map((post) => filled.get(post.id) ?? post);
}

/** Idempotent desired-state write. Returning rows distinguishes a new row from
 * a duplicate ignored by ON CONFLICT (or a delete of an already absent row).
 * A 23505 on some *other* constraint still throws; do not blanket-ignore it. */
export async function writeFeedLike(postId: string, userId: string, desired: boolean): Promise<{ changed: boolean }> {
  const result = desired
    ? await supabase.from("public_feed_likes")
      .upsert({ post_id: postId, user_id: userId }, { onConflict: "post_id,user_id", ignoreDuplicates: true })
      .select("post_id")
    : await supabase.from("public_feed_likes")
      .delete().eq("post_id", postId).eq("user_id", userId).select("post_id");
  if (result.error) throw result.error;
  return { changed: (result.data?.length ?? 0) > 0 };
}

/** Count and own-state from the same read after a no-op. If it fails, the
 * caller keeps the last known count rather than presenting a fake zero. */
export async function readPostLikeSnapshot(postId: string, viewerId: string): Promise<LikeSummary | null> {
  const { data, error } = await supabase.from("public_feed_likes")
    .select("post_id,user_id").eq("post_id", postId);
  if (error) {
    console.warn("[feed] Could not reconcile likes:", error.message);
    return null;
  }
  return likeSummary(data ?? [], viewerId);
}
