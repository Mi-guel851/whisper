"use client";

import { supabase } from "@/lib/supabase/client";
import { isOnline } from "@/lib/offline";
import { visiblePostsForViewer } from "@/lib/feedVisibilityCore";
import { fetchPublicFeedVerifiedAuthors } from "@/lib/verification";
import type { FeedLike, FeedPost, FeedSort } from "@/lib/feed";
import {
  filterRowsLocally,
  hasActiveFilters,
  parseSearchQuery,
  searchRpcArgs,
  stripSearchFilters,
} from "@/lib/feedSearchFilters";

/**
 * Feed data access.
 *
 * Two paths, and the split matters:
 *
 *   RPC path       `public_feed_page` ranks, filters, paginates and personalises
 *                  server-side, over the whole window. This is the real feed.
 *   Fallback path  the original column-probing select against the table, which
 *                  is exactly what this screen did before. Ranking then happens
 *                  client-side over the loaded window.
 *
 * The fallback is not defensive padding — migrations in this project are applied
 * by hand, so between deploying this code and running the SQL there is a real
 * interval where the RPC does not exist. A feed that hard-depended on it would
 * be a blank screen for that whole interval.
 *
 * The two paths are mutually exclusive by construction: topics, photos and polls
 * all arrive in the same migration as the RPC, so if the RPC is missing those
 * columns are missing too and none of the new UI has anything to render. That is
 * why the fallback still probes only `parent_post_id` and `view_count` — there is
 * no state of the world where it needs to probe more.
 */

export const FEED_PAGE_SIZE = 10;

/**
 * Columns beyond the original feed schema.
 *
 * Support is probed per column, not as a prefix cascade. These ship in
 * independent migrations, so any combination of them can be missing — and an
 * earlier version dropped them from the end of this list one at a time, which
 * coupled them together. On a database missing only `view_count`, the first
 * retry discarded `parent_post_id` — the column that tells a reply from a post —
 * while keeping the column that actually didn't exist. The query failed again and
 * the feed fell all the way back to the bare table, so threading died because of
 * an unrelated missing column.
 */
const BASE_COLUMNS = "id,author_id,body,whisper_link,created_at,expires_at";
const OPTIONAL_COLUMNS = ["parent_post_id", "view_count", "author_role"] as const;

/**
 * `image_path` is deliberately absent from every select in this file.
 *
 * Not because the bucket is unguarded — it is private, with no select policy at
 * all — but because the client has no use for the key: the bytes come from
 * /api/feed/photo by post id, which is where the view-once receipt and the
 * blocking check live. Withholding it is defence in depth, so a future component
 * cannot accidentally build a storage URL and route around either.
 *
 * It is not an anonymity measure, and it would be wrong to describe it as one:
 * `author_id` is in BASE_COLUMNS because the client needs it to render a stable
 * anonymous name and avatar per author, so correlating two posts to one author is
 * already possible by design. The pseudonym is the anonymity boundary here, not
 * the absence of the key.
 */


/**
 * The ranking RPC intentionally omits profile fields. Resolve the stored
 * identity choice separately, then load profile details only for authors who
 * opted in. A query/schema failure always degrades to anonymous presentation.
 */
export async function withFeedAuthorIdentity(rows: FeedPost[]): Promise<FeedPost[]> {
  if (rows.length === 0) return rows;
  const postIds = [...new Set(rows.map((row) => row.id).filter(Boolean))];
  const modesResult = await supabase
    .from("public_feed_posts")
    .select("id,is_anonymous")
    .in("id", postIds);
  const modes = new Map<string, boolean>();
  if (!modesResult.error) {
    for (const row of modesResult.data ?? []) {
      modes.set(row.id, row.is_anonymous !== false);
    }
  }

  const publicAuthorIds = [...new Set(rows
    .filter((row) => modes.get(row.id) === false || row.is_anonymous === false)
    .map((row) => row.author_id)
    .filter(Boolean))];
  const profilesById = new Map<string, { username: string | null; avatar_url: string | null }>();
  if (publicAuthorIds.length) {
    const { data, error } = await supabase
      .from("profiles")
      .select("id,username,avatar_url")
      .in("id", publicAuthorIds);
    if (!error) {
      for (const profile of data ?? []) profilesById.set(profile.id, profile);
    }
  }

  const galleryPostIds = rows
    .filter((row) => row.has_image === true && row.photo_view_once === false)
    .map((row) => row.id);
  const galleryByPost = new Map<string, Array<{ index: number; preview: string }>>();
  if (galleryPostIds.length) {
    const { data: photoRows, error: photoError } = await supabase
      .from("public_feed_post_photos")
      .select("post_id,image_index,image_preview")
      .in("post_id", galleryPostIds);
    if (!photoError) {
      for (const photo of photoRows ?? []) {
        const photos = galleryByPost.get(photo.post_id) ?? [];
        photos.push({ index: Number(photo.image_index), preview: photo.image_preview });
        galleryByPost.set(photo.post_id, photos);
      }
    }
  }

  return rows.map((row) => {
    const isAnonymous = modes.get(row.id) ?? row.is_anonymous ?? true;
    const profile = isAnonymous ? null : profilesById.get(row.author_id);
    const additional = (galleryByPost.get(row.id) ?? [])
      .sort((left, right) => left.index - right.index)
      .map((photo) => photo.preview);
    return {
      ...row,
      ...(additional.length ? { additional_image_previews: additional } : {}),
      is_anonymous: isAnonymous,
      author_display_name: null, // private: even explicit public-post authorship never discloses the chat name
      author_username: isAnonymous ? null : profile?.username ?? row.author_username ?? null,
      author_avatar_url: isAnonymous ? null : profile?.avatar_url ?? row.author_avatar_url ?? null,
    };
  });
}

