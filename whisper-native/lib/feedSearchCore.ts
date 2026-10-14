/**
 * Public whisper search, pure parts.
 *
 * No React Native, no Supabase, no storage: these functions are unit-tested
 * from Node. The server does the searching (`public_feed_page` with `p_search`),
 * and it applies blocking, reports and expiry. This module only prepares the
 * query and, for the table fallback, applies the same rules on the client.
 */
import type { FeedPost } from "./types";

export const SEARCH_MAX_CHARS = 100;
export const RECENT_SEARCH_LIMIT = 8;

/** Collapses whitespace, trims, and caps length. An empty result means "no search". */
export function normalizeSearchQuery(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, SEARCH_MAX_CHARS);
}

/**
 * Escapes the LIKE wildcards so the user's `%` and `_` are matched literally.
 * PostgreSQL's ILIKE uses backslash as its default escape character, which is
 * what this relies on. Without this, a search for "100%" matches everything.
 */
export function escapeLikePattern(query: string): string {
  return query.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * The client-side equivalent of the server's search, used only when the RPC is
 * unavailable. Matches the server's rules: root posts only (replies are not
 * search results), the topic filter, and a case-insensitive literal substring.
 */
export function filterFallbackRows(
  rows: FeedPost[],
  query: { topic: string | null; search: string },
): FeedPost[] {
  const needle = normalizeSearchQuery(query.search).toLowerCase();
  return rows.filter((row) => {
    if (query.topic && row.topic !== query.topic) return false;
    if (!needle) return true;
    if (row.parent_post_id) return false;
    return (row.body ?? "").toLowerCase().includes(needle);
  });
}

/**
 * Adds a query to the front of the recent list: trimmed, de-duplicated
 * case-insensitively (the newest spelling wins), and capped.
 */
export function pushRecentSearch(recent: string[], raw: string): string[] {
  const query = normalizeSearchQuery(raw);
  if (!query) return recent;
  const key = query.toLowerCase();
  const rest = recent.filter((item) => item.toLowerCase() !== key);
  return [query, ...rest].slice(0, RECENT_SEARCH_LIMIT);
}

export function removeRecentSearch(recent: string[], raw: string): string[] {
  const key = normalizeSearchQuery(raw).toLowerCase();
  return recent.filter((item) => item.toLowerCase() !== key);
}

/** Keeps only plain strings from storage, so a corrupt value yields an empty list. */
export function parseRecentSearches(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const query = normalizeSearchQuery(item);
    if (query) out.push(query);
    if (out.length >= RECENT_SEARCH_LIMIT) break;
  }
  return out;
}
