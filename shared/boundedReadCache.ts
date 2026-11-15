/** Small session-scoped read cache: repeated opens share work, failures retry. */
export function createBoundedReadCache<T>(limit = 48, ttlMs = 15_000, now = Date.now) {
  const rows = new Map<string, { at: number; value: T }>();
  const pending = new Map<string, Promise<T>>();
  let generation = 0;
  return {
    read(key: string, load: () => Promise<T>): Promise<T> {
      const hit = rows.get(key);
      if (hit && now() - hit.at < ttlMs) { rows.delete(key); rows.set(key, hit); return Promise.resolve(hit.value); }
      const underway = pending.get(key); if (underway) return underway;
      const epoch = generation;
      const task = Promise.resolve().then(load).then(value => {
        if (value != null && epoch === generation) {
          rows.delete(key); rows.set(key, { at: now(), value });
          while (rows.size > limit) rows.delete(rows.keys().next().value!);
        }
        return value;
      }).finally(() => { if (pending.get(key) === task) pending.delete(key); });
      pending.set(key, task); return task;
    },
    invalidate(key?: string) { generation += 1; pending.clear(); if (key) rows.delete(key); else rows.clear(); },
  };
}