export type FeedQuery = {
  sort: FeedSort;
  topic: string | null;
  search: string;
};

export type FeedPageResponse =
  | { mode: "rpc"; rows: FeedPost[]; hasMore: boolean; stale?: boolean }
  /** The whole live window in one response, as before. The caller paginates it. */
  | { mode: "fallback"; rows: FeedPost[]; threaded: boolean };

/* --------------------------------------------------------------------------
 * The offline snapshot
 * ------------------------------------------------------------------------ */

const SNAPSHOT_PREFIX = "whisper-feed-snapshot:v2:";
let legacySnapshotsRemoved = false;
function removeLegacyFeedSnapshots() {
  if (legacySnapshotsRemoved || typeof window === "undefined") return;
  legacySnapshotsRemoved = true;
  try {
    // v1 persisted author_display_name in public feed rows. It must never be
    // replayed after a chat-name hide or another user's session on this device.
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith("whisper-feed-snapshot:") && !key.startsWith(SNAPSHOT_PREFIX)) {
        window.localStorage.removeItem(key);
      }
    }
  } catch { /* Storage disabled; no legacy snapshot can be read either. */ }
}

/**
 * How long a snapshot is worth showing. The feed itself only holds a week, so
 * anything older than that is guaranteed to be entirely expired posts — showing
 * them would be presenting a feed of things that no longer exist.
 */
const SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;

/** Search is excluded on purpose — see the note on `fetchFeedPage`. */
function snapshotKey(query: FeedQuery): string | null {
  removeLegacyFeedSnapshots();
  if (query.search.trim()) return null;
  /* `search` is the whole filter grammar, so this one line covers tokens too. */
  return `${SNAPSHOT_PREFIX}${query.sort}:${query.topic ?? "all"}`;
}

function cacheFirstPage(query: FeedQuery, offset: number, rows: FeedPost[]) {
  if (offset !== 0 || rows.length === 0) return;
  const key = snapshotKey(query);
  if (!key || typeof window === "undefined") return;

  try {
    window.localStorage.setItem(
      key,
      /* Capped: a snapshot exists to fill the first screen, not to mirror the
         feed. Twelve rows is more than fits on a phone. */
      JSON.stringify({ at: Date.now(), rows: rows.slice(0, 12) })
    );
  } catch {
    /* Quota, or storage denied in a private window. A missing snapshot is a
       normal state, so there is nothing to report. */
  }
}

function readFirstPage(query: FeedQuery): FeedPost[] | null {
  const key = snapshotKey(query);
  if (!key || typeof window === "undefined") return null;

  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as { at?: number; rows?: FeedPost[] };
    if (!parsed.at || !Array.isArray(parsed.rows)) return null;
    if (Date.now() - parsed.at > SNAPSHOT_TTL_MS) {
      window.localStorage.removeItem(key);
      return null;
    }
    return parsed.rows;
  } catch {
    return null;
  }
}

type QueryError = { code?: string; message?: string } | null;

/**
 * Whether an error means "this function/column isn't in the schema" as opposed to
 * "the request failed".
 *
 * The distinction decides whether to permanently downgrade to the fallback. A
 * dropped connection must not disable the RPC for the rest of the session, and a
 * genuinely absent function must not be retried on every scroll.
 */
function isMissingSchema(error: QueryError) {
  if (!error) return false;
  if (error.code === "42883" || error.code === "42703" || error.code === "PGRST202") return true;
  return /does not exist|could not find the function|schema cache/i.test(error.message ?? "");
}

/** Cached across calls: once we know, we stop asking. */
let rpcAvailable: boolean | null = null;

/*
 * Whether `record_public_feed_impressions` exists. Tracked separately from
 * `rpcAvailable`: impressions ship in a different migration
 * (202608030001_public_feed_metrics.sql) from the feed reader, so a database can
 * easily have one and not the other, and letting a missing counter disable the
 * whole ranked feed would be a bad trade.
 */
let impressionsAvailable: boolean | null = null;

/**
 * The value the RPC returns for each post it touched: the post id and the
 * authoritative, database-computed view count after recording.
 */
export type RecordedView = { post_id: string; view_count: number };

/**
 * Records views for a batch of posts.
 *
 * The database increments atomically (a trigger does `view_count = view_count +
 * 1` per inserted row, serialised by Postgres), then the RPC returns the new
 * count per post. The caller applies those counts directly — the client never
 * guesses with a read-modify-write of its own.
 *
 * Returns the posts that were **not** recorded, so the caller can put them back
 * and try again on the next flush, plus the counts that *were* recorded. That
 * split is the point of this function living here rather than inline in the page:
 * a transient network failure used to clear the pending set and then bail, which
 * silently threw away real views and is the likeliest reason a post's counter
 * sits at zero while people are plainly reading it.
 *
 * An empty `failed` array means "all recorded". The permanent case — the
 * function does not exist — also returns `failed: []` and `counts: []`, because
 * retrying it forever would be worse than losing the count. On that path the
 * caller falls back to realtime, which still carries the new count when another
 * viewer triggers it.
 */
