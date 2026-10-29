import type { SupabaseClient } from "@supabase/supabase-js";

export type ProfileMetrics = { whispers: number | null; friends: number | null; reactions: number | null; views: number | null };
export type LikeSnapshot = { count: number | null; liked: boolean | null };

async function mapLimited<T, R>(items: T[], width: number, work: (item: T) => PromiseLike<R>): Promise<R[]> {
  const output: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      output[index] = await work(items[index]);
    }
  }));
  return output;
}

/** Read every visible author row, not just PostgREST's first 1,000. */
export type AuthorPostMetric = { id: string; created_at: string; view_count: number | null; expires_at: string };
export async function readAllProfilePostMetricsWith(supabase: SupabaseClient, authorId: string, excludeOfficial = true): Promise<AuthorPostMetric[]> {
  const rows = new Map<string, AuthorPostMetric>();
  const size = 500;
  let before: { id: string; created_at: string } | null = null;
  for (;;) {
    let query = supabase.from("public_feed_posts").select("id,created_at,view_count,expires_at").eq("author_id", authorId);
    if (excludeOfficial) query = query.neq("author_role", "whisper_creator");
    if (before) query = query.or(`created_at.lt."${before.created_at}",and(created_at.eq."${before.created_at}",id.lt.${before.id})`);
    const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(size);
    if (error) throw error;
    const page = (data ?? []) as AuthorPostMetric[];
    for (const row of page) rows.set(row.id, row);
    if (page.length < size) break;
    const next = page[page.length - 1];
    if (before && before.id === next.id && before.created_at === next.created_at) throw new Error("Profile metrics cursor did not advance");
    before = next;
  }
  return [...rows.values()];
}

/** Same counts as the web profile, without a 200-post archive cutoff. */
export async function fetchProfileMetricsWith(supabase: SupabaseClient, authorId: string, viewerId: string | null): Promise<ProfileMetrics> {
  const [whispers, friendCount, posts] = await Promise.all([
    supabase.from("public_feed_posts").select("id", { count: "exact", head: true })
      .eq("author_id", authorId).neq("author_role", "whisper_creator"),
    supabase.rpc("friend_count_for", { p_user: authorId }),
    readAllProfilePostMetricsWith(supabase, authorId).catch(() => null),
  ]);
  let friends = !friendCount.error && friendCount.data != null ? Number(friendCount.data) : null;
  // The table is private by RLS, so only use it as a fallback for the owner.
  if (friends === null && viewerId === authorId) {
    const result = await supabase.from("friends").select("user_id", { count: "exact", head: true }).eq("user_id", authorId);
    if (!result.error) friends = result.count ?? 0;
  }
  let reactions: number | null = null;
  let views: number | null = null;
  if (posts) {
    views = posts.reduce((sum, row) => sum + (Number(row.view_count) || 0), 0);
    const ids = posts.map((row) => row.id);
    const chunks: string[][] = [];
    for (let index = 0; index < ids.length; index += 150) chunks.push(ids.slice(index, index + 150));
    const results = await mapLimited(chunks, 6, (chunk) => supabase.from("public_feed_likes")
      .select("post_id", { count: "exact", head: true }).in("post_id", chunk));
    if (results.every((result) => !result.error)) reactions = results.reduce((sum, result) => sum + (result.count ?? 0), 0);
  }
  return { whispers: whispers.error ? null : (whispers.count ?? 0), friends, reactions, views };
}

/** Exact per-post counts (HEAD avoids row limits), plus the viewer's real like. */
export async function fetchProfileLikeSnapshotsWith(supabase: SupabaseClient, ids: string[], viewerId: string | null): Promise<Record<string, LikeSnapshot>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const snapshots: Record<string, LikeSnapshot> = {};
  const viewerResult = viewerId && unique.length
    ? await supabase.from("public_feed_likes").select("post_id").eq("user_id", viewerId).in("post_id", unique)
    : null;
  const mine = new Set((viewerResult?.data ?? []).map((row) => row.post_id as string));
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(6, unique.length) }, async () => {
    while (next < unique.length) {
      const id = unique[next++];
      const result = await supabase.from("public_feed_likes").select("post_id", { count: "exact", head: true }).eq("post_id", id);
      snapshots[id] = {
        count: result.error ? null : (result.count ?? 0),
        liked: !viewerId || viewerResult?.error ? null : mine.has(id),
      };
    }
  }));
  return snapshots;
}
