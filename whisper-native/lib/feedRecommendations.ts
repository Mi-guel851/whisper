import { localeFeedPage } from "../../shared/localeFeedRpc";
import { localePreferences } from "./localePreferences";
import { supabase } from "./supabase";
import { fetchFeedPage, hydrateRecommendationRows, type FeedQuery } from "./feed";
import type { FeedPost } from "./types";
import { isMissingSchema } from "./errors";

export type RecommendationCursor = { sessionId: string; cursor: number };

export type NativeFeedInterestEvent = {
  post_id: string;
  kind: string;
  dwell_ms?: number;
  event_id?: string;
};

/** Hermes may not expose crypto.randomUUID. Feedback IDs are UUID columns. */
export function newFeedInterestId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, ch => {
    const r = Math.floor(Math.random() * 16);
    return (ch === "x" ? r : (r & 3) | 8).toString(16);
  });
}

let available: boolean | null = null;

async function feedRpc(name: string, params: Record<string, unknown>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    return await supabase.rpc(name, params).abortSignal(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}


export async function fetchRecommendedFeedPage(
  cursor: RecommendationCursor | null,
  limit: number,
  fallbackOffset: number
) {
  if (available !== false) {
    const result = await localeFeedPage(feedRpc, {
      p_session: cursor?.sessionId ?? null,
      p_cursor: cursor?.cursor ?? 0,
      p_limit: limit,
    },localePreferences.getDeviceLanguages());
    if (!result.error) {
      const page = result.data as {
        session_id?: string;
        cursor?: number;
        has_more?: boolean;
        rows?: FeedPost[];
      };
      if (
        typeof page?.session_id !== "string" ||
        !page.session_id ||
        !Number.isSafeInteger(page.cursor) ||
        page.cursor! < 0 ||
        !Array.isArray(page.rows) ||
        page.rows.length > Math.min(limit, 40) ||
        typeof page.has_more !== "boolean" ||
        (cursor?.sessionId === page.session_id &&
          page.rows.length > 0 &&
          page.cursor! <= cursor.cursor)
      ) {
        throw new Error("The recommended feed returned an invalid page.");
      }
      available = true;
      return {
        mode: "rpc" as const,
        rows: await hydrateRecommendationRows(page.rows),
        hasMore: page.has_more === true,
        recommendation: { sessionId: page.session_id, cursor: page.cursor! },
      };
    }
    if (!isMissingSchema(result.error)) throw result.error;
    available = false;
  }
  const page = await fetchFeedPage(
    { sort: "for_you", topic: null, search: "" } as FeedQuery,
    fallbackOffset,
    limit
  );
  return { ...page, recommendation: null as RecommendationCursor | null };
}

export async function recordFeedInterest(
  ownerId: string,
  events: Array<NativeFeedInterestEvent>
): Promise<void> {
  if (!ownerId || !events.length) return;
  const payload = events.slice(0, 40).map((event) => ({
    post_id: event.post_id,
    kind: event.kind,
    ...(typeof event.dwell_ms === "number" && event.dwell_ms > 0
      ? { dwell_ms: Math.min(600_000, Math.round(event.dwell_ms)) }
      : {}),
    event_id: event.event_id ?? newFeedInterestId(),
  }));
  const result = await feedRpc("record_feed_interest", {
    p_owner: ownerId,
    p_events: payload,
  });
  if (result.error) throw result.error;
}