export async function recordImpressions(
  postIds: string[]
): Promise<{ failed: string[]; counts: RecordedView[] }> {
  if (postIds.length === 0) return { failed: [], counts: [] };

  /* The route first. It writes the same ledger rows with the service role and a
     real `ON CONFLICT DO NOTHING`, so it counts views on a database whose
     recorder function is broken or missing entirely — which is exactly the
     state this project was in when every counter sat at zero. It is also the
     only writer a signed-out reader has: the RPC below runs as the caller and
     cannot insert a row whose viewer is "nobody". */
  const viaRoute = await recordImpressionsViaRoute(postIds);
  if (viaRoute) return viaRoute;

  /* Route unavailable (404/405/5xx/offline). The RPC needs a session — without
     one it answers 401, which the caller would read as transient and re-queue
     forever. Drop the batch instead of looping on a refusal that cannot change. */
  const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
  if (!data.session) return { failed: postIds, counts: [] };

  return recordImpressionsViaRpc(postIds);
}

/**
 * Whether the server route answered. `null` means "try the RPC instead" — the
 * route 404s on a deployment that has not shipped it yet, and a network blip
 * deserves the other path rather than a dropped batch.
 */
let impressionsRouteAvailable: boolean | null = null;

async function recordImpressionsViaRoute(
  postIds: string[]
): Promise<{ failed: string[]; counts: RecordedView[] } | null> {
  // Retry the route after deployment/configuration repairs; never disable for the process lifetime.

  let accessToken: string | null = null;
  try {
    const { data } = await supabase.auth.getSession();
    accessToken = data.session?.access_token ?? null;
  } catch {
    /* No session *store* is not the same as no session: a guest has neither. */
    accessToken = null;
  }

  /* SIGNED OUT IS NOT "NOBODY TO ATTRIBUTE A VIEW TO" — 2026-10-20.
   *
   * This used to `return { failed: [], counts: [] }` here, and that single line
   * is why the counters sat at zero through three fixes: the public feed is
   * public, most readers of a shared link are not signed in, and every one of
   * them was answered with a successful-looking empty result that recorded
   * nothing. The route now identifies a guest from its own cookie and writes the
   * guest ledger, so the request is sent either way — only the Authorization
   * header is conditional. */
  try {
    const res = await fetch("/api/feed/view", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify({ postIds }),
    });

    if (res.status === 404 || res.status === 405) {
      impressionsRouteAvailable = false;
      return null;
    }

    const json = (await res.json().catch(() => ({}))) as {
      counts?: { post_id?: unknown; view_count?: unknown }[];
    };

    /* 401 is not transient — a session that the server refuses will keep being
       refused, and retrying it on every scroll is noise. */
    if (res.status === 401 || res.status === 403) return { failed: postIds, counts: [] };

    /* The route is there but this request failed — a missing service key, a
       database fault. Try the other writer before calling the views lost. */
    if (res.status >= 500) return null;

    /* 429: real views worth keeping, so the caller retries them. */
    if (!res.ok) return { failed: postIds, counts: [] };

    impressionsRouteAvailable = true;
    const counts = (json.counts ?? []).flatMap((row) =>
      typeof row.post_id === "string"
        ? [{ post_id: row.post_id, view_count: Number(row.view_count) || 0 }]
        : []
    );
    return { failed: [], counts };
  } catch {
    /* Offline. The page's flush already holds the batch when it knows it is
       offline; this is the case it cannot see. */
    return null;
  }
}

/**
 * The database recorder, kept as the fallback.
 *
 * Correct only where `record_public_feed_impressions` carries its
 * `on conflict ... do nothing` (restored by
 * 202610200003_feed_analytics_recording.sql); without it a repeat view aborts
 * the whole insert and the batch is lost. That is why the route above is tried
 * first and this is not the primary path.
 */
async function recordImpressionsViaRpc(
  postIds: string[]
): Promise<{ failed: string[]; counts: RecordedView[] }> {
  if (impressionsAvailable === false) return { failed: postIds, counts: [] };

  const { data, error } = await supabase.rpc("record_public_feed_impressions", {
    post_ids: postIds,
  });

  if (!error) {
    impressionsAvailable = true;
    const counts = ((data || []) as { post_id: string; view_count: number }[]).map(
      (row) => ({ post_id: row.post_id, view_count: Number(row.view_count) || 0 })
    );
    return { failed: [], counts };
  }

  /* A permission error (42501) is permanent in exactly the same way a missing
     function is: this database will refuse this caller every time. Retrying it
     on every scroll is the loop that used to keep a broken batch alive forever. */
  if (isMissingSchema(error) || error.code === "42501") {
    /* Permanent. Said once, then never again — this is called on every scroll and a
       warning per batch would bury the console. The early return above already
       guarantees we have not been here before, so this needs no second guard. */
    console.warn(
      "Feed impressions: record_public_feed_impressions is missing and /api/feed/view did not answer. " +
        "Apply supabase/migrations/202610200003_feed_analytics_recording.sql to enable view counts."
    );
    impressionsAvailable = false;
    return { failed: postIds, counts: [] };
  }

  /* Transient — a dropped connection, a timeout, a rate limit. These are real
     views and they are worth keeping, so they go back to the caller. */
  console.warn("Impression batch failed, will retry:", error.message, error.code ?? "");
  return { failed: postIds, counts: [] };
}

/** True when view counts are known to be unavailable on this database. */
export function areImpressionsAvailable() {
  return impressionsAvailable;
}

/** Exposed for the page's one-time "running in degraded mode" notice. */
export function isFeedRpcAvailable() {
  return rpcAvailable;
}

/**
 * Whether search filters are applied by the database.
 *
 * `null` means "not known yet" and reads as true: the first search asks the
 * server. `false` means the migration is missing and the UI can explain that a
 * filtered search is limited to the loaded page — a narrower answer than the
 * person asked for, and one worth admitting rather than hiding.
 */
export function isSearchFilteringServerSide() {
  return searchRpcAvailable !== false;
}

