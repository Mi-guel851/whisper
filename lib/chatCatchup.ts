/** Merge recovery pages without discarding older history or optimistic sends. */
export function mergeChatCatchup<T extends { id: string; created_at: string }>(current: T[], incoming: T[]): T[] {
  const rows = new Map(current.map(row => [row.id, row]));
  for (const row of incoming) rows.set(row.id, row);
  return [...rows.values()].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
}
