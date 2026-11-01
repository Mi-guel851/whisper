/** A manual refresh promotes new/unseen roots once, never reorders a live scroll. */
export function refreshedFeedRows<T extends { id: string; parent_post_id?: string | null }>(ranked: T[], previousTop: string[], newer: T[] = []): T[] {
  const seen = new Set<string>(), old = new Set(previousTop);
  const unique = (rows: T[]) => rows.filter(row => !row.parent_post_id && !seen.has(row.id) && Boolean(seen.add(row.id)));
  const fresh = unique(newer), rest = unique(ranked);
  const next = [...fresh, ...rest.filter(row => !old.has(row.id)), ...rest.filter(row => old.has(row.id))];
  // A small feed can have no unseen rows. Rotate its former first card so the
  // gesture still reveals another available post, without duplicating one.
  if (next.length > 1 && next[0].id === previousTop[0]) next.push(next.shift()!);
  return next;
}
