import { supabase } from "./supabase";
import { fetchFeedPage, type FeedQuery } from "./feed";
import { renderableFeedRows } from "./feedRows";
import { searchPeople } from "./peopleSearch";
import { explicitSearchHandle, parsePremiumSearch } from "./premiumSearchCore";
import type { FeedPost } from "./types";

export type SearchCursor = Record<string, unknown>;
export type SearchPerson = { id: string; name: string; friend?: boolean };
export type SearchPage<T> = { rows: T[]; cursor: SearchCursor | null; hasMore: boolean; indexed: boolean };
const missing = (error: { code?: string }) => ["42883", "PGRST202"].includes(error.code ?? "");
function throwIfAborted(signal?: AbortSignal) { if (signal?.aborted) throw new Error("Search cancelled"); }
const cache = new Map<string, { at: number; page: SearchPage<FeedPost>; bytes: number }>();
const CACHE_BYTES = 2 * 1024 * 1024;
export function searchCacheKey(owner: string | null, query: string, sort: string, topic: string | null, media: boolean) {
  return JSON.stringify([owner ?? "guest", query, sort, topic, media]);
}
export function peekSearchPage(key: string): SearchPage<FeedPost> | null {
  const saved = cache.get(key); if (!saved || Date.now() - saved.at > 5 * 60000) return null;
  return saved.page;
}
export async function searchPosts(options: { query: string; sort: "new" | "trending"; topic: string | null; media: boolean;
  owner: string | null; cursor?: SearchCursor | null; signal?: AbortSignal; offset?: number }): Promise<SearchPage<FeedPost>> {
  const parsed = parsePremiumSearch(options.query);
  throwIfAborted(options.signal);
  const request = supabase.rpc("search_whisper_posts", { p_query: parsed.text, p_sort: options.sort === "new" ? "latest" : "top",
    p_topic: options.topic, p_cursor: options.cursor ?? null, p_limit: 20,
    p_filters: { author: parsed.author, has_image: options.media || parsed.hasImage, has_poll: parsed.hasPoll,
      has_link: parsed.hasLink, verified_only: parsed.verifiedOnly, min_likes: parsed.minLikes,
      since: parsed.since, until: parsed.until, phrases: parsed.phrases, excluded: parsed.excluded } });
  const { data, error } = await (options.signal ? request.abortSignal(options.signal) : request);
  throwIfAborted(options.signal);
  let page: SearchPage<FeedPost>;
  if (error) {
    if (!missing(error)) throw error;
    const query: FeedQuery = { search: options.media ? `${options.query} filter:photos` : options.query, sort: options.sort, topic: options.topic };
    const old = await fetchFeedPage(query, options.offset ?? 0, 20);
    throwIfAborted(options.signal);
    page = { rows: old.rows, cursor: null, hasMore: old.mode === "rpc" && old.hasMore, indexed: false };
  } else {
    const result = data as { rows?: unknown; cursor?: SearchCursor | null; has_more?: boolean } | null;
    page = { rows: renderableFeedRows(result?.rows), cursor: result?.cursor ?? null, hasMore: result?.has_more === true, indexed: true };
  }
  if (!options.cursor && !options.offset) {
    const key = searchCacheKey(options.owner, options.query, options.sort, options.topic, options.media);
    cache.delete(key);
    const bytes = JSON.stringify(page).length * 2;
    if (bytes <= CACHE_BYTES) cache.set(key, { at: Date.now(), page, bytes });
    while (cache.size > 6 || [...cache.values()].reduce((sum, value) => sum + value.bytes, 0) > CACHE_BYTES) cache.delete(cache.keys().next().value!);
  }
  return page;
}
export async function searchPeoplePage(query: string, cursor: SearchCursor | null = null, signal?: AbortSignal, limit = 20): Promise<SearchPage<SearchPerson>> {
  throwIfAborted(signal);
  const request = supabase.rpc("search_whisper_people", { p_query: query.trim().replace(/^@/, "").slice(0, 100),
    p_handle: explicitSearchHandle(query), p_cursor: cursor, p_limit: limit });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  throwIfAborted(signal);
  if (error) {
    if (!missing(error)) throw error;
    const offset = Number(cursor?.legacy_offset) || 0;
    const rows = await searchPeople(query, offset); throwIfAborted(signal);
    return { rows, cursor: rows.length === 50 ? { legacy_offset: offset + rows.length } : null, hasMore: rows.length === 50, indexed: false };
  }
  const result = data as { rows?: SearchPerson[]; cursor?: SearchCursor | null; has_more?: boolean } | null;
  return { rows: (result?.rows ?? []).filter(row => typeof row.id === "string" && typeof row.name === "string"),
    cursor: result?.cursor ?? null, hasMore: result?.has_more === true, indexed: true };
}
