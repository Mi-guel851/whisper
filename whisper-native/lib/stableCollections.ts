/** Preserve collection identity when visible data did not change. React can
 * then skip notifying/reconciling every row in a retained list. */
export function reuseSet<T>(previous: Set<T>, next: Set<T>): Set<T>;
export function reuseSet<T>(previous: ReadonlySet<T>, next: ReadonlySet<T>): ReadonlySet<T>;
export function reuseSet<T>(previous: ReadonlySet<T>, next: ReadonlySet<T>): ReadonlySet<T> {
  return previous.size === next.size && [...next].every(value => previous.has(value)) ? previous : next;
}
function equalValue(a: unknown, b: unknown): boolean {
  return Object.is(a,b) || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value,index) => Object.is(value,b[index])));
}
export function reuseRecord<T>(previous: Record<string,T>, next: Record<string,T>): Record<string,T> {
  const keys = Object.keys(next);
  return keys.length === Object.keys(previous).length && keys.every(key => Object.hasOwn(previous,key) && equalValue(previous[key],next[key])) ? previous : next;
}
export function retainRecord<T>(previous: Record<string,T>, keep: (key: string) => boolean): Record<string,T> {
  let next: Record<string,T> | undefined;
  for (const key of Object.keys(previous)) if (!keep(key)) { next ??= { ...previous }; delete next[key]; }
  return next ?? previous;
}

export function reuseArray<T>(previous: T[], next: T[]): T[] {
  return previous.length === next.length && next.every((value, index) => Object.is(previous[index], value)) ? previous : next;
}
