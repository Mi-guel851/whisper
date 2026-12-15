/**
 * Search that can be narrowed, parsed in one place on both clients.
 *
 * The public feed's search box used to be a text field and a `p_search`
 * argument. X's search is a grammar — `from:someone`, `filter:photos`,
 * `min_likes:50`, `since:2026-10-01` — and people expect that grammar because
 * it is the one they already type in the other app. So the box parses those
 * tokens, the chips write the same tokens, and the *server* applies them: a
 * filter that runs over one page of ten rows answers "nothing found" whenever
 * the matching rows are on page two, which is exactly the bug this replaces.
 *
 * WHY A TOKEN GRAMMAR AND NOT JUST CHIP STATE
 *
 * Chip state can only be set by tapping, and this repo has two independent
 * clients (Next.js and React Native) that must agree on what a search means.
 * A string is the only thing both can hold, the only thing that survives a
 * deep link, and the only thing a person can type. Chips are a *view* of the
 * string: `toggleFilterToken` rewrites it, so there is one source of truth and
 * no way for a chip and the text to disagree.
 *
 * NOTHING HERE IS A TRUST BOUNDARY
 *
 * These are query hints. The database reader still applies expiry, blocking,
 * report hiding and the like; a malformed token can only make a search that
 * matches fewer rows, never more.
 */

export const SEARCH_MAX_CHARS = 100;
export const MAX_MIN_LIKES = 1_000_000;

export type FeedSearchFilters = {
  /** Free text, with every recognised token removed. Sent as `p_search`. */
  text: string;
  /** `from:handle` — a profile username, case-insensitive. */
  author: string | null;
  /** `filter:photos` */
  hasImage: boolean;
  /** `filter:polls` */
  hasPoll: boolean;
  /** `filter:links` */
  hasLink: boolean;
  /** `filter:verified` — the badge, and it has to still be valid. */
  verifiedOnly: boolean;
  /** `min_likes:50` */
  minLikes: number | null;
  /** `since:2026-10-01` as an ISO instant, inclusive. */
  since: string | null;
  /** `until:2026-10-07` as an ISO instant, exclusive. */
  until: string | null;
  /**
   * Filter-shaped tokens that did not parse (`since:2026-13-45`). Surfaced so
   * the field can say so instead of searching for a literal string that will
   * never match. They are not part of `text`.
   */
  invalid: string[];
};

export type FeedFilterKey = "author" | "photos" | "polls" | "links" | "verified" | "minLikes" | "since" | "until";

export type FeedFilterChip = {
  key: FeedFilterKey;
  /** The token exactly as it appears in the query string. */
  token: string;
  /** What the chip says. */
  label: string;
};

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

const EMPTY: FeedSearchFilters = {
  text: "",
  author: null,
  hasImage: false,
  hasPoll: false,
  hasLink: false,
  verifiedOnly: false,
  minLikes: null,
  since: null,
  until: null,
  invalid: [],
};

/**
 * A calendar date to an instant.
 *
 * `since` is the start of its day and `until` is the start of the *next* day,
 * so `since:2026-10-01 until:2026-10-02` is one whole day and midnight belongs
 * to exactly one of them. Calendar days are read in UTC: the server stores
 * timestamptz, the two clients may be in different zones, and a range that
 * shifted with the reader's clock would give two people different results for
 * the same search.
 */
export function dayStartIso(value: string): string | null {
  const match = DATE_ONLY.exec(value.trim());
  if (!match) return null;
  const [, year, month, day] = match;
  const stamp = Date.UTC(Number(year), Number(month) - 1, Number(day));
  const date = new Date(stamp);
  /* Catches 2026-02-31, which Date.UTC happily rolls into March. */
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) {
    return null;
  }
  return date.toISOString();
}

function nextDayStartIso(value: string): string | null {
  const start = dayStartIso(value);
  if (!start) return null;
  return new Date(Date.parse(start) + 24 * 60 * 60 * 1000).toISOString();
}

