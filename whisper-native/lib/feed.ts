import { createBoundedReadCache } from "../../shared/boundedReadCache";
import { cached, readCache } from "./offlineCache";
import { withAuthTimeout } from "./authTimeout";
import { isMissingSchema } from "./errors";
import { isTransportError } from "./net";
import { escapeLikePattern, filterFallbackRows, normalizeSearchQuery } from "./feedSearchCore";
import { filterRowsLocally, hasActiveFilters, parseSearchQuery, searchRpcArgs } from "./feedSearchFilters";
import { orderFeedRows } from "./feedRanking";
import { renderableFeedRows } from "./feedRows";
import { authRequest, supabase } from "./supabase";
import { apiUrl } from "./publicUrls";
import { writeFeedLike } from "./feedLikes";
import { visiblePostsForViewer } from "./feedVisibilityCore";
import { ensureVerified, isVerified } from "./verified";
import type { FeedPost, FeedPostNode } from "./types";

/**
 * Public feed data access.
 *
 * A DIRECT PORT of the web app's `lib/feedApi.ts`. Two paths, and the split
 * matters for the same reason it does there:
 *
 *   RPC path       `public_feed_page` ranks, filters and paginates server-side,
 *                  over the whole week-long live window, and returns the
 *                  authoritative like/reply/view counts for this viewer.
 *   Fallback path  the original column-probing select against the table, with
 *                  ranking done client-side over the loaded window.
 *
 * The fallback is not padding. Migrations in this project are applied by hand,
 * so between shipping code and running SQL there is a real interval where the
 * RPC does not exist. A feed that hard-depended on it would be a blank screen
 * for that whole interval — which on a phone is indistinguishable from a crash.
 */

export const FEED_PAGE_SIZE = 30;

/** Cap for the fallback path: the whole window is held in memory and paged locally. */
const FEED_FALLBACK_MAX = 500;

const BASE_COLUMNS = "id,author_id,body,whisper_link,created_at,expires_at";
const OPTIONAL_COLUMNS = ["parent_post_id", "view_count", "author_role"] as const;


/**
 * Resolve explicit real-identity posts.
 *
 * IDENTITY IN THE RPC (202612310001_feed_identity_in_rpc.sql — MANUAL APPLY:
 * migrations in this project are run by hand in the Supabase SQL editor).
 * `public_feed_search_v2` and the enriched `feed_public_rows` return
 * is_anonymous + author username/display-name/avatar + gallery previews in
 * the feed response itself, marked `identity_resolved`. Those rows skip
 * this waterfall entirely — it used to cost a serial modes query plus
 * profiles/display-names/gallery round-trips after EVERY feed page.
 * Until the migration is applied, rows arrive unmarked and this function
 * hydrates exactly as before; that fallback is the rollout path, not an
 * error state.
 */
async function withAuthorIdentity(input: FeedPost[], forceAnonymous = false): Promise<FeedPost[]> {
  const rows = renderableFeedRows(input);
  if (!rows.length) return rows;
  if (rows.every((row) => row.identity_resolved === true && typeof row.is_anonymous === "boolean")) {
    /* Server-resolved: no queries. Still enforce the anonymity invariant
       locally — an anonymous (or force-anonymised) row never carries a
       public identity, whatever the payload claimed. */
    let changed = false;
    const next = rows.map((row) => {
      const anonymous = forceAnonymous || row.is_anonymous !== false;
      if (!anonymous) return row;
      if (row.is_anonymous === true && !row.author_display_name && !row.author_username && !row.author_avatar_url
        && (!forceAnonymous || row.whisper_link === "")) return row;
      changed = true;
      return {
        ...row, is_anonymous: true,
        ...(forceAnonymous ? { whisper_link: "" } : {}),
        author_display_name: null, author_username: null, author_avatar_url: null,
      };
    });
    return changed ? next : rows;
  }
  const ids = [...new Set(rows.map((row) => row.id).filter(Boolean))];
  const needsModes=!forceAnonymous && rows.some(row=>typeof row.is_anonymous!=="boolean");
  const { data: modeRows, error: modeError } = !needsModes ? { data: null, error: null } : await supabase
    .from("public_feed_posts")
    .select("id,is_anonymous")
    .in("id", ids);
  const modes = new Map<string, boolean>();
  if (!modeError) for (const row of modeRows ?? []) modes.set(row.id, row.is_anonymous !== false);

  const authorIds = [...new Set(rows
    .filter((row) => !forceAnonymous && (modes.get(row.id) ?? row.is_anonymous ?? true) === false)
    .map((row) => row.author_id)
    .filter(Boolean))];
  /* Never select profiles.display_name directly. This post-scoped RPC is the
     only public projection and answers only for posts the author chose to
     publish under their public identity. Failure keeps the handle fallback. */
  const publicPostIds = rows
    .filter((row) => !forceAnonymous && (modes.get(row.id) ?? row.is_anonymous) === false)
    .map((row) => row.id);
  const galleryPostIds = rows
    .filter((row) => row.has_image === true && row.photo_view_once === false)
    .map((row) => row.id);

  /* Profiles, display names and gallery photos are independent once the
     anonymity modes are known. They used to run as three sequential
     round-trips on every page (open, refresh and every pagination step),
     serialising the feed behind the slowest of the three. */
  const [profileResult, displayResult, galleryResult] = await Promise.all([
    authorIds.length
      ? supabase.from("profiles").select("id,username,avatar_url").in("id", authorIds)
      : Promise.resolve({ data: null, error: null }),
    publicPostIds.length
      ? supabase.rpc("public_feed_display_names", { p_post_ids: publicPostIds.slice(0, 100) })
      : Promise.resolve({ data: null, error: null }),
    galleryPostIds.length
      ? supabase.from("public_feed_post_photos").select("post_id,image_index,image_preview").in("post_id", galleryPostIds)
      : Promise.resolve({ data: null, error: null }),
  ]);

  const profiles = new Map<string, { username: string | null; avatar_url: string | null }>();
  if (!profileResult.error) for (const profile of profileResult.data ?? []) profiles.set(profile.id, profile);

  const displayNames = new Map<string, string>();
  if (!displayResult.error) {
    for (const row of (displayResult.data ?? []) as Array<{ post_id: string; display_name: string | null }>) {
      if (typeof row.display_name === "string" && row.display_name.trim()) {
        displayNames.set(row.post_id, row.display_name.trim());
      }
    }
  }

  const galleryByPost = new Map<string, Array<{ index: number; preview: string }>>();
  if (!galleryResult.error) {
    for (const photo of galleryResult.data ?? []) {
      const photos = galleryByPost.get(photo.post_id) ?? [];
      photos.push({ index: Number(photo.image_index), preview: photo.image_preview });
      galleryByPost.set(photo.post_id, photos);
    }
  }

  return rows.map((row) => {
    const isAnonymous = forceAnonymous || (modes.get(row.id) ?? row.is_anonymous ?? true);
    const profile = isAnonymous ? null : profiles.get(row.author_id);
    const additional = (galleryByPost.get(row.id) ?? [])
      .sort((left, right) => left.index - right.index)
      .map((photo) => photo.preview);
    return {
      ...row,
      ...(additional.length ? { additional_image_previews: additional } : {}),
      is_anonymous: isAnonymous,
      ...(forceAnonymous ? { whisper_link: "" } : {}),
      author_display_name: isAnonymous ? null : displayNames.get(row.id) ?? row.author_display_name ?? null,
      author_username: isAnonymous ? null : profile?.username ?? row.author_username ?? null,
      author_avatar_url: isAnonymous ? null : profile?.avatar_url ?? row.author_avatar_url ?? null,
    };
  });
}