/* The answer changes once per session — after the first search — and the filter
   row that has to explain it is already mounted. A subscription is what lets
   the row update itself instead of waiting for the next keystroke. */
const searchModeListeners = new Set<() => void>();

export function subscribeSearchFiltering(listener: () => void): () => void {
  searchModeListeners.add(listener);
  return () => {
    searchModeListeners.delete(listener);
  };
}

function setSearchRpcAvailable(next: boolean) {
  if (searchRpcAvailable === next) return;
  searchRpcAvailable = next;
  for (const listener of searchModeListeners) listener();
}

/**
 * The arguments for one page.
 *
 * Two readers exist: `public_feed_search` (202610210002) understands the search
 * grammar, and `public_feed_page` — which every older build of the app calls —
 * understands only free text. `searchRpcAvailable` tracks which one this
 * session may use so a database that has not had the migration applied still
 * answers, with the filters applied client-side over the loaded window.
 */
function rpcArgs(query: FeedQuery, limit: number, offset: number) {
  const filters = parseSearchQuery(query.search);
  return {
    p_sort: query.sort,
    p_topic: query.topic,
    p_limit: limit,
    p_offset: offset,
    ...searchRpcArgs(filters),
  };
}

function legacyRpcArgs(query: FeedQuery, limit: number, offset: number) {
  const search = stripSearchFilters(query.search);
  return {
    p_sort: query.sort,
    p_topic: query.topic,
    p_search: search.length ? search : null,
    p_limit: limit,
    p_offset: offset,
  };
}

/** Whether this database has `public_feed_search`. Independent of `rpcAvailable`. */
let searchRpcAvailable: boolean | null = null;

/* Cap for the fallback (no-RPC) path. The client keeps this window in memory
   and pages it with local slices, so the only cost of a bigger number is a
   bigger one-shot payload AND an every-refresh re-download of it. The RPC
   path clamps deep offsets at 2000 (migration 202609070001 §8); 500 is the
   equivalent guard for a database that hasn't got the RPC. Anyone genuinely
   browsing past 500 live posts is on the RPC path. */
const FEED_FALLBACK_MAX = 500;

/** The original table select, capped at the most recent FEED_FALLBACK_WINDOW. */
async function fetchWholeWindow(): Promise<{ rows: FeedPost[]; threaded: boolean }> {
  const select = (columns: string) =>
    supabase
      .from("public_feed_posts")
      .select(columns)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(FEED_FALLBACK_MAX);

  const all = [BASE_COLUMNS, ...OPTIONAL_COLUMNS].join(",");
  const first = await select(all);

  if (!first.error) {
    return { rows: (first.data || []) as unknown as FeedPost[], threaded: true };
  }

  console.warn(`Public feed select failed with [${all}]:`, first.error.message);

  /* Probe each optional column alone, so one missing column cannot take an
     unrelated one down with it. `limit(1)` costs a schema check, not a copy of
     the feed. */
  const supported: string[] = [];
  for (const column of OPTIONAL_COLUMNS) {
    const { error } = await supabase.from("public_feed_posts").select(`id,${column}`).limit(1);
    if (!error) supported.push(column);
    else console.warn(`Public feed column [${column}] unavailable:`, error.message);
  }

  const columns = [BASE_COLUMNS, ...supported].join(",");
  const { data, error } = await select(columns);

  if (error) {
    console.error(`Public feed select failed with [${columns}]:`, error.message);
    return { rows: [], threaded: false };
  }

  return {
    rows: (data || []) as unknown as FeedPost[],
    threaded: supported.includes("parent_post_id"),
  };
}

/**
 * One page of the feed.
 *
 * `offset` is only meaningful on the RPC path; the fallback returns the whole
 * window and the caller slices it, which is what it already did.
 *
 * OFFLINE
 *
 * Page 0 of each (sort, topic) view is written to localStorage on success and
 * replayed when the network cannot be reached, so opening the feed with no
 * connection shows the whispers you last saw rather than an empty state.
 *
 * Only page 0, and only when there is no search term. Deeper pages are a
 * continuation of a list whose head may now be stale, and a cached page 3 grafted
 * onto a fresh page 0 produces a feed with holes and repeats in it. A search is a
 * question about live data; answering it from a snapshot would be inventing
 * results.
 *
 * The feed needs this explicitly, unlike the rest of the app: every other screen
 * reads with `.select()`, which is a GET the service worker can cache on its own.
 * `public_feed_page` is an RPC — a POST — and POSTs are deliberately never cached
 * there, because that is also how coins are spent and photos are claimed.
 */
