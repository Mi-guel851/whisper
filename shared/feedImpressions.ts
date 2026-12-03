/** Platform-neutral visible-exposure queue. One timer per surface, never one
 * timer per card. Retries retain event IDs until the server acknowledges them,
 * and acknowledged exposures are suppressed across feed re-entries. */
export type ImpressionEvent = { postId: string; eventId: string };
export type ViewCount = { post_id: string; view_count: number };
export type ImpressionReceipt = { accepted: string[]; counts: ViewCount[] };
export type ImpressionSeenStore = {
  has: (scope: string, postId: string) => boolean;
  add: (scope: string, postId: string) => void;
};

const SEEN_CACHE_LIMIT = 2000;
const knownCounts = new Map<string, number>();
const countListeners = new Map<string, Set<() => void>>();

export function publishViewCounts(rows: ViewCount[]) {
  for (const row of rows) {
    if ((knownCounts.get(row.post_id) ?? -1) >= row.view_count) continue;
    knownCounts.delete(row.post_id);
    knownCounts.set(row.post_id, row.view_count);
    for (const listener of countListeners.get(row.post_id) ?? []) listener();
  }
  for (const id of knownCounts.keys()) {
    if (knownCounts.size <= 1500) break;
    if (!countListeners.has(id)) knownCounts.delete(id);
  }
}

export const readViewCount = (id: string) => knownCounts.get(id);

export function subscribeViewCount(id: string, listener: () => void) {
  const listeners = countListeners.get(id) ?? new Set();
  listeners.add(listener);
  countListeners.set(id, listeners);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) countListeners.delete(id);
  };
}

export function impressionEventId() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const n = Math.floor(Math.random() * 16);
    return (char === "x" ? n : (n & 3) | 8).toString(16);
  });
}

export function parseImpressionReceipt(raw: unknown, events: ImpressionEvent[]): ImpressionReceipt {
  const body = raw as { accepted?: unknown; counts?: unknown } | null;
  if (!body || !Array.isArray(body.accepted) || !Array.isArray(body.counts)) return { accepted: [], counts: [] };
  const requested = new Set(events.map((event) => event.eventId));
  const posts = new Set(events.map((event) => event.postId));
  return {
    accepted: body.accepted.filter((id): id is string => typeof id === "string" && requested.has(id)),
    counts: body.counts.flatMap((value) => {
      if (!value || typeof value !== "object") return [];
      const row = value as { post_id?: unknown; view_count?: unknown };
      return typeof row.post_id === "string" &&
        posts.has(row.post_id) &&
        typeof row.view_count === "number" &&
        Number.isFinite(row.view_count) &&
        row.view_count >= 0
        ? [{ post_id: row.post_id, view_count: row.view_count }]
        : [];
    }),
  };
}

export function createSeenExposureStore(storageKey?: string): ImpressionSeenStore {
  const memory = new Set<string>();
  let hydrated = false;

  const hydrate = () => {
    if (hydrated || !storageKey) return;
    hydrated = true;
    try {
      const raw = globalThis.localStorage?.getItem(storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (typeof entry === "string" && entry.length > 0) memory.add(entry);
        }
      }
    } catch {
      // Storage may be unavailable in private browsing or React Native runtimes.
    }
  };

  const persist = () => {
    if (!storageKey) return;
    try {
      while (memory.size > SEEN_CACHE_LIMIT) {
        const oldest = memory.values().next().value;
        if (!oldest) break;
        memory.delete(oldest);
      }
      globalThis.localStorage?.setItem(storageKey, JSON.stringify([...memory]));
    } catch {
      // Ignore storage errors; PostgreSQL enforces lifetime uniqueness.
    }
  };

  return {
    has(scope: string, postId: string) {
      hydrate();
      return memory.has(`${scope}:${postId}`);
    },
    add(scope: string, postId: string) {
      hydrate();
      const key = `${scope}:${postId}`;
      if (memory.has(key)) return;
      memory.add(key);
      while (memory.size > SEEN_CACHE_LIMIT) {
        const oldest = memory.values().next().value;
        if (!oldest) break;
        memory.delete(oldest);
      }
      persist();
    },
  };
}

export const DEFAULT_SEEN_STORE = createSeenExposureStore("whisper.feed.seen_impressions.v1");

// Across Home, feed, profile and detail within the same session, each `(scope, postId)`
// receives at most one impression event; re-entering the feed never mints a second one.
const sessionExposures = new Map<string, ImpressionEvent>();
const acknowledgedExposures = new Set<string>();