export type FeedSort = "for_you" | "trending" | "new" | "discussed";

export const FEED_SORTS: { key: FeedSort; label: string }[] = [
  { key: "for_you", label: "For You" },
  { key: "trending", label: "Trending" },
  { key: "new", label: "New" },
  { key: "discussed", label: "Discussed" },
];

/**
 * Topic slugs. These must stay in step with `public_feed_posts_topic_check`
 * (202608220003) — the constraint is the authority, and an unlisted slug is
 * rejected at insert rather than rendering as an unlabelled chip.
 */
export const FEED_TOPICS = [
  { key: "confession", label: "Confession", icon: "chatbubble-ellipses-outline", emoji: "🤐" },
  { key: "advice", label: "Advice", icon: "compass-outline", emoji: "🧭" },
  { key: "love", label: "Love", icon: "heart-outline", emoji: "💜" },
  { key: "vent", label: "Vent", icon: "rainy-outline", emoji: "🌧️" },
  { key: "funny", label: "Funny", icon: "happy-outline", emoji: "😂" },
  { key: "deep", label: "Deep", icon: "moon-outline", emoji: "🌌" },
  { key: "question", label: "Question", icon: "help-circle-outline", emoji: "❓" },
  { key: "random", label: "Random", icon: "shuffle-outline", emoji: "🎲" },
] as const;

export type FeedTopic = (typeof FEED_TOPICS)[number]["key"];

export function topicMeta(slug?: string | null) {
  return slug ? FEED_TOPICS.find((topic) => topic.key === slug) : undefined;
}

export type FeedQuery = {
  sort: FeedSort;
  topic: string | null;
  search: string;
};

export type FeedPageResponse =
  | { mode: "rpc"; rows: FeedPost[]; hasMore: boolean }
  | { mode: "fallback"; rows: FeedPost[]; threaded: boolean };

/**
 * Arguments for `public_feed_search` (202610210002), which understands the
 * filter grammar.
 *
 * WRITTEN OUT KEY BY KEY ON PURPOSE. `tests/native-rpc-contract.test.mjs`
 * reads these call sites as source and checks every name against the
 * migrations; a spread (`...searchRpcArgs(filters)`) is opaque to it, so the
 * one thing the test exists to catch — a parameter the database does not have —
 * would go unchecked exactly where the newest parameters are. The values still
 * come from the shared parser, so the two clients cannot drift.
 */
function rpcArgs(query: FeedQuery, limit: number, offset: number) {
  const filters = parseSearchQuery(query.search);
  const shared = searchRpcArgs(filters);
  const text = normalizeSearchQuery(filters.text);
  return {
    p_sort: query.sort,
    p_topic: query.topic,
    /* Escaped so % and _ match literally; the server's ILIKE uses backslash. */
    p_search: text.length ? escapeLikePattern(text) : null,
    p_limit: limit,
    p_offset: offset,
    p_author: shared.p_author,
    p_has_image: shared.p_has_image,
    p_has_poll: shared.p_has_poll,
    p_has_link: shared.p_has_link,
    p_min_likes: shared.p_min_likes,
    p_since: shared.p_since,
    p_until: shared.p_until,
    p_verified_only: shared.p_verified_only,
  };
}

/** The five-argument reader every older build calls: free text only. */
function legacyRpcArgs(query: FeedQuery, limit: number, offset: number) {
  const search = normalizeSearchQuery(parseSearchQuery(query.search).text);
  return {
    p_sort: query.sort,
    p_topic: query.topic,
    p_search: search.length ? escapeLikePattern(search) : null,
    p_limit: limit,
    p_offset: offset,
  };
}

/** The original table select, capped at the live window. */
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

  // A network/authorization failure is not evidence of an older schema. Do
  // not turn it into an empty success, or serially probe every column on a
  // dead radio: the caller needs the error to keep cached rows and offer retry.
  if (!isMissingSchema(first.error)) throw first.error;

  /* Probe independent optional columns concurrently only for a real schema
     mismatch. A failed transport/permission probe is still a failure, not a
     column the app should silently pretend is absent. */
  const probes = await Promise.all(OPTIONAL_COLUMNS.map(async (column) => {
    const { error } = await supabase.from("public_feed_posts").select(`id,${column}`).limit(1);
    if (error && !isMissingSchema(error)) throw error;
    return error ? null : column;
  }));
  const supported = probes.filter((column): column is typeof OPTIONAL_COLUMNS[number] => column !== null);

  const columns = [BASE_COLUMNS, ...supported].join(",");
  const { data, error } = await select(columns);
  if (error) throw error;

  return {
    rows: (data || []) as unknown as FeedPost[],
    threaded: supported.includes("parent_post_id"),
  };
}

/**
 * Whether `public_feed_page` exists. Cached across calls — once we know, we
 * stop asking. A dropped connection must not disable the RPC for the session,
 * and an absent function must not be retried on every scroll.
 */
let rpcAvailable: boolean | null = null;

/**
 * Whether `public_feed_search` exists. Tracked separately from `rpcAvailable`:
 * the search migration is applied on its own schedule, and a missing search
 * reader must not disable the ranked feed.
 */
let searchRpcAvailable: boolean | null = null;

/**
 * Whether `public_feed_search_v2` (identity + gallery previews inside the
 * feed response, 202612310001) exists. Null until first probed; a missing
 * function disables it for the session and every page falls back to
 * `public_feed_search`/`public_feed_page` + client hydration, so shipping
 * this client before the manual migration apply is safe.
 */
let identityRpcAvailable: boolean | null = null;

export function isFeedRpcAvailable() {
  return rpcAvailable;
}

/** True once we know the database has no `public_feed_search`. */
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

/* PostgREST caps a response at 1000 rows regardless of what `limit` asks for,
   so the fallback window is paged locally in slices of the same size. */
const FALLBACK_PAGE = 100;

