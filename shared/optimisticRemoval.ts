/** Small screen-local deletion journal. Filters stale reads until confirmation,
 * restores rejected deletions without discarding concurrent edits/new arrivals. */
export function createRemovalLedger<T extends { id: string }>(limit = 1000) {
  const hidden = new Set<string>();
  const confirmed = new Set<string>();
  const pending = new Map<string, { before: readonly T[]; removed: T[]; ids: Set<string> }>();
  const trim = () => {
    while (confirmed.size > limit) {
      let oldest: string | undefined;
      for (const id of confirmed) {
        let needed = false;
        for (const request of pending.values()) if (request.ids.has(id)) { needed = true; break; }
        if (!needed) { oldest = id; break; }
      }
      if (oldest === undefined) break;
      confirmed.delete(oldest);
      hidden.delete(oldest);
    }
  };
  const reject = (key: string): ((current: T[]) => T[]) => {
      const request = pending.get(key);
      if (!request) return (current: T[]) => current;
      pending.delete(key);
      for (const id of request.ids) if (!confirmed.has(id)) hidden.delete(id);
      const restore = request.removed.filter(row => !confirmed.has(row.id));
      return (current: T[]): T[] => {
      const result = [...current];
      for (const row of restore) {
        if (result.some(value => value.id === row.id)) continue;
        const originalIndex = request.before.findIndex(value => value.id === row.id);
        const next = request.before.slice(originalIndex + 1).find(value => result.some(existing => existing.id === value.id));
        const previous = [...request.before.slice(0, originalIndex)].reverse().find(value => result.some(existing => existing.id === value.id));
        const index = next ? result.findIndex(value => value.id === next.id) : previous ? result.findIndex(value => value.id === previous.id) + 1 : result.length;
        result.splice(index, 0, row);
      }
      return result;
      };
  };
  return {
    begin(key: string, before: readonly T[], ids: Iterable<string> = [key]): boolean {
      if (pending.has(key) || hidden.has(key)) return false;
      const selected = new Set(ids), removed = before.filter(row => selected.has(row.id));
      if (!removed.length) return false;
      pending.set(key, { before, removed, ids: selected });
      for (const id of selected) hidden.add(id);
      return true;
    },
    filter(rows: T[]): T[] {
      return hidden.size && rows.some(row => hidden.has(row.id)) ? rows.filter(row => !hidden.has(row.id)) : rows;
    },
    confirm(key: string) {
      const request = pending.get(key);
      if (!request) return;
      pending.delete(key);
      for (const id of request.ids) { hidden.add(id); confirmed.add(id); }
      trim();
    },
    remote(id: string) { hidden.add(id); confirmed.add(id); trim(); },
    reject,
    rollback(key: string, current: T[]): T[] { return reject(key)(current); },
    get size() { return hidden.size; },
  };
}
/** Removing a feed parent also removes its loaded descendants immediately. */
export function subtreeIds(rows: readonly { id: string; parent_post_id?: string | null }[], root: string): Set<string> {
  const ids = new Set([root]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const row of rows) if (row.parent_post_id && ids.has(row.parent_post_id) && !ids.has(row.id)) { ids.add(row.id); changed = true; }
  }
  return ids;
}
