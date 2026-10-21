/** Fill only missing direct-read like fields. RPC rows already carry their own
 * counts/choice, so a side query must never overwrite an authoritative value. */
export type LikeRow = { post_id: string; user_id: string };
export type LikeSummary = { count: number; liked: boolean };

export function likeSummary(likes: readonly LikeRow[], viewerId: string | null): LikeSummary {
  return {
    count: likes.length,
    liked: Boolean(viewerId && likes.some((row) => row.user_id === viewerId)),
  };
}

export function fillMissingLikeState<T extends { id: string; like_count?: number | null; viewer_liked?: boolean | null }>(
  posts: readonly T[], likes: readonly LikeRow[], viewerId: string | null
): T[] {
  const grouped = new Map<string, LikeRow[]>();
  for (const like of likes) {
    const group = grouped.get(like.post_id) ?? [];
    group.push(like);
    grouped.set(like.post_id, group);
  }
  return posts.map((post) => {
    if (typeof post.like_count === "number" && typeof post.viewer_liked === "boolean") return post;
    const summary = likeSummary(grouped.get(post.id) ?? [], viewerId);
    return {
      ...post,
      like_count: typeof post.like_count === "number" ? post.like_count : summary.count,
      viewer_liked: typeof post.viewer_liked === "boolean" ? post.viewer_liked : summary.liked,
    };
  });
}
