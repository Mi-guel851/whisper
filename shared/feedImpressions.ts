/** Platform-neutral visible-exposure queue. One timer per surface, never one
 * timer per card. Retries retain event IDs until the server acknowledges them. */
export type ImpressionEvent = { postId: string; eventId: string };
export type ViewCount = { post_id: string; view_count: number };
export type ImpressionReceipt = { accepted: string[]; counts: ViewCount[] };
const knownCounts = new Map<string, number>();
const countListeners = new Map<string, Set<() => void>>();
export function publishViewCounts(rows: ViewCount[]) {
  for (const row of rows) {
    if ((knownCounts.get(row.post_id) ?? -1) >= row.view_count) continue;
    knownCounts.delete(row.post_id); knownCounts.set(row.post_id, row.view_count);
    for (const listener of countListeners.get(row.post_id) ?? []) listener();
  }
  for (const id of knownCounts.keys()) {
    if (knownCounts.size <= 1500) break;
    if (!countListeners.has(id)) knownCounts.delete(id);
  }
}
export const readViewCount = (id: string) => knownCounts.get(id);
export function subscribeViewCount(id: string, listener: () => void) {
  const listeners = countListeners.get(id) ?? new Set(); listeners.add(listener); countListeners.set(id, listeners);
  return () => { listeners.delete(listener); if (!listeners.size) countListeners.delete(id); };
}
export function impressionEventId() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => {
    const n = Math.floor(Math.random() * 16); return (char === 'x' ? n : (n & 3) | 8).toString(16);
  });
}
export function parseImpressionReceipt(raw: unknown, events: ImpressionEvent[]): ImpressionReceipt {
  const body = raw as { accepted?: unknown; counts?: unknown } | null;
  if (!body || !Array.isArray(body.accepted) || !Array.isArray(body.counts)) return { accepted: [], counts: [] };
  const requested = new Set(events.map(event => event.eventId)), posts = new Set(events.map(event => event.postId));
  return {
    accepted: body.accepted.filter((id): id is string => typeof id === 'string' && requested.has(id)),
    counts: body.counts.flatMap((row: any) => row && posts.has(row.post_id) && typeof row.view_count === 'number' && Number.isFinite(row.view_count) && row.view_count >= 0 ? [{ post_id: row.post_id, view_count: row.view_count }] : []),
  };
}
export const IMPRESSION_DEDUP_MS = 30_000;
// A post shown by Home, feed and detail during the same short visit uses one
// nonce. Individual queues retain their dwell, retries and visibility timers.
const recentExposures = new Map<string, { at: number; event: ImpressionEvent }>();
function exposureEvent(scope: string, postId: string, at: number, makeId: () => string): ImpressionEvent {
  const key = `${scope}:${postId}`, previous = recentExposures.get(key);
  if (previous && at >= previous.at && at - previous.at < IMPRESSION_DEDUP_MS) return previous.event;
  const event = { postId, eventId: makeId() };
  recentExposures.delete(key); recentExposures.set(key, { at, event });
  while (recentExposures.size > 2000) recentExposures.delete(recentExposures.keys().next().value!);
  return event;
}
export function createImpressionQueue(options: {
  send: (events: ImpressionEvent[]) => Promise<ImpressionReceipt>;
  onCounts: (counts: ViewCount[]) => void; canSend: () => boolean;
  now?: () => number; id?: () => string; scope?: string;
  setTimer?: typeof setTimeout; clearTimer?: typeof clearTimeout;
}) {
  const now = options.now ?? Date.now, id = options.id ?? impressionEventId;
  const setTimer = options.setTimer ?? setTimeout, clearTimer = options.clearTimer ?? clearTimeout;
  const visible = new Map<string, { since: number; counted: boolean }>();
  const pending = new Map<string, ImpressionEvent>();
  let timer: ReturnType<typeof setTimeout> | undefined, sending = false, active = true, disposed = false, retryAt = 0;
  function collect() {
    for (const [postId, row] of visible) if (active && !row.counted && now() - row.since >= 500) {
      row.counted = true; const event = exposureEvent(options.scope ?? "guest", postId, now(), id); pending.set(event.eventId, event);
      while (pending.size > 1000) pending.delete(pending.keys().next().value!);
    }
  }
  function schedule() {
    if (disposed || !active) return;
    if (timer) clearTimer(timer); timer = undefined;
    const waits = [...visible.values()].filter(row => !row.counted).map(row => Math.max(1, 500 - (now() - row.since)));
    if (pending.size && !sending) waits.push(options.canSend() ? Math.max(1, retryAt - now()) : 2000);
    if (waits.length) timer = setTimer(() => { timer = undefined; void flush(); }, Math.min(...waits));
  }
  async function flush() {
    if (disposed) return;
    collect();
    if (sending || !pending.size || !options.canSend() || now() < retryAt) { schedule(); return; }
    sending = true;
    const batch = [...pending.values()].slice(0, 50);
    try {
      const receipt = await options.send(batch);
      if (!disposed) options.onCounts(receipt.counts);
      for (const eventId of receipt.accepted) pending.delete(eventId);
      retryAt = receipt.accepted.length < batch.length ? now() + 5000 : 0;
    } catch { retryAt = now() + 5000; }
    finally { sending = false; schedule(); }
  }
  return {
    observe(ids: string[]) {
      if (disposed || !active) return;
      collect();
      const next = new Set(ids.filter(postId => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(postId)));
      for (const postId of visible.keys()) if (!next.has(postId)) visible.delete(postId);
      for (const postId of next) if (!visible.has(postId)) visible.set(postId, { since: now(), counted: false });
      schedule();
    },
    flush,
    resume() { if (!disposed) { active = true; retryAt = 0; schedule(); } },
    pause() { active = false; visible.clear(); if (timer) clearTimer(timer); timer = undefined; },
    dispose() { disposed = true; visible.clear(); pending.clear(); if (timer) clearTimer(timer); timer = undefined; },
    pendingCount: () => pending.size,
  };
}
