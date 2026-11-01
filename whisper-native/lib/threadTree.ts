import type { FeedPost } from "./types";

/** Flatten a recursive reply tree for FlatList, preserving parent/child order.
 * The RPC returns chronological rows, not a hierarchy; showing only direct
 * children hid every nested answer. Orphans are not promoted into a different
 * conversation, and cycles cannot hang the UI if a malformed row slips in. */
export function flattenThread(rootId: string, rows: FeedPost[]): { post: FeedPost; depth: number }[] {
  const byParent = new Map<string, FeedPost[]>();
  for (const row of rows) {
    if (!row.parent_post_id || row.id === rootId) continue;
    const siblings = byParent.get(row.parent_post_id) ?? [];
    siblings.push(row);
    byParent.set(row.parent_post_id, siblings);
  }
  for (const siblings of byParent.values()) {
    siblings.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  }
  const result: { post: FeedPost; depth: number }[] = [];
  const seen = new Set([rootId]);
  const stack = (byParent.get(rootId) ?? []).slice().reverse().map(post => ({ post, depth: 1 }));
  while (stack.length) {
    const entry = stack.pop()!;
    if (seen.has(entry.post.id)) continue;
    seen.add(entry.post.id); result.push(entry);
    const children = byParent.get(entry.post.id) ?? [];
    for (let i = children.length - 1; i >= 0; i--) stack.push({ post: children[i], depth: entry.depth + 1 });
  }
  return result;
}
