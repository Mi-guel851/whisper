/** Deduplicate slow in-flight reads; retain completed snapshots only briefly. */
type Read = { value: Promise<unknown>; pending: boolean; expires: number; timer: ReturnType<typeof setTimeout> | null };
const reads = new Map<string, Read>();
function remove(key: string, entry: Read) {
  if (entry.timer !== null) clearTimeout(entry.timer);
  if (reads.get(key) === entry) reads.delete(key);
}
export function coordinated<T>(key: string, read: () => Promise<T>, freshMs = 600): Promise<T> {
  const old = reads.get(key);
  if (old && (old.pending || Date.now() < old.expires)) return old.value as Promise<T>;
  if (old) remove(key, old);
  const entry: Read = { value: Promise.resolve().then(read), pending: true, expires: 0, timer: null };
  reads.set(key, entry);
  void entry.value.then(() => {
    if (reads.get(key) !== entry) return;
    entry.pending = false;
    const ttl = Number.isFinite(freshMs) ? Math.max(0, freshMs) : 0;
    entry.expires = Date.now() + ttl;
    if (ttl === 0) remove(key, entry);
    else entry.timer = setTimeout(() => remove(key, entry), ttl);
  }, () => remove(key, entry));
  // Bound completed snapshots without evicting a request that is still running.
  if (reads.size > 200) for (const [id, cached] of reads) {
    if (!cached.pending) remove(id, cached);
    if (reads.size <= 200) break;
  }
  return entry.value as Promise<T>;
}
export function clearCoordinatedReads() {
  for (const [key, entry] of reads) remove(key, entry);
}
