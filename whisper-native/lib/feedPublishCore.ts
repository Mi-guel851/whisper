import type { FeedPost } from "./types";

/** Confirm in place, even if a concurrent page already supplied the server id. */
export function confirmPublishedPost(rows: FeedPost[], temporaryId: string, post: FeedPost, limit = 1000): FeedPost[] {
  const hasTemporary = rows.some(row => row.id === temporaryId);
  const hasConfirmed = rows.some(row => row.id === post.id);
  if (!hasTemporary && !hasConfirmed) return [post, ...rows].slice(0, limit);
  const replacementId = hasTemporary ? temporaryId : post.id;
  let replaced = false;
  const next: FeedPost[] = [];
  for (const row of rows) {
    if (row.id === replacementId) { if (!replaced) { next.push(post); replaced = true; } }
    else if (row.id !== post.id) next.push(row);
  }
  return next.slice(0, limit);
}

/** A pre-publish reset snapshot must never replace a newer optimistic timeline. */
export function canApplyFeedReset(startedAtPublishRevision: number, currentPublishRevision: number): boolean {
  return startedAtPublishRevision === currentPublishRevision;
}