/** Today's date as the `YYYY-MM-DD` the grammar expects, in the reader's zone. */
export function calendarDate(daysAgo = 0, from: Date = new Date()): string {
  const date = new Date(from.getTime() - daysAgo * 24 * 60 * 60 * 1000);
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function parseMinLikes(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  if (!Number.isFinite(value)) return null;
  return Math.min(value, MAX_MIN_LIKES);
}

/**
 * The query string → filters.
 *
 * A token is recognised at the start of the string or after whitespace, and
 * only when it has the exact `name:value` shape. `email:me` stays text, and so
 * does `https://…` — a URL is not a filter, and eating it would silently
 * change what someone searched for.
 */
export function parseSearchQuery(raw: string): FeedSearchFilters {
  const input = raw.replace(/\s+/g, " ").trim().slice(0, SEARCH_MAX_CHARS);
  if (!input) return { ...EMPTY, invalid: [] };

  const filters: FeedSearchFilters = { ...EMPTY, invalid: [] };
  const words: string[] = [];

  for (const piece of input.split(" ")) {
    const lower = piece.toLowerCase();
    const colon = piece.indexOf(":");
    if (colon <= 0 || /^https?$/i.test(piece.slice(0, colon))) {
      words.push(piece);
      continue;
    }

    const name = lower.slice(0, colon);
    const value = piece.slice(colon + 1);
    /* `name:` with nothing after it is not a filter yet — the person is still
       typing it. Keep it as text so the field does not flicker. */
    if (!value) {
      words.push(piece);
      continue;
    }

    switch (name) {
      case "from": {
        const handle = value.replace(/^@/, "");
        if (!handle) words.push(piece);
        else filters.author = handle;
        break;
      }
      case "filter": {
        if (value === "photos" || value === "photo" || value === "media") filters.hasImage = true;
        else if (value === "polls" || value === "poll") filters.hasPoll = true;
        else if (value === "links" || value === "link") filters.hasLink = true;
        else if (value === "verified") filters.verifiedOnly = true;
        else words.push(piece);
        break;
      }
      case "min_likes":
      case "minlikes": {
        const likes = parseMinLikes(value);
        if (likes === null) filters.invalid.push(piece);
        else filters.minLikes = likes;
        break;
      }
      case "since": {
        const start = dayStartIso(value);
        if (start) filters.since = start;
        else filters.invalid.push(piece);
        break;
      }
      case "until": {
        const end = nextDayStartIso(value);
        if (end) filters.until = end;
        else filters.invalid.push(piece);
        break;
      }
      default:
        words.push(piece);
    }
  }

  filters.text = words.join(" ").trim().slice(0, SEARCH_MAX_CHARS);
  return filters;
}

/** The free text alone — what a caller sends when it only has `p_search`. */
export function stripSearchFilters(raw: string): string {
  return parseSearchQuery(raw).text;
}

export function hasActiveFilters(filters: FeedSearchFilters): boolean {
  return Boolean(
    filters.author ||
      filters.hasImage ||
      filters.hasPoll ||
      filters.hasLink ||
      filters.verifiedOnly ||
      filters.minLikes !== null ||
      filters.since ||
      filters.until
  );
}

/** True when there is anything at all to search with. */
export function hasSearchIntent(raw: string): boolean {
  const filters = parseSearchQuery(raw);
  return Boolean(filters.text) || hasActiveFilters(filters);
}

/**
 * The chips for what is currently active, in a stable order so the row does not
 * reshuffle as tokens are added.
 */
export function activeFilterChips(filters: FeedSearchFilters): FeedFilterChip[] {
  const chips: FeedFilterChip[] = [];
  if (filters.author) chips.push({ key: "author", token: `from:${filters.author}`, label: `from @${filters.author}` });
  if (filters.hasImage) chips.push({ key: "photos", token: "filter:photos", label: "photos" });
  if (filters.hasPoll) chips.push({ key: "polls", token: "filter:polls", label: "polls" });
  if (filters.hasLink) chips.push({ key: "links", token: "filter:links", label: "links" });
  if (filters.verifiedOnly) chips.push({ key: "verified", token: "filter:verified", label: "verified" });
  if (filters.minLikes !== null) {
    chips.push({ key: "minLikes", token: `min_likes:${filters.minLikes}`, label: `${filters.minLikes}+ likes` });
  }
  if (filters.since) {
    const day = filters.since.slice(0, 10);
    chips.push({ key: "since", token: `since:${day}`, label: `from ${day}` });
  }
  if (filters.until) {
    /* `until` is stored exclusive; the day the person chose is the one before. */
    const day = new Date(Date.parse(filters.until) - 1).toISOString().slice(0, 10);
    chips.push({ key: "until", token: `until:${day}`, label: `to ${day}` });
  }
  return chips;
}

/** Removes every token for one filter key, leaving the free text and the rest. */
export function clearFilterToken(raw: string, key: FeedFilterKey): string {
  const filters = parseSearchQuery(raw);
  const keep: string[] = [filters.text];

  if (key !== "author" && filters.author) keep.push(`from:${filters.author}`);
  if (key !== "photos" && filters.hasImage) keep.push("filter:photos");
  if (key !== "polls" && filters.hasPoll) keep.push("filter:polls");
  if (key !== "links" && filters.hasLink) keep.push("filter:links");
  if (key !== "verified" && filters.verifiedOnly) keep.push("filter:verified");
  if (key !== "minLikes" && filters.minLikes !== null) keep.push(`min_likes:${filters.minLikes}`);
  if (key !== "since" && filters.since) keep.push(`since:${filters.since.slice(0, 10)}`);
  if (key !== "until" && filters.until) {
    keep.push(`until:${new Date(Date.parse(filters.until) - 1).toISOString().slice(0, 10)}`);
  }
  keep.push(...filters.invalid);

  return keep.filter(Boolean).join(" ").trim();
}

function setToken(raw: string, key: FeedFilterKey, token: string | null): string {
  const without = clearFilterToken(raw, key);
  return token ? `${without} ${token}`.trim() : without;
}

/** Replace one field of the query string with a token, or clear it. */
export function setFilterField(raw: string, key: FeedFilterKey, token: string | null): string {
  return setToken(raw, key, token);
}

/**
 * Adds a token unless it is already there, in which case it is removed.
 *
 * This is what every chip does, so pressing "Photos" twice returns to the
 * unfiltered list — the behaviour every other filter row on the internet has.
 */
export function toggleFilterToken(raw: string, token: string): string {
  const parsed = parseSearchQuery(raw);
  const already = activeFilterChips(parsed).some((chip) => chip.token === token);
  const key = tokenKey(token);
  if (!key) return raw;
  if (already) return clearFilterToken(raw, key);

  /* A second `filter:` of the same family replaces the first: `filter:photos`
     then `filter:polls` cannot both be true of one post, so choosing the second
     is a correction, not an addition. */
  const family = token.startsWith("filter:") ? clearFilterToken(raw, "photos") : raw;
  const base = token.startsWith("filter:")
    ? ["polls", "links", "verified"].reduce((acc, other) => clearFilterToken(acc, other as FeedFilterKey), family)
    : family;
  return setToken(base, key, token);
}

function tokenKey(token: string): FeedFilterKey | null {
  const name = token.split(":")[0].toLowerCase();
  if (name === "from") return "author";
  if (name === "min_likes") return "minLikes";
  if (name === "since") return "since";
  if (name === "until") return "until";
  if (name === "filter") {
    const value = token.split(":")[1];
    if (value === "photos") return "photos";
    if (value === "polls") return "polls";
    if (value === "links") return "links";
    if (value === "verified") return "verified";
  }
  return null;
}

/**
 * The `public_feed_search` arguments.
 *
 * Explicit nulls rather than omission: PostgREST resolves named parameters, and
 * an absent one would fall back to its default — which is what we want, but
 * sending it makes the request say what it means and keeps the client's test
 * suite honest about the full filter set.
 */
export function searchRpcArgs(filters: FeedSearchFilters) {
  return {
    p_search: filters.text.length ? filters.text : null,
    p_author: filters.author,
    p_has_image: filters.hasImage ? true : null,
    p_has_poll: filters.hasPoll ? true : null,
    p_has_link: filters.hasLink ? true : null,
    p_min_likes: filters.minLikes,
    p_since: filters.since,
    p_until: filters.until,
    p_verified_only: filters.verifiedOnly,
  };
}

/**
 * The same filters applied to rows already in memory, for the table fallback
 * (a database that has not had the migration applied yet, or a transient RPC
 * failure). Deliberately the same predicates as the SQL, so a fallback result
 * and a server result agree; it is only ever as complete as the loaded window.
 */
export function filterRowsLocally<T extends {
  body?: string | null;
  has_image?: boolean | null;
  photo_view_once?: boolean | null;
  poll_options?: string[] | null;
  whisper_link?: string | null;
  created_at?: string | null;
  like_count?: number | null;
  author_verified?: boolean | null;
}>(rows: T[], filters: FeedSearchFilters): T[] {
  const needle = filters.text.toLowerCase();
  return rows.filter((row) => {
    if (filters.hasImage && row.has_image !== true) return false;
    if (filters.hasPoll && !(row.poll_options && row.poll_options.length > 0)) return false;
    if (filters.hasLink && !(row.whisper_link || /https?:\/\//i.test(row.body ?? ""))) return false;
    if (filters.verifiedOnly && row.author_verified !== true) return false;
    if (filters.minLikes !== null && (row.like_count ?? 0) < filters.minLikes) return false;
    if (filters.since || filters.until) {
      const stamp = row.created_at ? Date.parse(row.created_at) : NaN;
      if (!Number.isFinite(stamp)) return false;
      if (filters.since && stamp < Date.parse(filters.since)) return false;
      if (filters.until && stamp >= Date.parse(filters.until)) return false;
    }
    if (needle && !(row.body ?? "").toLowerCase().includes(needle)) return false;
    return true;
  });
}