export async function fetchFeedPage(
  query: FeedQuery,
  offset = 0,
  limit = FEED_PAGE_SIZE
): Promise<FeedPageResponse> {
  if (rpcAvailable !== false) {
    const filters = parseSearchQuery(query.search);

    if (searchRpcAvailable !== false) {
      const { data, error } = await supabase.rpc("public_feed_search", rpcArgs(query, limit, offset));

      if (!error) {
        setSearchRpcAvailable(true);
        rpcAvailable = true;
        const rows = await withFeedAuthorIdentity((data || []) as FeedPost[]);
        cacheFirstPage(query, offset, rows);
        /* A short page is the end of the feed. Asking for a count as well would
           double the query cost to learn something the page length already says. */
        return { mode: "rpc", rows, hasMore: rows.length === limit };
      }

      if (isMissingSchema(error)) {
        /* The migration has not been applied. Say so once — the search still
           works, narrowed on the client over the page — and never ask again. */
        console.warn(
          "public_feed_search is missing; search filters run over the loaded page. " +
            "Apply supabase/migrations/202610210002_feed_search_filters.sql for server-side filtering."
        );
        setSearchRpcAvailable(false);
      } else {
        console.warn("public_feed_search failed, retrying via public_feed_page:", error.message);
      }
    }

    const legacy = await supabase.rpc("public_feed_page", legacyRpcArgs(query, limit, offset));

    if (!legacy.error) {
      rpcAvailable = true;
      const rows = await withFeedAuthorIdentity((legacy.data || []) as FeedPost[]);
      /* The legacy reader matched the free text; the filter tokens are the part
         it does not know about. Applied here over the page rather than dropped,
         because dropping them would answer a photo-only search with text posts
         and no explanation. */
      const narrowed = hasActiveFilters(filters) ? filterRowsLocally(rows, filters) : rows;
      cacheFirstPage(query, offset, narrowed);
      return { mode: "rpc", rows: narrowed, hasMore: rows.length === limit };
    }

    if (isMissingSchema(legacy.error)) {
      console.warn("public_feed_page unavailable, using the direct table read:", legacy.error.message);
      rpcAvailable = false;
    } else {
      /* Transient. Fall through to the table read for this request only, so a
         blip degrades one page instead of the session. */
      console.warn("public_feed_page failed, retrying via the table:", legacy.error.message);
    }
  }

  const windowResult = await fetchWholeWindow();
  const allRows = await withFeedAuthorIdentity(windowResult.rows);
  const rows = hasActiveFilters(parseSearchQuery(query.search))
    ? filterRowsLocally(allRows, parseSearchQuery(query.search))
    : allRows;
  const threaded = windowResult.threaded;

  /* Nothing came back and there is no connection to explain it — so this is the
     offline case rather than a genuinely empty feed, and the snapshot is a better
     answer than a blank screen. Checked in this order deliberately: an empty feed
     on a working connection must still read as empty. */
  if (rows.length === 0 && !isOnline()) {
    const snapshot = readFirstPage(query);
    if (snapshot) return { mode: "rpc", rows: await withFeedAuthorIdentity(snapshot), hasMore: false, stale: true };
  }

  cacheFirstPage(query, offset, rows);
  return { mode: "fallback", rows, threaded };
}

/**
 * Posts that arrived after `sinceIso` — the refresh path.
 *
 * WHY THIS CANNOT JUST BE `fetchFeedPage(query, 0)`
 *
 * Page 0 is the top of the *ranking*, and the ranking is a sort over the whole
 * live window. A whisper posted thirty seconds ago has no likes, no replies and
 * no views yet, so on `trending`, `discussed` and `for_you` it ranks near the
 * bottom and page 0 is byte-for-byte identical to the page the reader is
 * already looking at. Pull-to-refresh then does nothing visible, which reads as
 * "refresh is broken" — and on `new`, page 0 is right until the reader has
 * scrolled and a page of ten new posts pushes the earlier ones off.
 *
 * So the refresh asks a different question: everything created after the newest
 * instant already on screen, newest first, regardless of the sort in force.
 * That is what "new" means to a person pulling the list down, and it is a
 * `p_since` cursor rather than the "last seen" marker because the marker is
 * per-device memory and this has to be true on a device that has never opened
 * the feed before.
 *
 * Returns [] rather than throwing: a refresh that cannot reach the server
 * leaves the list exactly as it was.
 */
export async function fetchNewerPosts(
  query: FeedQuery,
  sinceIso: string | null,
  limit = 50
): Promise<FeedPost[]> {
  /* No cursor and no rows: the caller's own first page is the answer. */
  if (!sinceIso) return [];

  const filters = parseSearchQuery(query.search);

  if (rpcAvailable !== false && searchRpcAvailable !== false) {
    const { data, error } = await supabase.rpc("public_feed_search", {
      p_sort: "new",
      p_topic: query.topic,
      p_limit: limit,
      p_offset: 0,
      ...searchRpcArgs({ ...filters, since: sinceIso }),
    });
    if (!error) {
      setSearchRpcAvailable(true);
      return withFeedAuthorIdentity((data || []) as FeedPost[]);
    }
    if (isMissingSchema(error)) setSearchRpcAvailable(false);
    else console.warn("Refresh query failed, falling back:", error.message);
  }

  if (rpcAvailable !== false) {
    /* The legacy reader has no cursor, so it is asked for the newest page in
       the same topic/search and filtered here. Still correct, just narrower. */
    const { data, error } = await supabase.rpc("public_feed_page", {
      ...legacyRpcArgs(query, limit, 0),
      p_sort: "new",
    });
    if (!error) {
      const cutoff = Date.parse(sinceIso);
      const rows = ((data || []) as FeedPost[]).filter(
        (row) => Number.isFinite(Date.parse(row.created_at)) && Date.parse(row.created_at) > cutoff
      );
      return withFeedAuthorIdentity(hasActiveFilters(filters) ? filterRowsLocally(rows, filters) : rows);
    }
    if (isMissingSchema(error)) rpcAvailable = false;
  }

  const windowResult = await fetchWholeWindow();
  const cutoff = Date.parse(sinceIso);
  const rows = windowResult.rows.filter(
    (row) => Number.isFinite(Date.parse(row.created_at)) && Date.parse(row.created_at) > cutoff
  );
  const filtered = hasActiveFilters(filters) ? filterRowsLocally(rows, filters) : rows;
  return withFeedAuthorIdentity(filtered.slice(0, limit));
}

/** A ranked feed RPC excludes blocked authors and posts reported by the
 * current viewer. An id-filtered table read (permalink, quote, notification)
 * bypasses that RPC, so apply the same exclusions here. Fail closed if a
 * signed-in reader's relationship state cannot be checked; a guest has none.
 * Never select a media storage path as part of this check. */
