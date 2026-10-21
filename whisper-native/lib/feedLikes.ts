import { supabase } from "./supabase";
import { fillMissingLikeState, likeSummary, type LikeSummary } from "./feedLikeCore";
import type { FeedPost } from "./types";

/** Batch-fill direct root/ancestor like state after visibility checks. An
 * unsuccessful read leaves the fields unknown, never falsely unliked. */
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

/** Desired-state write: repeated inserts/deletes are no-ops, not errors. */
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

/** Server truth after an ignored insert / empty delete (including counts). */
export async function readPostLikeSnapshot(postId: string, viewerId: string): Promise<LikeSummary | null> {
  const { data, error } = await supabase.from("public_feed_likes")
    .select("post_id,user_id").eq("post_id", postId);
  if (error) {
    console.warn("[feed] Could not reconcile likes:", error.message);
    return null;
  }
  return likeSummary(data ?? [], viewerId);
}
