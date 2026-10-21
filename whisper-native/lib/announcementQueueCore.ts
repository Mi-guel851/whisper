/** Keep the popup already being read while a background refresh discovers new
 * admin posts. Dismissals last for this login only; an expired item never comes
 * back even if a stale RPC response included it. The server returns newest
 * first, but first publication is shown first within each newly added batch. */
export function mergeAnnouncementQueue<T extends { id: string; ends_at: string | null }>(
  previous: T[], latest: T[], dismissed: ReadonlySet<string>, now = Date.now()
): T[] {
  const active = (row: T) => !dismissed.has(row.id) &&
    (row.ends_at === null || (Number.isFinite(Date.parse(row.ends_at)) && Date.parse(row.ends_at) > now));
  // Keep its place in the queue, but use the newest server copy of an active
  // item. An admin can shorten its duration or correct its text while a reader
  // is signed in; retaining the stale row would keep a closed popup on screen.
  const latestById = new Map(latest.map((row) => [row.id, row]));
  const kept = previous.map((row) => latestById.get(row.id) ?? row).filter(active);
  const ids = new Set(kept.map((row) => row.id));
  for (const row of [...latest].reverse()) {
    if (active(row) && !ids.has(row.id)) {
      ids.add(row.id);
      kept.push(row);
    }
  }
  return kept;
}