/** One page of the feed. `offset` is only meaningful on the RPC path. */
export async function fetchFeedPage(
  query: FeedQuery,
  offset = 0,
  limit = FEED_PAGE_SIZE
): Promise<FeedPageResponse> {
  if (rpcAvailable !== false) {
    const filters = parseSearchQuery(query.search);

    if (searchRpcAvailable !== false && identityRpcAvailable !== false) {
      const { data, error } = await supabase.rpc("public_feed_search_v2", rpcArgs(query, limit, offset));
      if (!error) {
        identityRpcAvailable = true;
        setSearchRpcAvailable(true);
        rpcAvailable = true;
        const raw = (data || []) as FeedPost[];
        /* Identity arrived with the page; withAuthorIdentity is a local
           normalisation here, not a waterfall. hasMore from the RAW page,
           as below. */
        const rows = await withAuthorIdentity(raw);
        return { mode: "rpc", rows, hasMore: raw.length === limit };
      }
      if (isTransportError(error)) throw error;
      if (isMissingSchema(error) || error.code === "42501") {
        console.warn(
          "[feed] public_feed_search_v2 is missing; identity hydrates client-side. " +
            "Apply supabase/migrations/202612310001_feed_identity_in_rpc.sql."
        );
        identityRpcAvailable = false;
      } else {
        console.warn("[feed] public_feed_search_v2 failed, retrying via public_feed_search:", error.message);
      }
    }

    if (searchRpcAvailable !== false) {
      const { data, error } = await supabase.rpc("public_feed_search", rpcArgs(query, limit, offset));

      if (!error) {
        setSearchRpcAvailable(true);
        rpcAvailable = true;
        const raw = (data || []) as FeedPost[];
        const rows = await withAuthorIdentity(raw);
        /* hasMore from the RAW page: identity hydration filters unrenderable
           rows, and one filtered row must not end pagination early. */
        return { mode: "rpc", rows, hasMore: raw.length === limit };
      }

      if (isTransportError(error)) throw error;
      if (isMissingSchema(error)) {
        console.warn(
          "[feed] public_feed_search is missing; filters run over the loaded page. " +
            "Apply supabase/migrations/202610210002_feed_search_filters.sql."
        );
        setSearchRpcAvailable(false);
      } else {
        console.warn("[feed] public_feed_search failed, retrying via public_feed_page:", error.message);
      }
    }

    const legacy = await supabase.rpc("public_feed_page", legacyRpcArgs(query, limit, offset));

    if (!legacy.error) {
      rpcAvailable = true;
      const rawLegacy = (legacy.data || []) as FeedPost[];
      const rows = await withAuthorIdentity(rawLegacy);
      /* The legacy reader matched the free text only; the filter tokens are
         applied here over the page rather than dropped, because dropping them
         would answer a photo-only search with text posts. */
      const narrowed = hasActiveFilters(filters) ? filterRowsLocally(rows, filters) : rows;
      return { mode: "rpc", rows: narrowed, hasMore: rawLegacy.length === limit };
    }

    if (isTransportError(legacy.error)) throw legacy.error;
    if (isMissingSchema(legacy.error)) {
      console.warn("[feed] public_feed_page unavailable, using the direct table read:", legacy.error.message);
      rpcAvailable = false;
    } else {
      /* Transient. Fall through to the table read for this request only, so a
         blip degrades one page instead of the session. */
      console.warn("[feed] public_feed_page failed, retrying via the table:", legacy.error.message);
    }
  }

  const { rows: rawRows, threaded } = await fetchWholeWindow();
  /* The fallback has no server ranking, so it ranks the window itself with the
     same first-party formula (lib/feedRanking.ts). It must still honour the
     topic and the search, or a search returns the whole window. */
  const filters = parseSearchQuery(query.search);
  const textMatches = filterFallbackRows(await withAuthorIdentity(rawRows), query);
  /* The operator tokens (`filter:photos`, `from:`, dates) are not something a
     table read understands, so they are applied over the loaded window with the
     same predicates as the SQL. A fallback answer and a server answer agree;
     the window is just narrower, and the search screen says so. */
  const filtered = hasActiveFilters(filters) ? filterRowsLocally(textMatches, filters) : textMatches;
  const rows = orderFeedRows(filtered, query.sort, { now: Date.now() });
  return { mode: "fallback", rows, threaded };
}

/**
 * Posts created after `sinceIso` — the pull-to-refresh path.
 *
 * Reloading page 0 is not a refresh on a ranked feed: a whisper posted a minute
 * ago has no likes, replies or views yet, so on `trending`, `discussed` and
 * `for_you` it ranks below a page it is not on, and the reader sees the same
 * screen after pulling down. This asks the only question that answers "what is
 * new to me": everything created after the newest instant already on screen,
 * newest first, whatever the sort in force.
 *
 * A `p_since` cursor rather than a "last seen" marker, because a marker is
 * per-device memory and refresh has to be true on a phone that has never opened
 * the feed before. Returns [] instead of throwing: a refresh that cannot reach
 * the server leaves the list as it was.
 */
export async function fetchNewerPosts(
  query: FeedQuery,
  sinceIso: string | null,
  limit = 50,
  offset = 0
): Promise<FeedPost[]> {
  if (!sinceIso) return [];
  const filters = parseSearchQuery(query.search);

  if (rpcAvailable !== false && searchRpcAvailable !== false && identityRpcAvailable !== false) {
    const shared = searchRpcArgs({ ...filters, since: sinceIso });
    const { data, error } = await supabase.rpc("public_feed_search_v2", {
      p_sort: "new",
      p_topic: query.topic,
      p_search: filters.text.length ? escapeLikePattern(normalizeSearchQuery(filters.text)) : null,
      p_limit: limit,
      p_offset: offset,
      p_author: shared.p_author,
      p_has_image: shared.p_has_image,
      p_has_poll: shared.p_has_poll,
      p_has_link: shared.p_has_link,
      p_min_likes: shared.p_min_likes,
      p_since: shared.p_since,
      p_until: shared.p_until,
      p_verified_only: shared.p_verified_only,
    });
    if (!error) {
      identityRpcAvailable = true;
      setSearchRpcAvailable(true);
      return withAuthorIdentity((data || []) as FeedPost[]);
    }
    if (isTransportError(error)) return [];
    if (isMissingSchema(error) || error.code === "42501") identityRpcAvailable = false;
    else console.warn("[feed] refresh identity query failed, falling back:", error.message);
  }

  if (rpcAvailable !== false && searchRpcAvailable !== false) {
    const shared = searchRpcArgs({ ...filters, since: sinceIso });
    const { data, error } = await supabase.rpc("public_feed_search", {
      p_sort: "new",
      p_topic: query.topic,
      p_search: filters.text.length ? escapeLikePattern(normalizeSearchQuery(filters.text)) : null,
      p_limit: limit,
      p_offset: offset,
      p_author: shared.p_author,
      p_has_image: shared.p_has_image,
      p_has_poll: shared.p_has_poll,
      p_has_link: shared.p_has_link,
      p_min_likes: shared.p_min_likes,
      p_since: shared.p_since,
      p_until: shared.p_until,
      p_verified_only: shared.p_verified_only,
    });
    if (!error) {
      setSearchRpcAvailable(true);
      return withAuthorIdentity((data || []) as FeedPost[]);
    }
    if (isTransportError(error)) return [];
    if (isMissingSchema(error)) setSearchRpcAvailable(false);
    else console.warn("[feed] refresh query failed, falling back:", error.message);
  }

  if (rpcAvailable !== false) {
    /* No cursor on the legacy reader, so it is asked for the newest page and
       filtered here. Still correct, just narrower. */
    const { data, error } = await supabase.rpc("public_feed_page", {
      ...legacyRpcArgs({ ...query, sort: "new" }, limit, offset),
    });
    if (!error) {
      const cutoff = Date.parse(sinceIso);
      const rows = ((data || []) as FeedPost[]).filter(
        (row) => Number.isFinite(Date.parse(row.created_at)) && Date.parse(row.created_at) > cutoff
      );
      return withAuthorIdentity(hasActiveFilters(filters) ? filterRowsLocally(rows, filters) : rows);
    }
    if (isTransportError(error)) return [];
    if (isMissingSchema(error)) rpcAvailable = false;
  }

  // Refresh leaves the existing list alone when the direct fallback fails.
  const { rows: rawRows } = await fetchWholeWindow().catch(() => ({ rows: [] as FeedPost[] }));
  const cutoff = Date.parse(sinceIso);
  const rows = rawRows.filter(
    (row) => Number.isFinite(Date.parse(row.created_at)) && Date.parse(row.created_at) > cutoff
  );
  const filtered = hasActiveFilters(filters) ? filterRowsLocally(rows, filters) : rows;
  return withAuthorIdentity(filtered.slice(offset, offset + limit));
}