async function filterDirectPostVisibility(rows: FeedPost[]): Promise<FeedPost[]> {
  if (!rows.length) return rows;
  let viewerId: string | undefined;
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) return [];
    viewerId = data.session?.user.id;
  } catch { return []; }
  if (!viewerId) return rows;

  const authors = [...new Set(rows.map((row) => row.author_id))];
  const ids = rows.map((row) => row.id);
  const [outgoing, incoming, reports] = await Promise.all([
    supabase.from("blocked_users").select("blocked_user_id")
      .eq("user_id", viewerId).in("blocked_user_id", authors),
    supabase.from("blocked_users").select("user_id")
      .eq("blocked_user_id", viewerId).in("user_id", authors),
    supabase.from("public_feed_reports").select("post_id")
      .eq("reporter_id", viewerId).in("post_id", ids),
  ]);
  if (outgoing.error || incoming.error || reports.error) {
    console.warn("[feed] Could not check permalink visibility; refusing direct read.");
    return [];
  }
  const blocked = new Set([
    ...(outgoing.data ?? []).map((row) => row.blocked_user_id),
    ...(incoming.data ?? []).map((row) => row.user_id),
  ]);
  const reported = new Set((reports.data ?? []).map((row) => row.post_id));
  return visiblePostsForViewer(rows, blocked, reported);
}

/** Every visible reply under one root, including nested replies. The RPC is
 * preferred for authoritative counts and personalized results; older databases
 * still get a bounded recursive walk rather than a blank conversation. */
export async function fetchThread(postId: string): Promise<FeedPost[] | null> {
  if (rpcAvailable !== false) {
    const { data, error } = await supabase.rpc("public_feed_thread", { p_post_id: postId });
    if (!error) return withFeedAuthorIdentity((data || []) as FeedPost[]);
    if (isMissingSchema(error)) rpcAvailable = false;
    else console.warn("Thread fetch failed:", error.message);
  }

  const found: FeedPost[] = [];
  const seen = new Set([postId]);
  let parents = [postId];
  for (let depth = 0; depth < 12 && parents.length && found.length < 200; depth++) {
    const select = (columns: string) => supabase.from("public_feed_posts")
      .select(columns)
      .in("parent_post_id", parents)
      .eq("hidden", false)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: true })
      .limit(200 - found.length);
    const rich = await select(`${BASE_COLUMNS},parent_post_id,view_count,topic,image_preview,is_view_once,poll_options,author_role,featured,quote_post_id,is_anonymous`);
    const { data, error } = rich.error ? await select(`${BASE_COLUMNS},parent_post_id`) : rich;
    if (error) return null;
    const next = await filterDirectPostVisibility(((data ?? []) as unknown as (FeedPost & { is_view_once?: boolean | null })[])
      .filter((row) => !seen.has(row.id))
      .map((row) => ({ ...row, has_image: Boolean(row.image_preview),
        photo_view_once: row.image_preview ? row.is_view_once !== false : undefined })));
    for (const row of next) seen.add(row.id);
    found.push(...next);
    parents = next.map((row) => row.id);
  }
  const resolved = await withFeedAuthorIdentity(found);
  const verified = await fetchPublicFeedVerifiedAuthors(resolved.map((row) => row.author_id));
  return resolved.map((row) => ({ ...row, author_verified: verified.has(row.author_id) }));
}

/** Whisper of the Day. Null when nothing has been engaged with yet. */
export async function fetchSpotlight(): Promise<FeedPost | null> {
  if (rpcAvailable === false) return null;

  const { data, error } = await supabase.rpc("public_feed_spotlight");
  if (error) {
    if (isMissingSchema(error)) rpcAvailable = false;
    return null;
  }
  const rows = await withFeedAuthorIdentity((data || []) as FeedPost[]);
  return rows[0] ?? null;
}

/**
 * Surprise Me.
 *
 * `exclude` is everything already served this session, so pressing the button
 * repeatedly walks the feed rather than circling three posts. Null means there is
 * nothing left, and the caller resets the exclusion list.
 */
export async function fetchRandomPost(exclude: string[]): Promise<FeedPost | null> {
  if (rpcAvailable === false) return null;

  const { data, error } = await supabase.rpc("public_feed_random", { p_exclude: exclude });
  if (error) {
    if (isMissingSchema(error)) rpcAvailable = false;
    else console.warn("Random whisper failed:", error.message);
    return null;
  }
  const rows = await withFeedAuthorIdentity((data || []) as FeedPost[]);
  return rows[0] ?? null;
}

/** Read any live post by id, including replies and posts below page 1.
 * The ranking reader only returns the first page, so it cannot be the sole
 * lookup for a share link. The direct read uses explicit PUBLIC fields (never
 * image_path); RLS plus the hidden/expiry filters reject unavailable posts. */
export async function fetchPostById(postId: string): Promise<FeedPost | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(postId)) return null;
  const base = (columns: string) => supabase
    .from("public_feed_posts")
    .select(columns)
    .eq("id", postId)
    .eq("hidden", false)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();

  // The rich read preserves media mode, quotes, polls and gallery covers on a
  // permalink, not just the text columns in the legacy feed fallback.
  const rich = await base(`${BASE_COLUMNS},parent_post_id,view_count,topic,image_preview,is_view_once,poll_options,author_role,featured,quote_post_id,is_anonymous`);
  const lean = rich.error ? await base(`${BASE_COLUMNS},parent_post_id`) : null;
  const row = !rich.error ? rich.data : !lean?.error ? lean?.data : (await base(BASE_COLUMNS)).data;
  if (!row) return null;
  const post = row as unknown as FeedPost & { is_view_once?: boolean | null };
  const hydrated: FeedPost = {
    ...post,
    has_image: Boolean(post.image_preview),
    photo_view_once: post.image_preview ? post.is_view_once !== false : undefined,
  };
  const visible = await filterDirectPostVisibility([hydrated]);
  const resolved = (await withFeedAuthorIdentity(visible))[0] ?? null;
  if (!resolved) return null;
  const verified = await fetchPublicFeedVerifiedAuthors([resolved.author_id]);
  return { ...resolved, author_verified: verified.has(resolved.author_id) };
}

