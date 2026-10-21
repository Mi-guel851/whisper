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
  const visit = (id: string, depth: number) => {
    for (const child of byParent.get(id) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      result.push({ post: child, depth });
      if (result.length >= 200) return;
      visit(child.id, depth + 1);
    }
  };
  visit(rootId, 1);
  return result;
}