/**
 * Every post newer than `sinceIso`, paging past a full first page.
 *
 * A reconnect after a long outage can face far more than one page of new
 * posts; fetching only page 0 silently dropped the rest until the next
 * manual refresh (the cursor then advanced past them). Page until a short
 * page, a page that overlaps ids already on screen, or the bound — the
 * bound keeps a pathological backlog from turning one reconnect into an
 * unbounded fetch loop, and anything beyond it is still reachable by the
 * ordinary pagination/refresh paths. Rows are deduped across pages because
 * offset paging over a live newest-first list shifts under inserts.
 */
export async function fetchAllNewerPosts(
  query: FeedQuery,
  sinceIso: string | null,
  knownIds: ReadonlySet<string>,
  pageSize = 50,
  maxPages = 10,
  fetchPage: typeof fetchNewerPosts = fetchNewerPosts
): Promise<FeedPost[]> {
  if (!sinceIso) return [];
  const collected: FeedPost[] = [];
  const seen = new Set<string>();
  for (let page = 0; page < maxPages; page++) {
    const rows = await fetchPage(query, sinceIso, pageSize, page * pageSize);
    let overlapped = false;
    for (const row of rows) {
      if (knownIds.has(row.id)) { overlapped = true; continue; }
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      collected.push(row);
    }
    if (rows.length < pageSize || overlapped) break;
  }
  return collected;
}

/** The fallback's local slice, so a caller can page a whole-window response. */
export function sliceFallback(rows: FeedPost[], offset: number, limit = FALLBACK_PAGE) {
  return rows.slice(offset, offset + limit);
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
    const { data, error } = await withAuthTimeout("getSession for feed visibility", () =>
      supabase.auth.getSession()
    );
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

/** A guest may see a public post's live badge without being given arbitrary
 * profile verification lookup. The new RPC checks that each author actually
 * has a visible live feed post; older deployments retain the signed-in cache. */
async function withDirectFeedVerification(rows: FeedPost[]): Promise<FeedPost[]> {
  if (!rows.length) return rows;
  /* Identity-in-RPC rows (202612310001) already carry the badge flag. */
  if (rows.every((row) => typeof row.author_verified === "boolean")) return rows;
  const ids = [...new Set(rows.map((row) => row.author_id))];
  try {
    const { data, error } = await supabase.rpc("public_feed_verified_author_ids", { ids });
    if (!error) {
      const verified = new Set(Array.isArray(data) ? data as string[] : []);
      return rows.map((row) => ({ ...row, author_verified: verified.has(row.author_id) }));
    }
  } catch { /* The narrow public RPC has not been deployed yet. */ }
  await ensureVerified(ids);
  return rows.map((row) => ({ ...row, author_verified: isVerified(row.author_id) }));
}

/** Explicit public fields only: never select a storage path in a client read. */
const DETAIL_COLUMNS = `${BASE_COLUMNS},parent_post_id,view_count,topic,image_preview,is_view_once,poll_options,author_role,featured,is_anonymous`;
function detailPost(row: FeedPost & { is_view_once?: boolean | null }): FeedPost {
  return { ...row, has_image: Boolean(row.image_preview),
    photo_view_once: row.image_preview ? row.is_view_once !== false : undefined };
}

export type ConversationCursor = { created_at: string; id: string };
/** Resolve quote covers once per page, rather than starting one request tree per card. */
export async function fetchPostsByIds(ids: string[]): Promise<FeedPost[]> {
  const unique = [...new Set(ids)].filter(id => /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(id));
  const rows: FeedPost[] = [];
  for (let offset = 0; offset < unique.length; offset += 60) {
    const read = (columns: string) => supabase.from("public_feed_posts").select(columns)
      .in("id", unique.slice(offset, offset + 60)).eq("hidden", false).gt("expires_at", new Date().toISOString());
    const rich = await read(DETAIL_COLUMNS);
    const result = rich.error ? await read(`${BASE_COLUMNS},parent_post_id`) : rich;
    if (result.error) throw result.error;
    rows.push(...((result.data ?? []) as unknown as FeedPost[]).map(detailPost));
  }
  if (!rows.length) return [];
  return withDirectFeedVerification(await withAuthorIdentity(await filterDirectPostVisibility(rows)));
}

export async function fetchConversationPage(postId: string, cursor: ConversationCursor | null = null) {
  const { data, error } = await supabase.rpc("public_feed_conversation_page", {
    p_post_id: postId, p_after_created_at: cursor?.created_at ?? null, p_after_id: cursor?.id ?? null, p_limit: 100,
  });
  if (error) { if (isMissingSchema(error)) return null; throw error; }
  if (!data || !Array.isArray(data.rows) || typeof data.has_more !== "boolean") throw new Error("Invalid conversation page");
  if (data.has_more && (!data.cursor || typeof data.cursor.created_at !== "string" || typeof data.cursor.id !== "string" ||
      (cursor?.created_at === data.cursor.created_at && cursor?.id === data.cursor.id))) throw new Error("Conversation cursor did not advance");
  const unique = new Map<string, FeedPost>();
  for (const row of [data.root, ...(data.context ?? []), ...data.rows]) if (row?.id) unique.set(row.id, row);
  const all = await withDirectFeedVerification(await withAuthorIdentity([...unique.values()]));
  const root = data.root ? all.find(row => row.id === data.root.id) ?? null : null;
  const rows = all.filter(row => row.id !== root?.id);
  return { root, rows, hasMore: data.has_more, cursor: data.cursor as ConversationCursor | null };
}

/** One thread: the authoritative recursive RPC, or a bounded recursive walk
 * over live/visible public rows when that RPC hasn't been migrated yet. */
const threadReads = createBoundedReadCache<FeedPost[]>(48, 15_000);
export function invalidateThreadReads() { threadReads.invalidate(); }
export async function fetchThread(postId: string): Promise<FeedPost[]> {
  /* A thread read must not sit on a stalled session lookup: React Native's
     fetch has no default timeout, and this one runs on a pull-to-refresh path.
     A timed-out lookup degrades to the guest cache key rather than hanging. */
  const owner = await withAuthTimeout("thread read owner", () => supabase.auth.getSession())
    .then(({ data }) => data.session?.user.id ?? "guest")
    .catch(() => "guest");
  return threadReads.read(`${owner}:${postId}`, () => readThread(postId));
}
async function readThread(postId: string): Promise<FeedPost[]> {
  const { data, error } = await supabase.rpc("public_feed_thread", { p_post_id: postId });
  if (!error) return withAuthorIdentity((data || []) as FeedPost[]);
  if (!isMissingSchema(error)) console.warn("[feed] thread RPC failed:", error.message);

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
    const rich = await select(DETAIL_COLUMNS);
    const { data, error: readError } = rich.error ? await select(`${BASE_COLUMNS},parent_post_id`) : rich;
    if (readError) break;
    const next = await filterDirectPostVisibility(((data ?? []) as unknown as (FeedPost & { is_view_once?: boolean | null })[])
      .filter((row) => !seen.has(row.id)).map(detailPost));
    for (const row of next) seen.add(row.id);
    found.push(...next);
    parents = next.map((row) => row.id);
  }
  return withDirectFeedVerification(await withAuthorIdentity(found));
}