function nextExposureEvent(
  scope: string,
  postId: string,
  makeId: () => string,
  seenStore?: ImpressionSeenStore | null,
): ImpressionEvent | null {
  const key = `${scope}:${postId}`;
  if (acknowledgedExposures.has(key) || seenStore?.has(scope, postId)) return null;
  const previous = sessionExposures.get(key);
  if (previous) return previous;
  const event = { postId, eventId: makeId() };
  sessionExposures.set(key, event);
  while (sessionExposures.size > SEEN_CACHE_LIMIT) {
    const oldest = sessionExposures.keys().next().value;
    if (!oldest) break;
    sessionExposures.delete(oldest);
  }
  return event;
}

export function createImpressionQueue(options: {
  send: (events: ImpressionEvent[]) => Promise<ImpressionReceipt>;
  onCounts: (counts: ViewCount[]) => void;
  canSend: () => boolean;
  now?: () => number;
  id?: () => string;
  scope?: string;
  seenStore?: ImpressionSeenStore | null;
  setTimer?: typeof setTimeout;
  clearTimer?: typeof clearTimeout;
}) {
  const now = options.now ?? Date.now;
  const id = options.id ?? impressionEventId;
  const setTimer = options.setTimer ?? setTimeout;
  const clearTimer = options.clearTimer ?? clearTimeout;
  const scope = options.scope ?? "guest";
  const seenStore = options.seenStore ?? null;

  const visible = new Map<string, { since: number; counted: boolean }>();
  const pending = new Map<string, ImpressionEvent>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending = false;
  let active = true;
  let disposed = false;
  let retryAt = 0;

  function collect() {
    for (const [postId, row] of visible) {
      if (active && !row.counted && now() - row.since >= 500) {
        row.counted = true;
        const event = nextExposureEvent(scope, postId, id, seenStore);
        if (!event) continue;
        pending.set(event.eventId, event);
        while (pending.size > 1000) pending.delete(pending.keys().next().value!);
      }
    }
  }

  function schedule() {
    if (disposed || !active) return;
    if (timer) clearTimer(timer);
    timer = undefined;
    const waits = [...visible.values()]
      .filter((row) => !row.counted)
      .map((row) => Math.max(1, 500 - (now() - row.since)));
    if (pending.size && !sending) {
      waits.push(options.canSend() ? Math.max(1, retryAt - now()) : 2000);
    }
    if (waits.length) {
      timer = setTimer(() => {
        timer = undefined;
        void flush();
      }, Math.min(...waits));
    }
  }

  async function flush() {
    if (disposed) return;
    collect();
    if (sending || !pending.size || !options.canSend() || now() < retryAt) {
      schedule();
      return;
    }
    sending = true;
    const batch = [...pending.values()].slice(0, 50);
    try {
      const receipt = await options.send(batch);
      if (!disposed) options.onCounts(receipt.counts);
      for (const eventId of receipt.accepted) {
        const item = pending.get(eventId);
        if (item) {
          const key = `${scope}:${item.postId}`;
          acknowledgedExposures.add(key);
          while (acknowledgedExposures.size > SEEN_CACHE_LIMIT) {
            const oldest = acknowledgedExposures.values().next().value;
            if (!oldest) break;
            acknowledgedExposures.delete(oldest);
          }
          seenStore?.add(scope, item.postId);
        }
        pending.delete(eventId);
      }
      retryAt = receipt.accepted.length < batch.length ? now() + 5000 : 0;
    } catch {
      retryAt = now() + 5000;
    } finally {
      sending = false;
      schedule();
    }
  }

  return {
    observe(ids: string[]) {
      if (disposed || !active) return;
      collect();
      const next = new Set(
        ids.filter((postId) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(postId)),
      );
      for (const postId of visible.keys()) if (!next.has(postId)) visible.delete(postId);
      for (const postId of next) {
        if (!visible.has(postId)) {
          const alreadySeen =
            acknowledgedExposures.has(`${scope}:${postId}`) ||
            sessionExposures.has(`${scope}:${postId}`) ||
            Boolean(seenStore?.has(scope, postId));
          visible.set(postId, { since: now(), counted: alreadySeen });
        }
      }
      schedule();
    },
    flush,
    resume() {
      if (!disposed) {
        active = true;
        retryAt = 0;
        schedule();
      }
    },
    pause() {
      active = false;
      visible.clear();
      if (timer) clearTimer(timer);
      timer = undefined;
    },
    dispose() {
      disposed = true;
      visible.clear();
      pending.clear();
      if (timer) clearTimer(timer);
      timer = undefined;
    },
    pendingCount: () => pending.size,
  };
}
