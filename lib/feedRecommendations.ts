import { localeFeedPage } from "@/shared/localeFeedRpc";
import { localePreferences } from "@/lib/localePreferences";
import { supabase } from "@/lib/supabase/client";
import { fetchFeedPage, withFeedAuthorIdentity, type FeedQuery } from "@/lib/feedApi";
import { withRequestDeadline } from "@/lib/requestDeadline";

export type RecommendationCursor = { sessionId: string; cursor: number };

export type FeedInterestSignalKind =
  | "read"
  | "skip"
  | "open"
  | "not_interested"
  | "hide"
  | "interested"
  | "share";

export type FeedInterestEvent = {
  post_id: string;
  kind: FeedInterestSignalKind;
  dwell_ms?: number;
  event_id?: string;
};

function makeEventId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export async function fetchRecommendedFeedPage(
  cursor: RecommendationCursor | null,
  offset: number,
  limit: number
) {
  const fallback = async () => ({
    ...(await withRequestDeadline(
      fetchFeedPage({ sort: "for_you", topic: null, search: "" } as FeedQuery, offset, limit),
      8000
    )),
    recommendation: null,
  });
  if (!cursor && offset > 0) return fallback();
  try {
    return await withRequestDeadline(
      (async () => {
        const { data, error } = await localeFeedPage((name,args)=>supabase.rpc(name,args), {
          p_session: cursor?.sessionId ?? null,
          p_cursor: cursor?.cursor ?? 0,
          p_limit: limit,
        },localePreferences.getDeviceLanguages());
        if (error) throw error;
        if (
          !data ||
          typeof data.session_id !== "string" ||
          !data.session_id ||
          !Array.isArray(data.rows) ||
          data.rows.length > Math.min(limit, 40) ||
          !Number.isSafeInteger(data.cursor) ||
          data.cursor < 0 ||
          typeof data.has_more !== "boolean" ||
          (cursor &&
            cursor.sessionId === data.session_id &&
            data.rows.length > 0 &&
            data.cursor <= cursor.cursor)
        ) {
          throw new Error("Invalid recommended page");
        }
        return {
          mode: "rpc" as const,
          rows: await withFeedAuthorIdentity(data.rows),
          hasMore: data.has_more,
          recommendation: { sessionId: data.session_id, cursor: data.cursor } as RecommendationCursor | null,
        };
      })(),
      5000
    );
  } catch {
    // A missing/expired ranking session or transient failure must still show posts.
    return fallback();
  }
}

export async function recordFeedInterest(
  ownerId: string,
  events: ReadonlyArray<FeedInterestEvent>
): Promise<void> {
  if (!ownerId || !events.length) return;
  const payload = events.slice(0, 40).map((event) => ({
    post_id: event.post_id,
    kind: event.kind,
    ...(typeof event.dwell_ms === "number" && event.dwell_ms > 0
      ? { dwell_ms: Math.min(600_000, Math.round(event.dwell_ms)) }
      : {}),
    event_id: event.event_id ?? makeEventId(),
  }));
  const { error } = await supabase.rpc("record_feed_interest", {
    p_owner: ownerId,
    p_events: payload,
  });
  if (error) throw error;
}

/**
 * Bounded dwell/skip visibility tracker shared with Web IntersectionObserver.
 * Zero per-card timers, zero scroll listeners: updates only on intersection
 * transitions and flushes in small background batches.
 */
export function createFeedInterestTracker(
  emit: (events: Array<{ post_id: string; kind: "read" | "skip"; dwell_ms: number }>) => void,
  now = Date.now
) {
  const visible = new Map<string, number>();
  const recorded = new Set<string>();
  return {
    update(ids: string[]) {
      const current = new Set(ids);
      const at = now();
      const events: Array<{ post_id: string; kind: "read" | "skip"; dwell_ms: number }> = [];
      for (const [id, started] of visible) {
        if (!current.has(id)) {
          visible.delete(id);
          const elapsed = at - started;
          if (recorded.has(id) || elapsed < 450) continue;
          events.push({
            post_id: id,
            kind: elapsed >= 1500 ? "read" : "skip",
            dwell_ms: Math.min(120_000, Math.round(elapsed)),
          });
          recorded.add(id);
          if (recorded.size > 2000) recorded.delete(recorded.values().next().value!);
        }
      }
      for (const id of ids.slice(0, 30)) {
        if (!visible.has(id)) visible.set(id, at);
      }
      if (events.length) emit(events.slice(0, 40));
    },
    reset() {
      visible.clear();
      recorded.clear();
    },
  };
}

let queuedOwnerId: string | null = null;
const queuedEvents = new Map<string, FeedInterestEvent>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

const PRIORITY: Record<FeedInterestSignalKind, number> = {
  not_interested: 6,
  hide: 6,
  interested: 5,
  share: 4,
  open: 3,
  read: 2,
  skip: 1,
};

export function queueFeedInterestEvents(
  ownerId: string | null | undefined,
  events: ReadonlyArray<FeedInterestEvent>,
  immediate = false
): void {
  if (!ownerId || ownerId === "guest" || !events.length) return;
  if (queuedOwnerId && queuedOwnerId !== ownerId) {
    queuedEvents.clear();
  }
  queuedOwnerId = ownerId;

  for (const event of events) {
    if (!event.post_id) continue;
    const prev = queuedEvents.get(event.post_id);
    if (!prev || PRIORITY[event.kind] >= PRIORITY[prev.kind]) {
      queuedEvents.set(event.post_id, {
        ...event,
        dwell_ms: Math.max(prev?.dwell_ms ?? 0, event.dwell_ms ?? 0) || undefined,
        event_id: event.event_id ?? prev?.event_id ?? makeEventId(),
      });
    }
    while (queuedEvents.size > 200) {
      queuedEvents.delete(queuedEvents.keys().next().value!);
    }
  }

  if (immediate) {
    void flushFeedInterestQueue();
    return;
  }
  if (!flushTimer && typeof window !== "undefined") {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flushFeedInterestQueue();
    }, 3500);
  }
}

export async function flushFeedInterestQueue(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!queuedOwnerId || queuedEvents.size === 0) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const owner = queuedOwnerId;
  const batch = [...queuedEvents.values()].slice(0, 40);
  for (const item of batch) queuedEvents.delete(item.post_id);
  try {
    await recordFeedInterest(owner, batch);
  } catch (err) {
    const code = String((err as { code?: string } | null)?.code ?? "");
    // Re-queue on transient network/timeout errors (preserving exact event_id for server idempotency);
    // drop on permanent auth/schema/validation errors so bad payloads never loop.
    if (code !== "42501" && code !== "22023" && code !== "PGRST202" && queuedOwnerId === owner) {
      for (const item of batch) {
        if (!queuedEvents.has(item.post_id) && queuedEvents.size < 200) {
          queuedEvents.set(item.post_id, item);
        }
      }
    }
  }
}