/** A permalink target can be anywhere in the ranked window, including a reply.
 * The direct read must use the feed's block/report rules before painting it. */
export async function fetchPost(postId: string): Promise<FeedPost | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(postId)) return null;
  const read = (columns: string) => supabase.from("public_feed_posts")
    .select(columns)
    .eq("id", postId)
    .eq("hidden", false)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  const rich = await read(DETAIL_COLUMNS);
  const lean = rich.error ? await read(`${BASE_COLUMNS},parent_post_id`) : null;
  const { data, error } = !rich.error ? rich : !lean?.error ? lean! : await read(BASE_COLUMNS);
  if (error) {
    console.warn("[feed] post fetch failed:", error.message);
    return null;
  }
  if (!data) return null;
  const visible = await filterDirectPostVisibility([detailPost(data as unknown as FeedPost & { is_view_once?: boolean | null })]);
  const resolved = (await withAuthorIdentity(visible))[0] ?? null;
  if (!resolved) return null;
  return (await withDirectFeedVerification([resolved]))[0];
}

const myPostsCacheKey = (authorId: string, limit: number) => `profile:posts:v1:${authorId}:${limit}`;

/** The last profile page this device saw, for an offline first paint. */
export async function readCachedMyPosts(authorId: string, limit = 40): Promise<FeedPost[] | null> {
  const entry = await readCache<FeedPost[]>(myPostsCacheKey(authorId, limit));
  return entry?.data ?? null;
}

/** The signed-in user's own posts, newest first — the profile's "Your whispers".
 *  Cache-first: an offline launch paints the last page instead of an empty
 *  profile, and a failed refresh keeps it rather than blanking the tab. */
export async function fetchMyPosts(authorId: string, limit = 60): Promise<FeedPost[]> {
  const result = await cached<FeedPost[]>({
    deduplicate: true,
    key: myPostsCacheKey(authorId, limit),
    loader: () => fetchMyPostsLive(authorId, limit),
  });
  if (result.data) return result.data;
  if (result.error) throw result.error;
  return [];
}

async function fetchMyPostsLive(authorId: string, limit = 60): Promise<FeedPost[]> {
  const { data: { session } } = await authRequest("profile history owner", () => supabase.auth.getSession());
  if (!session || session.user.id !== authorId) return [];
  const profile = await supabase.rpc("profile_feed_page", { p_author: authorId, p_limit: limit, p_offset: 0 });
  if (!profile.error) return withAuthorIdentity(renderableFeedRows(profile.data), true);
  if (!isMissingSchema(profile.error)) throw profile.error;
  const { data, error } = await supabase
    .from("public_feed_posts")
    .select(DETAIL_COLUMNS)
    .eq("author_id", authorId)
    .gt("expires_at", new Date().toISOString())
    .neq("author_role", "whisper_creator")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    console.warn("[feed] my posts fetch failed:", error.message);
    throw error;
  }
  /* Official announcements live in the feed, never on an author's public
     profile: the grid this feeds is the person's own voice, and the platform's
     voice is not it. The web twin enforces the same rule server-side in
     `profile_posts_for` (202610220002). */
  const rows = renderableFeedRows(data);
  const authored = rows.filter((row) => !isCreatorPost(row)).map(detailPost);
  // Compatibility read still includes real server reposts, never a local flag.
  const reposts = await supabase.from("public_feed_reposts").select("post_id,created_at").eq("user_id", authorId)
    .order("created_at", { ascending: false }).limit(limit);
  const reposted = reposts.error ? [] : await fetchPublicPostsByIds((reposts.data ?? []).map(row => row.post_id));
  const times = new Map((reposts.data ?? []).map(row => [row.post_id, row.created_at]));
  const ownIds = new Set(authored.map(row => row.id));
  const combined = [...authored, ...reposted.filter(row => !ownIds.has(row.id))
    .map(row => ({ ...row, profile_reposted: true, profile_activity_at: times.get(row.id) }))]
    .sort((a,b) => Date.parse(b.profile_activity_at ?? b.created_at) - Date.parse(a.profile_activity_at ?? a.created_at)).slice(0,limit);
  return withAuthorIdentity(await filterDirectPostVisibility(combined), true);
}

