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

let available: boolean | null = null;

export async function fetchRecommendedFeedPage(
  cursor: RecommendationCursor | null,
  limit: number,
  fallbackOffset: number
) {
  if (available !== false) {
    let result = await supabase.rpc("feed_recommendation_page", {
      p_session: cursor?.sessionId ?? null,
      p_cursor: cursor?.cursor ?? 0,
      p_limit: limit,
    });
    // If a 30-minute ranking session expired mid-scroll, seamlessly open a fresh session once.
    if (result.error?.code === "22023" && cursor !== null) {
      result = await supabase.rpc("feed_recommendation_page", {
        p_session: null,
        p_cursor: 0,
        p_limit: limit,
      });
    }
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
    ...(event.event_id ? { event_id: event.event_id } : {}),
  }));
  const result = await supabase.rpc("record_feed_interest", {
    p_owner: ownerId,
    p_events: payload,
  });
  if (result.error) throw result.error;
}
