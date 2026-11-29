/** Share overlapping reads; settle failures immediately without caching them. */
const reads = new Map<string, { at: number; value: Promise<unknown> }>();
export function coordinated<T>(
  key: string,
  read: () => Promise<T>,
  freshMs = 600
): Promise<T> {
  const old = reads.get(key);
  if (old && Date.now() - old.at < freshMs) return old.value as Promise<T>;
  const value = Promise.resolve().then(read);
  reads.set(key, { at: Date.now(), value });
  void value.catch(() => {
    if (reads.get(key)?.value === value) reads.delete(key);
  });
  while (reads.size > 200) reads.delete(reads.keys().next().value!);
  return value;
}
export function clearCoordinatedReads() {
  reads.clear();
}