/** Batch detail hydration for quotes/profile reads; explicit public fields. */
export async function fetchPublicPostsByIds(ids: string[]): Promise<FeedPost[]> {
  if (!ids.length) return [];
  const batch = [...new Set(ids)].slice(0,60);
  const result = await supabase.rpc("feed_public_rows", { p_ids: batch, p_anonymous: false });
  if (!result.error) return withDirectFeedVerification(await withAuthorIdentity(renderableFeedRows(result.data)));
  if (!isMissingSchema(result.error)) throw result.error;
  const fallback = await supabase.from("public_feed_posts").select(DETAIL_COLUMNS).in("id",batch)
    .eq("hidden",false).gt("expires_at",new Date().toISOString());
  if (fallback.error) throw fallback.error;
  return withDirectFeedVerification(await withAuthorIdentity(await filterDirectPostVisibility((fallback.data ?? []).map(detailPost))));
}

export async function hydrateRecommendationRows(rows: FeedPost[]): Promise<FeedPost[]> {
  return withDirectFeedVerification(await withAuthorIdentity(renderableFeedRows(rows)));
}

/** Every post by an author, oldest first — used to build a thread from a raw list. */
export function buildPostTree(postList: FeedPost[]): FeedPostNode[] {
  const newestFirst = [...postList].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );

  const nodes = new Map<string, FeedPostNode>();
  for (const post of newestFirst) nodes.set(post.id, { ...post, children: [] });

  const roots: FeedPostNode[] = [];
  for (const post of newestFirst) {
    const node = nodes.get(post.id);
    if (!node) continue;
    if (post.parent_post_id) {
      nodes.get(post.parent_post_id)?.children.push(node);
      continue;
    }
    roots.push(node);
  }

  /* Replies read oldest-first, like a comment thread. */
  for (const node of nodes.values()) node.children.reverse();

  return roots;
}

/** Total descendants, so a root post can report its whole thread size. */
export function countDescendants(node: FeedPostNode): number {
  return node.children.reduce((total, child) => total + 1 + countDescendants(child), 0);
}

/* ---------------------------------------------------------------------------
 * Likes
 * ------------------------------------------------------------------------ */

/** Desired-state like. Return whether the server actually changed a row, so
 * both the direct thread and the offline intent queue can reconcile an ignored
 * duplicate/empty delete without adding an imaginary count. */
export async function toggleLike(postId: string, userId: string, liked: boolean): Promise<{ changed: boolean }> {
  return writeFeedLike(postId, userId, !liked);
}

/** The viewer's liked ids, for a database without the RPC's `viewer_liked`. */
export async function fetchMyLikes(userId: string): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("public_feed_likes")
    .select("post_id")
    .eq("user_id", userId)
    .limit(1000);

  if (error) {
    console.warn("[feed] likes fetch failed:", error.message);
    return new Set();
  }
  return new Set((data || []).map((row) => (row as { post_id: string }).post_id));
}

/* ---------------------------------------------------------------------------
 * Reposts — REAL server-validated system (202609170003)
 * One row per (post_id,user_id), RLS owner-only write, realtime enabled.
 * Quote = new post + quote_post_id FK. Repost = pointer, not copy.
 * ------------------------------------------------------------------------ */

export type FeedRepostRow = { post_id: string; user_id: string };
let repostsAvailable: boolean | null = null;
export function areRepostsAvailable() {
  return repostsAvailable;
}
let quotesAvailable: boolean | null = null;
export function areQuotesAvailable() {
  return quotesAvailable;
}
/** Repost totals + viewer state for one page — one query, aggregated locally. Empty on error (safe default = no count, never fake zero). */
export async function fetchRepostStates(
  postIds: string[],
  myId: string
): Promise<{ counts: Record<string, number>; mine: Set<string> }> {
  const empty = { counts: {} as Record<string, number>, mine: new Set<string>() };
  if (postIds.length === 0 || repostsAvailable === false) return empty;
  if(postIds.length>60){
    for(let start=0;start<postIds.length;start+=60){const page=await fetchRepostStates(postIds.slice(start,start+60),myId);Object.assign(empty.counts,page.counts);page.mine.forEach(id=>empty.mine.add(id));}
    return empty;
  }
  const aggregate=await supabase.rpc("feed_repost_states",{p_ids:postIds.slice(0,60)});
  if(!aggregate.error){
    const counts:Record<string,number>={};const mine=new Set<string>();
    for(const row of aggregate.data??[]){counts[row.post_id]=Number(row.repost_count)||0;if(row.viewer_reposted)mine.add(row.post_id);}
    repostsAvailable=true;return{counts,mine};
  }
  if(!isMissingSchema(aggregate.error))return empty;
  const { data, error } = await supabase.from("public_feed_reposts").select("post_id,user_id").in("post_id", postIds);
  if (error) {
    if (isMissingSchema(error)) repostsAvailable = false;
    else console.warn("[feed] reposts fetch failed:", error.message);
    return empty;
  }
  repostsAvailable = true;
  const counts: Record<string, number> = Object.fromEntries(postIds.map(id=>[id,0]));
  const mine = new Set<string>();
  for (const row of (data || []) as FeedRepostRow[]) {
    counts[row.post_id] = (counts[row.post_id] ?? 0) + 1;
    if (row.user_id === myId) mine.add(row.post_id);
  }
  return { counts, mine };
}
/** Toggles repost with server validation. Returns resulting state or null if feature unavailable (caller falls back to local mirror). Prevents duplicates via PK, blocks deleted/private via RLS/FK. */
export async function toggleRepost(postId: string, myId: string, currentlyReposted: boolean): Promise<boolean | null> {
  const desired = !currentlyReposted;
  const confirmed = await supabase.rpc("set_feed_repost", { p_post_id: postId, p_reposted: desired });
  if (!confirmed.error) {
    if (typeof confirmed.data !== "boolean") throw new Error("The repost could not be confirmed.");
    repostsAvailable = true;
    return confirmed.data;
  }
  if (!isMissingSchema(confirmed.error)) throw new Error(confirmed.error.message);
  // Verify original still exists and not deleted/expired; prevents reposting a ghost.
  const { data: exists, error: checkErr } = await supabase.from("public_feed_posts").select("id,expires_at").eq("id", postId).maybeSingle();
  if (checkErr) {
    if (isMissingSchema(checkErr)) {
      repostsAvailable = false;
      return null;
    }
    throw new Error(checkErr.message);
  }
  if (!exists) throw new Error("That post no longer exists.");
  if (new Date(exists.expires_at).getTime() < Date.now()) throw new Error("That post has expired.");

  /* Read the written rows back. A write that RLS drops returns no error and no
     rows, so without this check the button flips for a repost that was never
     stored — the same silent no-op the web client had. */
  const result = currentlyReposted
    ? await supabase.from("public_feed_reposts").delete().eq("post_id", postId).eq("user_id", myId).select("post_id")
    : await supabase.from("public_feed_reposts").insert({ post_id: postId, user_id: myId }).select("post_id");
  if (!result.error) {
    repostsAvailable = true;
    const stored = ((result.data ?? []) as { post_id: string }[]).length;
    if (stored === 0) {
      const check = await supabase.from("public_feed_reposts").select("post_id").eq("post_id",postId).eq("user_id",myId).maybeSingle();
      if (check.error || Boolean(check.data) !== desired) throw new Error("That repost didn't save. Try again.");
    }
    return !currentlyReposted;
  }
  if (isMissingSchema(result.error)) {
    repostsAvailable = false;
    return null;
  }
  // duplicate (already reposted) — treat as desired state
  if (result.error.code === "23505") return true;
  throw new Error(result.error.message);
}
/** Maps quoting post id → quoted post id for this page. Only rows that quote appear. */
export async function fetchQuoteRefs(postIds: string[]): Promise<Record<string, string>> {
  if (postIds.length === 0 || quotesAvailable === false) return {};
  const { data, error } = await supabase.from("public_feed_posts").select("id,quote_post_id").in("id", postIds).not("quote_post_id", "is", null);
  if (error) {
    if (isMissingSchema(error)) quotesAvailable = false;
    else console.warn("[feed] quote refs failed:", error.message);
    return {};
  }
  quotesAvailable = true;
  const refs: Record<string, string> = {};
  for (const row of (data || []) as { id: string; quote_post_id: string }[]) if (row.quote_post_id) refs[row.id] = row.quote_post_id;
  return refs;
}