/** Like rows for the fallback path, where counts aren't computed server-side. */
export async function fetchLikes(postIds: string[]): Promise<FeedLike[]> {
  if (!postIds.length) return [];
  const { data, error } = await supabase
    .from("public_feed_likes")
    .select("post_id,user_id")
    .in("post_id", postIds);

  if (error) {
    console.warn("Feed likes fetch failed:", error.message);
    return [];
  }
  return (data || []) as FeedLike[];
}

/**
 * Casts or changes a poll vote and returns the authoritative tallies.
 *
 * The RPC does the writing so the primary key can be the duplicate-vote
 * protection, and it returns the counts so the client never has to guess at a
 * total it is about to render.
 */
export async function votePoll(
  postId: string,
  optionIndex: number
): Promise<{ counts: number[] } | { error: string }> {
  const { data, error } = await supabase.rpc("vote_public_feed_poll", {
    p_post_id: postId,
    p_option_index: optionIndex,
  });

  if (error) {
    return {
      error: isMissingSchema(error)
        ? "Polls aren't available on this server yet."
        : error.message,
    };
  }
  return { counts: (data || []) as number[] };
}

export type ReportReason = "spam" | "harassment" | "sexual" | "violence" | "self_harm" | "other";

/**
 * Files a report.
 *
 * Inserted straight from the client because the row is entirely the reporter's
 * own: RLS pins `reporter_id` to `auth.uid()`, refuses self-reports, and the
 * primary key makes a second report a no-op rather than a duplicate. A server
 * route would add a hop and enforce nothing the table doesn't already.
 */
export async function reportPost(
  postId: string,
  reporterId: string,
  reason: ReportReason,
  details: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await supabase.from("public_feed_reports").insert({
    post_id: postId,
    reporter_id: reporterId,
    reason,
    details: details.trim() ? details.trim().slice(0, 400) : null,
  });

  if (!error) return { ok: true };

  // Already reported. The outcome the user wanted is the outcome they have.
  if (error.code === "23505" || /duplicate key/i.test(error.message)) {
    return { ok: true };
  }
  if (isMissingSchema(error)) {
    return { ok: false, error: "Reporting isn't available on this server yet." };
  }
  return { ok: false, error: error.message };
}

/** Blocks an author from the viewer's feed, reusing the existing block table. */
export async function blockAuthor(
  authorId: string,
  myId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await supabase
    .from("blocked_users")
    .insert({ user_id: myId, blocked_user_id: authorId });

  if (!error) return { ok: true };
  if (/duplicate key/i.test(error.message)) return { ok: true };
  return { ok: false, error: error.message };
}

/* --------------------------------------------------------------------------
 * Saved posts
 *
 * A save is a private pointer at a post, good for the rest of that post's week-long
 * life — see supabase/migrations/202608240002_saved_posts.sql for why it is a
 * pointer and not an archive. Three calls: toggle one, list mine, and mark which of
 * a page are already saved.
 * ------------------------------------------------------------------------ */

let savesAvailable: boolean | null = null;

/** True when saved posts are known to be unavailable on this database. */
export function areSavesAvailable() {
  return savesAvailable;
}

/**
 * Saves or unsaves a post. Returns the resulting state — `true` when it is now
 * saved — or `null` when the feature is not installed, so a caller can quietly hide
 * the control rather than show a toggle that does nothing.
 */
export async function toggleSave(postId: string): Promise<boolean | null> {
  const { data, error } = await supabase.rpc("toggle_public_feed_save", {
    p_post_id: postId,
  });

  if (!error) {
    savesAvailable = true;
    return Boolean(data);
  }

  if (isMissingSchema(error)) {
    savesAvailable = false;
    return null;
  }
  throw new Error(error.message);
}

/**
 * The signed-in user's saved posts, newest save first. Each row is a `FeedPost`
 * with a `saved_at`, so the feed's own components render it unchanged.
 *
 * Returns `mode: "unavailable"` rather than throwing on a database without the
 * migration, so the Saved page can show "not set up yet" instead of an error.
 */
export type SavedPost = FeedPost & { saved_at: string };

export async function fetchSavedPosts(
  offset = 0,
  limit = 20
): Promise<
  | { mode: "ok"; rows: SavedPost[]; hasMore: boolean }
  | { mode: "unavailable" }
> {
  const { data, error } = await supabase.rpc("public_feed_saved", {
    p_limit: limit,
    p_offset: offset,
  });

  if (error) {
    if (isMissingSchema(error)) {
      savesAvailable = false;
      return { mode: "unavailable" };
    }
    throw new Error(error.message);
  }

  savesAvailable = true;
  const rows = await withFeedAuthorIdentity((data || []) as SavedPost[]) as SavedPost[];
  return { mode: "ok", rows, hasMore: rows.length === limit };
}

/* --------------------------------------------------------------------------
 * Reposts
 *
 * The same shape as likes — one row per person per post, anyone may count,
 * only the owner writes their own row — so the access pattern is the same
 * too: a direct table read for counts and a direct insert/delete for the
 * toggle. No RPC, and `public_feed_page` is untouched, so a database without
 * 202609170003 degrades to "unknown" instead of breaking the feed.
 * ------------------------------------------------------------------------ */

