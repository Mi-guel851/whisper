import type { FeedPost } from "./types";

export type FlattenedThreadEntry = {
  post: FeedPost;
  depth: number;
  parentPost: FeedPost | null;
  rootPost: FeedPost | null;
  railTop: boolean;
  railBottom: boolean;
};

/** Flatten a recursive reply tree for FlashList, preserving parent/child order.
 * Replies render at full width like X: direct parent→child chains share a
 * continuous vertical avatar rail (`railTop` / `railBottom`), and every reply
 * carries `parentPost` + `rootPost` so "Replying to @Parent and @Origin" stays
 * explicit no matter how deep the conversation goes. */
export function flattenThread(
  rootId: string,
  rows: FeedPost[],
  rootPost: FeedPost | null = null
): FlattenedThreadEntry[] {
  const byId = new Map<string, FeedPost>();
  if (rootPost) byId.set(rootPost.id, rootPost);
  const byParent = new Map<string, FeedPost[]>();
  for (const row of rows) {
    if (row?.id) byId.set(row.id, row);
    if (!row.parent_post_id || row.id === rootId) continue;
    const siblings = byParent.get(row.parent_post_id) ?? [];
    siblings.push(row);
    byParent.set(row.parent_post_id, siblings);
  }
  for (const siblings of byParent.values()) {
    siblings.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  }
  const raw: { post: FeedPost; depth: number }[] = [];
  const seen = new Set([rootId]);
  const stack = (byParent.get(rootId) ?? []).slice().reverse().map((post) => ({ post, depth: 1 }));
  while (stack.length) {
    const entry = stack.pop()!;
    if (seen.has(entry.post.id)) continue;
    seen.add(entry.post.id);
    raw.push(entry);
    const children = byParent.get(entry.post.id) ?? [];
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push({ post: children[i], depth: entry.depth + 1 });
    }
  }

  return raw.map((entry, index) => {
    const prev = index > 0 ? raw[index - 1] : null;
    const next = index + 1 < raw.length ? raw[index + 1] : null;
    const parentId = entry.post.parent_post_id ?? null;
    const parentPost = parentId ? byId.get(parentId) ?? null : null;
    return {
      post: entry.post,
      depth: entry.depth,
      parentPost,
      rootPost,
      railTop: Boolean(prev && parentId && prev.post.id === parentId),
      railBottom: Boolean(next && next.post.parent_post_id === entry.post.id),
    };
  });
}

/** Build an X-style conversation around any opened `focalId` (whether root or
 * a deeply nested reply): ancestors from root down to `focal`'s parent connect
 * via a continuous vertical rail into `focal`, followed by `focal`'s subtree. */
export function buildFocalConversation(
  focalId: string,
  root: FeedPost | null,
  rows: FeedPost[]
): {
  ancestors: FeedPost[];
  focal: FeedPost | null;
  replies: FlattenedThreadEntry[];
} {
  if (!root) return { ancestors: [], focal: null, replies: [] };
  if (!focalId || focalId === root.id) {
    return {
      ancestors: [],
      focal: root,
      replies: flattenThread(root.id, rows, root),
    };
  }

  const byId = new Map<string, FeedPost>([[root.id, root]]);
  for (const row of rows) {
    if (row?.id) byId.set(row.id, row);
  }
  const target = byId.get(focalId);
  if (!target) {
    return {
      ancestors: [],
      focal: root,
      replies: flattenThread(root.id, rows, root),
    };
  }

  const ancestors: FeedPost[] = [];
  const visited = new Set<string>([target.id]);
  let cursorId = target.parent_post_id ?? null;
  while (cursorId && !visited.has(cursorId) && ancestors.length < 24) {
    const parent = byId.get(cursorId);
    if (!parent) break;
    visited.add(parent.id);
    ancestors.unshift(parent);
    cursorId = parent.parent_post_id ?? null;
  }

  return {
    ancestors,
    focal: target,
    replies: flattenThread(target.id, rows, root),
  };
}