/* ---------------------------------------------------------------------------
 * Creating
 * ------------------------------------------------------------------------ */

export type CreatePostInput = {
  body: string;
  topic?: string | null;
  pollOptions?: string[] | null;
  imageUrl?: string | null;
  imagePreview?: string | null;
  imageUrls?: string[];
  imagePreviews?: string[];
  /**
   * Whether the attached photo should be a view-once whisper.
   *
   * `false` — an ordinary photo, visible to everyone like any other platform's
   * image — requires the deployment to have the photo-mode migration applied;
   * see `lib/feedCapabilities.ts`. Until then the field is omitted entirely
   * rather than sent and dropped, so the request says exactly what the server
   * will do.
   */
  isViewOnce?: boolean;
  parentPostId?: string | null;
  quotePostId?: string | null;
  featured?: boolean;
  isAnonymous?: boolean;
};

/**
 * The web feed's `sanitize`: a row as the client keeps it. The private photo
 * path never lingers in client state, and `has_image` — which the reader RPCs
 * return but a fresh insert does not — is read off the preview.
 */
export function sanitizePost(row: FeedPost): FeedPost {
  const copy: Record<string, unknown> = { ...row };
  delete copy.image_path;
  copy.has_image = row.has_image ?? Boolean(row.image_preview);
  /* `photo_view_once` rides along untouched when the deployment sends it; when
     it does not, it stays `undefined`, which every reader treats as "this is the
     old view-once pipeline" — see `isOrdinaryFeedPhoto`. Deleting it here would
     silently downgrade an ordinary photo into a locked plate. */
  return copy as unknown as FeedPost;
}

/**
 * Creates a post or reply through `/api/coins/feed-post`.
 *
 * THE ONE ROUTE, NOT A CLIENT INSERT. That endpoint charges the 2-coin post fee
 * atomically, validates the topic/poll/photo against the table's own
 * constraints, looks up the author's `whisper_link`, and refunds the charge if
 * the insert fails. A client-side insert would have to reproduce all of that
 * and would be a second definition of the pricing rule. It is the same request
 * the web app makes, byte for byte, so the two clients cannot diverge on cost.
 */
export async function createFeedPost(
  input: CreatePostInput,
  accessToken: string
): Promise<{ post: FeedPost } | { error: string; status: number }> {
  threadReads.invalidate();
  const res = await fetch(`${apiBase()}/api/coins/feed-post`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      message: input.body,
      topic: input.topic ?? null,
      imagePath: input.imageUrl ?? input.imageUrls?.[0] ?? null,
      imagePreview: input.imagePreview ?? input.imagePreviews?.[0] ?? null,
      imagePaths: input.imageUrls ?? (input.imageUrl ? [input.imageUrl] : []),
      imagePreviews: input.imagePreviews ?? (input.imagePreview ? [input.imagePreview] : []),
      ...(input.isViewOnce === undefined ? {} : { isViewOnce: input.isViewOnce }),
      pollOptions: input.pollOptions ?? null,
      parentPostId: input.parentPostId ?? null,
      quotePostId: input.quotePostId ?? null,
      isAnonymous: input.isAnonymous ?? true,
    }),
  });

  const json = (await res.json().catch(() => ({}))) as { post?: FeedPost; error?: string };

  if (!res.ok) {
    return { error: json.error || "Couldn't post that.", status: res.status };
  }
  if (!json.post) {
    return { error: "Couldn't post that.", status: res.status };
  }
  threadReads.invalidate();
  return { post: json.post };
}

/**
 * Records feed impressions through the shared retry-safe event transport.
 */
export { recordFeedImpressions, recordImpressionEvents } from "./feedViewRecording";

/**
 * The deployment that owns the API routes.
 *
 * The feed's server routes live with the web app on Vercel, not on Supabase —
 * the coin ledger, the rate limiter and the Cloudinary ownership checks are all
 * in that codebase. This is the one place the native app reaches outside the
 * Supabase API, and it is deliberate: re-implementing the charge client-side is
 * the exact bug that route exists to prevent.
 */
export function apiBase(): string {
  return apiUrl();
}

/**
 * The public address of an ORDINARY feed photo.
 *
 * Deliberately computed from the post id rather than read off the row. The
 * readers never return the storage path — the Cloudinary public id embeds the
 * author's id, and correlating two anonymous posts to one author is the leak
 * that matters in this feed — so there is no `photo_url` to carry, and a client
 * that waited for one would draw an ordinary photo as a locked plate.
 *
 * `GET /api/feed/photo?post=<id>` serves the bytes for a post whose author chose
 * a normal photo, refuses a view-once one (404 — a whisper has no public
 * address), and revalidates live visibility per request. It carries no author identity, which is what lets
 * the same address be shared, previewed and opened without spending anything.
 */
export function publicFeedPhotoUrl(postId: string, photoIndex = 0, variant?: "feed" | "grid"): string {
  const index = Math.max(0, Math.floor(photoIndex));
  const extra = index > 0 ? `&index=${index}` : "";
  return `${apiBase()}/api/feed/photo?post=${encodeURIComponent(postId)}${extra}${variant ? `&variant=${variant}` : ""}`;
}

/* ---------------------------------------------------------------------------
 * View-once photos
 * ------------------------------------------------------------------------ */

/**
 * Claims a photo whisper — and spends the viewer's single look doing it.
 *
 * Through `/api/feed/photo` with the caller's JWT, never by building a URL out
 * of `image_path`. The route is where the rules live: an expired post answers
 * 410, the author is exempt from spending a view, a viewer who
 * has already looked gets 410 too, and the view is recorded in the same request
 * that returns the bytes. A direct link would bypass every one of those.
 *
 * The response is raw bytes, so it is turned into a data URI — React Native's
 * `Image` cannot render a Blob, and writing to the filesystem first would leave
 * a view-once photo on disk, which is exactly what "view once" is promising not
 * to do.
 */