export type FeedRepostRow = { post_id: string; user_id: string };

let repostsAvailable: boolean | null = null;

/** True when reposts are known to be unavailable on this database. */
export function areRepostsAvailable() {
  return repostsAvailable;
}

/**
 * Repost totals and this viewer's state for one page of posts. One query for
 * the whole page, aggregated here — the table is tiny per page and the counts
 * are public, so there is nothing to precompute server-side.
 *
 * Empty on any error: a missing count renders as no count, never as zero, so
 * a failed fetch cannot present an un-reposted post as fact.
 */
export async function fetchRepostStates(
  postIds: string[],
  myId: string
): Promise<{ counts: Record<string, number>; mine: Set<string> }> {
  const empty = { counts: {}, mine: new Set<string>() };
  if (postIds.length === 0 || repostsAvailable === false) return empty;

  /* One id per post: a page that renders the same post twice (a thread and its
     root, a repost plus the original) must not turn into a duplicate query
     predicate. */
  const ids = [...new Set(postIds)];

  const { data, error } = await supabase
    .from("public_feed_reposts")
    .select("post_id,user_id")
    .in("post_id", ids);

  if (error) {
    if (isMissingSchema(error)) repostsAvailable = false;
    else console.warn("Feed reposts fetch failed:", error.message);
    return empty;
  }

  repostsAvailable = true;
  const counts: Record<string, number> = {};
  const mine = new Set<string>();
  for (const row of (data || []) as FeedRepostRow[]) {
    counts[row.post_id] = (counts[row.post_id] ?? 0) + 1;
    if (row.user_id === myId) mine.add(row.post_id);
  }
  return { counts, mine };
}

/**
 * Reposts or un-reposts one post. Returns the resulting state — `true` when
 * it is now reposted — or `null` when the feature is not installed, so the
 * caller can fall back to a device-local repost rather than show a toggle
 * that does nothing.
 */
export async function toggleRepost(
  postId: string,
  myId: string,
  currentlyReposted: boolean
): Promise<boolean | null> {
  if (repostsAvailable === false) return null;

  /* `.select()` is not cosmetic: a write that RLS or a missing table grant
     silently drops returns `error: null` and no rows. Without reading the rows
     back, the button flips, the toast says "Reposted.", and nothing was stored —
     which is exactly the "repost doesn't actually repost" report. Now an insert
     that stored nothing is a failure the caller can roll back. */
  const result = currentlyReposted
    ? await supabase
        .from("public_feed_reposts")
        .delete()
        .eq("post_id", postId)
        .eq("user_id", myId)
        .select("post_id")
    : await supabase
        .from("public_feed_reposts")
        .insert({ post_id: postId, user_id: myId })
        .select("post_id");

  if (!result.error) {
    repostsAvailable = true;
    const stored = ((result.data ?? []) as { post_id: string }[]).length;
    /* An un-repost that matched nothing is already the requested state; a
       repost that stored nothing is not. */
    if (!currentlyReposted && stored === 0) {
      throw new Error("That repost didn't save. Try again.");
    }
    return !currentlyReposted;
  }
  if (isMissingSchema(result.error)) {
    repostsAvailable = false;
    return null;
  }
  throw new Error(result.error.message);
}

/* --------------------------------------------------------------------------
 * Quote references
 *
 * Which visible posts quote which other posts. Read as a side query rather
 * than through `public_feed_page` for the same reason reposts are: the ranked
 * reader keeps its shape, and a database without the column answers "none"
 * instead of failing the feed.
 * ------------------------------------------------------------------------ */

let quotesAvailable: boolean | null = null;

/** True when quote references are known to be unavailable on this database. */
export function areQuotesAvailable() {
  return quotesAvailable;
}

/**
 * Maps post id → quoted post id for the given page. Only posts that actually
 * quote appear in the result; an empty map is the normal case, not an error.
 */
export async function fetchQuoteRefs(postIds: string[]): Promise<Record<string, string>> {
  if (postIds.length === 0 || quotesAvailable === false) return {};

  const { data, error } = await supabase
    .from("public_feed_posts")
    .select("id,quote_post_id")
    .in("id", postIds)
    .not("quote_post_id", "is", null);

  if (error) {
    if (isMissingSchema(error)) quotesAvailable = false;
    else console.warn("Feed quote refs fetch failed:", error.message);
    return {};
  }

  quotesAvailable = true;
  const refs: Record<string, string> = {};
  for (const row of (data || []) as { id: string; quote_post_id: string }[]) {
    if (row.quote_post_id) refs[row.id] = row.quote_post_id;
  }
  return refs;
}

/**
 * Which of these post ids the viewer has saved. One call for a page of the feed, so
 * bookmark icons render filled without a query per card. Empty set on any error —
 * an unfilled bookmark is the safe default.
 */
export async function fetchSavedIds(postIds: string[]): Promise<Set<string>> {
  if (postIds.length === 0) return new Set();

  const { data, error } = await supabase.rpc("public_feed_saved_ids", {
    p_post_ids: postIds,
  });

  if (error) {
    if (isMissingSchema(error)) savesAvailable = false;
    return new Set();
  }

  savesAvailable = true;
  /* The RPC returns a set of uuids, which supabase-js delivers as either bare
     strings or `{ public_feed_saved_ids: uuid }` rows depending on version. */
  const ids = (data as unknown[]).map((row) =>
    typeof row === "string" ? row : (row as Record<string, string>).public_feed_saved_ids
  );
  return new Set(ids.filter(Boolean));
}

