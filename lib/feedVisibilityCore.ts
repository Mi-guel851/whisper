/** A direct permalink read does not go through the ranked feed RPC. Apply the
 * same account-specific exclusions to its rows: both directions of a block and
 * posts reported by this viewer. Anonymous readers have no private exclusions.
 * Callers must refuse the direct read if fetching these sets fails. */
export function visiblePostsForViewer<T extends { id: string; author_id: string }>(
  rows: T[], blockedAuthors: ReadonlySet<string>, reportedPosts: ReadonlySet<string>
): T[] {
  return rows.filter((row) => !blockedAuthors.has(row.author_id) && !reportedPosts.has(row.id));
}