export async function claimFeedPhoto(
  postId: string,
  accessToken: string
): Promise<{ uri: string } | { error: string }> {
  try {
    const res = await fetch(`${apiBase()}/api/feed/photo`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ postId }),
    });

    if (!res.ok) {
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      return { error: json.error || "That photo isn't available." };
    }

    const contentType = res.headers.get("content-type") ?? "image/jpeg";
    const blob = await res.blob();
    const uri = await blobToDataUri(blob, contentType);
    return { uri };
  } catch {
    return { error: "Couldn't load that photo. Check your connection." };
  }
}

/** A `data:` URI for a blob. The only way to show bytes without touching disk. */
function blobToDataUri(blob: Blob, mimeType: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsDataURL(blob);
  });
}

/* ---------------------------------------------------------------------------
 * Reporting / blocking — same tables the web app writes
 * ------------------------------------------------------------------------ */

export async function reportPost(postId: string, reporterId: string, reason: string): Promise<void> {
  const { error } = await supabase
    .from("public_feed_reports")
    .insert({ post_id: postId, reporter_id: reporterId, reason });
  if (error) throw error;
}

export async function blockAuthor(userId: string, authorId: string): Promise<void> {
  const { error } = await supabase
    .from("blocked_users")
    .insert({ user_id: userId, blocked_user_id: authorId });
  /* Already blocked is the desired state. */
  if (error && error.code !== "23505") throw error;
}

/**
 * Strips URLs from a post body.
 *
 * The feed attaches the author's own Whisper link automatically, so an
 * arbitrary link in the body is either a competing CTA or spam. Mirrors
 * `stripLinks` in the web app's lib/feed.ts.
 */
export function stripLinks(value: string): string {
  return value
    .replace(/(?:https?:\/\/|www\.)\S+/gi, "")
    .replace(/\b[a-z0-9-]+\.(?:com|net|org|app|io|co)\S*/gi, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * A post body as one line of plain text, cut to `limit` characters with an
 * ellipsis. Mirrors `shareExcerpt` in the web app's lib/feed.ts — the feed
 * drawer's "Whisper of the day" quotes the post through it on both.
 */
/**
 * HOW LONG A PUBLIC FEED POST LIVES — the client's copy of the rule.
 *
 * The database owns it: `expires_at` defaults to `now() + interval '7 days'`
 * (202610300001_feed_expiry_one_week.sql). This is used only for the optimistic
 * row a composer inserts before the server answers, so a fresh post does not
 * render "1d left" and then jump to "6d left" when the real row arrives.
 */
export const PUBLIC_FEED_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function shareExcerpt(body: string, limit = 160): string {
  const clean = stripLinks(body).replace(/\s+/g, " ").trim();
  if (clean.length <= limit) return clean;
  return `${clean.slice(0, limit - 1).trimEnd()}…`;
}

/* --------------------------------------------------------------------------
 * Saved posts
 *
 * A save is a private pointer at a post, good for the rest of that post's
 * week-long life — `supabase/migrations/202608240002_saved_posts.sql` explains why
 * it is a pointer rather than an archive, and why the table is never summed.
 * The three calls mirror the web app's: toggle one, list mine, and mark which of
 * a page are already saved.
 * ------------------------------------------------------------------------ */

export type SavedPost = FeedPost & { saved_at: string };

let savesAvailable: boolean | null = null;

/**
 * True when saved posts are known to be missing from this database.
 *
 * The migration is applied by hand here, so the bookmark is hidden rather than
 * shown as a control that silently does nothing.
 */
export function areSavesAvailable(): boolean | null {
  return savesAvailable;
}

/**
 * Saves or unsaves a post. Returns the resulting state — `true` when it is now
 * saved — or `null` when the feature is not installed.
 *
 * One round trip and one source of truth: a client that inserted or deleted the
 * row itself would have to know the current state first, which is a second query
 * and a race with the same account on another device.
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
 * The signed-in user's saved posts, newest save first. Every row is a `FeedPost`
 * with a `saved_at` on it, so the feed's own card renders it unchanged — a saved
 * copy that did not resemble the original would be a quietly broken screen.
 */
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
  const rows = await withAuthorIdentity((data || []) as SavedPost[]) as SavedPost[];
  return { mode: "ok", rows, hasMore: rows.length === limit };
}

/**
 * Which of these post ids the viewer has saved — one call for a page of the
 * feed, so the bookmarks render filled without a query per card.
 *
 * Empty set on any error: an unfilled bookmark is the safe default.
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
  /* The RPC returns a set of uuids, which supabase-js delivers either as bare
     strings or as `{ public_feed_saved_ids: uuid }` rows. */
  return new Set(
    (data as unknown[]).map((row) =>
      typeof row === "string" ? row : (row as Record<string, string>).public_feed_saved_ids
    )
  );
}

/** The official Whisper account, as the database decides it. */
export function isCreatorPost(post: Pick<FeedPost, "author_role">): boolean {
  return post.author_role === "whisper_creator";
}

let spotlightAvailable: boolean | null = null;

/**
 * "Whisper of the Day" — the single post the day's engagement lifted highest.
 * Null when nothing has been engaged with yet, or when the server predates the
 * RPC (cached, the same way the page RPC is: an absent function must not be
 * retried on every refresh).
 */
export async function fetchSpotlight(): Promise<FeedPost | null> {
  if (spotlightAvailable === false) return null;

  const { data, error } = await supabase.rpc("public_feed_spotlight");
  if (error) {
    if (isMissingSchema(error)) spotlightAvailable = false;
    return null;
  }
  const rows = await withAuthorIdentity((data || []) as FeedPost[]);
  return rows[0] ?? null;
}

let randomAvailable: boolean | null = null;

/**
 * Surprise Me — the web's `fetchRandomPost` (lib/feedApi.ts): one post at
 * random from the live feed, by the same `public_feed_random` RPC.
 *
 * `exclude` is everything already served this session, so pressing the button
 * repeatedly walks the feed rather than circling three posts. Null means there
 * is nothing left, and the caller resets the exclusion list.
 */
export async function fetchRandomPost(exclude: string[]): Promise<FeedPost | null> {
  if (randomAvailable === false) return null;

  const { data, error } = await supabase.rpc("public_feed_random", { p_exclude: exclude });
  if (error) {
    if (isMissingSchema(error)) randomAvailable = false;
    else console.warn("Random whisper failed:", error.message);
    return null;
  }
  const rows = await withAuthorIdentity((data || []) as FeedPost[]);
  return rows[0] ?? null;
}


export const OFFICIAL_IDENTITY = {
  name: "Whisper",
  handle: "@whisper",
  badge: "Official",
} as const;

