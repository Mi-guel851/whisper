/**
 * Public feed domain logic.
 *
 * Pure functions only — no React, no Supabase. The feed page and the feed
 * components both need the shape of a thread, and neither should own it.
 */

export type FeedPost = {
  id: string;
  author_id: string;
  body: string;
  whisper_link: string;
  created_at: string;
  expires_at: string;
  /** Stored per-post choice; older/missing data defaults to anonymous. */
  is_anonymous?: boolean;
  /** Populated only for posts whose author opted into real identity. */
  author_display_name?: string | null;
  author_username?: string | null;
  author_avatar_url?: string | null;
  parent_post_id?: string | null;
  view_count?: number | null;

  /* ---------------------------------------------------------------------
     Everything below arrives from the `public_feed_page` RPC and is optional
     for one reason: on a database where the premium feed migration has not
     been applied yet, the page falls back to selecting the table directly and
     these are simply absent. Every consumer treats undefined as "not
     available" rather than as zero, so a partial database degrades the feed
     instead of breaking it.
     --------------------------------------------------------------------- */

  topic?: string | null;
  /** True when a photo exists. The storage key itself is never sent to the
   *  browser — bytes come from /api/feed/photo, once per viewer. */
  has_image?: boolean | null;
  /** A ~24px blurred JPEG as a data URI. This is the primary-photo preview. */
  image_preview?: string | null;
  /** Additional blurred previews for verified-user ordinary-photo galleries. */
  additional_image_previews?: string[];
  /**
   * The photo's mode, as the database stored it.
   *
   * `false` — and only `false` — means an ordinary photo: public, permanent,
   * shown as a picture and served from `/api/feed/photo?post=<id>`. `true` is a
   * one-look whisper, and `undefined` is a database without the photo-mode
   * migration, where every photo is still a whisper. Nothing may treat
   * "absent" as "ordinary": that would publish a secret by omission.
   */
  photo_view_once?: boolean | null;
  /** When the author last corrected the body. Absent on an unedited post. */
  edited_at?: string | null;
  poll_options?: string[] | null;
  poll_counts?: number[] | null;

  /**
   * Client-only, never persisted and never returned by the API.
   *
   * `sending` marks a row the composer put on screen before its request had
   * resolved; `failed` replaces it when the server refused. Both vanish when the
   * row is reconciled against the real post. It lives on the type rather than in a
   * side table so a pending post and a delivered one can share one list, one
   * ordering and one dedup pass.
   */
  send_state?: "sending" | "failed";
  /** Local object URLs for photos still uploading. Client-only: never sent to
   *  the server, never persisted, revoked when the post settles or unmounts. */
  local_photo_urls?: string[];

  like_count?: number | null;
  reply_count?: number | null;
  viewer_liked?: boolean | null;
  viewer_image_viewed?: boolean | null;
  viewer_vote?: number | null;
  rank_score?: number | null;

  /**
   * `'user'` or `'whisper_creator'`. Set by the database only — a trigger and
   * RLS refuse the creator value for anyone not on the server-side allowlist,
   * so a row carrying it is genuinely official. Absent on databases without
   * 202609060001_whisper_creator_posts.sql, and treated as `'user'`.
   */
  author_role?: string | null;

  /**
   * True only while the author holds moderator-approved verification that has
   * not expired — computed inside the feed readers (202609160001), never by
   * the client. Absent on pre-verification databases and on the fallback read
   * path; both render as "not verified".
   */
  author_verified?: boolean | null;

  /** Verified authors may flag their own posts for featured placement. */
  featured?: boolean | null;

  /**
   * How many times this post has been reposted. Served by the repost side
   * query in lib/feedApi (`fetchRepostStates`), never by `public_feed_page` —
   * so it is absent until that query answers, and absent forever on a database
   * without 202609170003. Consumers treat undefined as "unknown", not zero.
   */
  repost_count?: number | null;
  /** Whether this viewer has reposted this post. Same source as above. */
  viewer_reposted?: boolean | null;

  /**
   * The post this one quotes, or null. Set at insert by
   * /api/coins/feed-post and read back by the quote side query — again so
   * `public_feed_page` never needs to change shape. A quote whose target has
   * expired out of the window renders as "no longer available", never as a
   * broken card.
   */
  quote_post_id?: string | null;
};

export type FeedLike = { post_id: string; user_id: string };

export type FeedPostNode = FeedPost & { children: FeedPostNode[] };

/** The four tabs. `for_you` is the default because it is the only one that
 *  improves the longer somebody uses the app. */
export const FEED_SORTS = [
  { key: "for_you", label: "For You" },
  { key: "trending", label: "Trending" },
  { key: "new", label: "New" },
  { key: "discussed", label: "Discussed" },
] as const;

export type FeedSort = (typeof FEED_SORTS)[number]["key"];

/**
 * Topic slugs.
 *
 * These must stay in step with `public_feed_posts_topic_check` in
 * supabase/migrations/202608220003_public_feed_premium.sql — the constraint is
 * the authority, and an unlisted slug is rejected at insert rather than
 * rendering as an unlabelled chip.
 */
export const FEED_TOPICS = [
  { key: "confession", label: "Confession", emoji: "🤐" },
  { key: "advice", label: "Advice", emoji: "🧭" },
  { key: "love", label: "Love", emoji: "💜" },
  { key: "vent", label: "Vent", emoji: "🌧️" },
  { key: "funny", label: "Funny", emoji: "😂" },
  { key: "deep", label: "Deep", emoji: "🌌" },
  { key: "question", label: "Question", emoji: "❓" },
  { key: "random", label: "Random", emoji: "🎲" },
] as const;

export type FeedTopic = (typeof FEED_TOPICS)[number]["key"];

const TOPIC_LOOKUP = new Map(FEED_TOPICS.map((topic) => [topic.key, topic]));

export function topicMeta(slug?: string | null) {
  return slug ? TOPIC_LOOKUP.get(slug as FeedTopic) : undefined;
}

/**
 * Strips URLs from a post body.
 *
 * The feed attaches the author's own Whisper link automatically, so an
 * arbitrary link in the body is either a competing CTA or spam.
 */
/**
 * Strips URLs from a post body.
 *
 * The feed attaches the author's own Whisper link automatically, so an
 * arbitrary link in the body is either a competing CTA or spam.
 */
export function stripLinks(value: string) {
  return value
    .replace(/(?:https?:\/\/|www\.)\S+/gi, "")
    .replace(/\b[a-z0-9-]+\.(?:com|net|org|app|io|co)\S*/gi, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/* --------------------------------------------------------------------------
 * Where a feed row points
 * ------------------------------------------------------------------------ */

/**
 * The anonymous-write intent a feed post's CTA carries into a profile route.
 *
 * `whisper_link` is `/u/<username>` — the page a stranger is handed to write to
 * somebody. The CTA keeps that destination, exactly as before, and adds this
 * flag so the send box is already open when the page arrives: the line reads
 * "Send me an anonymous Whisper", so it has to land in the writing experience,
 * not on the profile the reader did not ask for.
 *
 * The avatar is what opens the profile (`authorProfilePath` below). One pick
 * target, one destination, and the write path stays the write path.
 */
export const SEND_INTENT_PARAM = "send";

/** The row's author link without its query or hash, or null if it has none. */
function whisperLinkPath(whisperLink: string): string | null {
  const match = /^(\/u\/[^?#]+)/.exec(whisperLink.trim());
  return match ? match[1].replace(/\/+$/, "") : null;
}

/**
 * The author's profile route for a feed row, read out of `whisper_link`.
 *
 * Whisper has no user ids in URLs — a person is reachable at `/u/<username>`,
 * and every post row already carries that string (the database trigger writes it
 * from the author's profile row, so it is the same link their share card shows).
 * Nothing else is needed to make the avatar a working link, which keeps the
 * profile fetch out of a list that renders forty of these.
 *
 * Returns null when the row carries no parseable link — an official post, the
 * bare-table fallback read, or a database without the column. Callers render the
 * avatar unlinked in that case: a dead tap is better than a wrong destination.
 */
export function authorProfilePath(whisperLink?: string | null): string | null {
  if (!whisperLink) return null;
  return whisperLinkPath(whisperLink);
}

/**
 * `/u/<username>?send=1` — the CTA's href. Built here rather than by string
 * concatenation at the call site so a link that ever arrives with a trailing
 * slash or a query of its own cannot produce `/u/name/?send=1` or `?a=1?send=1`.
 */
export function whisperSendHref(whisperLink: string): string | null {
  const path = whisperLinkPath(whisperLink);
  if (!path) return null;
  return `${path}?${SEND_INTENT_PARAM}=1`;
}

/**
 * `/u/<username>?anonymous=1` — the feed's profile-icon destination.
 *
 * The icon has to land the reader inside the anonymous frame: tapping a
 * pseudonym and being shown the real display name and bio underneath it is the
 * one thing a feed built on anonymity must not do. `/u/[username]` already
 * reads this flag (`forceAnonymous`) and hides the identity — signed-in viewers
 * always get that surface, signed-out ones only when it is asked for, and the
 * feed is where they arrive from. The send line keeps its own destination
 * (`?send=1`); this is the other pick target, and the guard in
 * `tests/feed-profile-routing.test.mjs` pins both.
 */
export function authorProfileHref(whisperLink?: string | null): string | null {
  const path = authorProfilePath(whisperLink);
  if (!path) return null;
  return `${path}?anonymous=1`;
}

/** Compact relative time, Twitter style: 45s, 12m, 5h, 3d. */
export function timeAgo(value: string) {
  const seconds = Math.max(1, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

export function compactCount(value: number) {
  return formatCount(value);
}

// Single source of truth for engagement number formatting.
import { formatCount, formatFullCount } from "./formatCount";
export { formatCount, formatFullCount };

/**
 * Folds a flat post list into threads.
 *
 * A reply is any row carrying `parent_post_id`. It is deliberately *not*
 * returned as a root: replies used to surface as standalone posts, so the same
 * sentence appeared twice in the feed — once as its own card, once under the
 * post it answered.
 *
 * A reply whose parent has expired out of the window is dropped rather than
 * promoted to a root. Promoting it is what makes an orphaned reply read as a
 * cryptic top-level post with no context, which is the bug in a subtler form.
 */
export function buildPostTree(postList: FeedPost[]): FeedPostNode[] {
  const newestFirst = [...postList].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );

  const nodes = new Map<string, FeedPostNode>();
  for (const post of newestFirst) {
    nodes.set(post.id, { ...post, children: [] });
  }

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

  // Replies read oldest-first, like a comment thread.
  for (const node of nodes.values()) {
    node.children.reverse();
  }

  return roots;
}

/** Total descendants, so a root post can report its whole thread size. */
export function countDescendants(node: FeedPostNode): number {
  const seen = new Set([node.id]), stack = [...node.children];
  let count = 0;
  while (stack.length) { const child = stack.pop()!; if (seen.has(child.id) || child.send_state === "failed") continue; seen.add(child.id); count++; stack.push(...child.children); }
  return count;
}

export function upsertPost(current: FeedPost[], incoming: FeedPost) {
  return current.some((item) => item.id === incoming.id)
    ? current.map((item) => (item.id === incoming.id ? incoming : item))
    : [incoming, ...current];
}

/* =========================================================================
   Daily Question
   ========================================================================= */

/**
 * The prompt rotation. One per day, and the list is prime-length relative to 7
 * so the same question never lands on the same weekday twice in a row.
 */
const DAILY_QUESTIONS = [
  "What's something you've never told anyone?",
  "What would you do differently if nobody was watching?",
  "Who are you still not over?",
  "What's the kindest thing a stranger has done for you?",
  "What are you pretending not to know?",
  "What's the last thing that made you cry?",
  "What compliment do you never believe?",
  "What are you most afraid people will find out?",
  "What did you need to hear five years ago?",
  "What's a small thing that instantly ruins your day?",
  "Who do you miss but would never text?",
  "What are you proud of that nobody knows about?",
  "What's the lie you tell most often?",
  "What do you wish you could say to your younger self?",
  "What's keeping you up lately?",
  "What's something everyone else seems to enjoy but you don't?",
  "When did you last feel genuinely proud of yourself?",
  "What's a rule you break constantly?",
  "What do you want but feel guilty for wanting?",
  "What's the nicest thing you've ever done anonymously?",
  "Who changed your life in a single conversation?",
  "What's your most irrational fear?",
  "What are you still angry about?",
  "What's something you've forgiven but not forgotten?",
  "What would your closest friend be surprised to learn?",
  "What's the best advice you've ignored?",
  "What do you do when nobody's home?",
  "What's a moment you'd relive exactly as it happened?",
  "What are you putting off, and why?",
  "What do you hope happens this year?",
  "What's the hardest thing you've had to accept?",
] as const;

/**
 * The question for a given day.
 *
 * Indexed on the UTC date rather than the local one, so the Daily Question is
 * genuinely the same question everywhere at once — the feed is one global room,
 * and a prompt that differs by timezone would put two conversations in it.
 */
export function dailyQuestionFor(date: Date = new Date()) {
  const dayIndex = Math.floor(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 86_400_000
  );
  return DAILY_QUESTIONS[((dayIndex % DAILY_QUESTIONS.length) + DAILY_QUESTIONS.length) % DAILY_QUESTIONS.length];
}

/* =========================================================================
   Ranking — the fallback path
   ========================================================================= */

/**
 * A stable roll for one viewer and one post, in [0, 1).
 *
 * The feed must not use `Math.random()`: a re-render, a pagination append or a
 * pull-to-refresh would then deal a new hand and the post under the reader's
 * thumb would move. This hash gives the same answer every time for the same
 * pair, which is what lets the mix be both varied and stable.
 */
export function explorationRoll(seed: string | undefined, postId: string): number {
  const input = `${seed || "guest"}:${postId}`;
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 100_000) / 100_000;
}

/**
 * Re-order each contiguous band of a page by the seeded roll. Bands stay
 * contiguous, so the strongest posts remain in the top band and only their
 * order inside it changes — the timeline stops being a strict ranking without
 * turning into noise.
 */
export function mixWithinBands<T extends { id: string }>(rows: T[], seed: string | undefined, bandSize = 5): T[] {
  const size = Math.max(2, Math.floor(bandSize) || 5);
  const out: T[] = [];
  for (let start = 0; start < rows.length; start += size) {
    const slice = rows.slice(start, start + size);
    const band = slice
      .map((row, index) => ({ row, index, roll: explorationRoll(seed, row.id) }))
      .sort((a, b) => b.roll - a.roll || a.index - b.index)
      .map((entry) => entry.row);
    /* The top-ranked post keeps the top slot: relevance still decides what
       opens the feed, and the mix starts at the second place. */
    if (start === 0 && band.length > 1 && band[0].id !== slice[0].id) {
      const head = band.findIndex((row) => row.id === slice[0].id);
      if (head > 0) {
        const [top] = band.splice(head, 1);
        band.unshift(top);
      }
    }
    out.push(...band);
  }
  return out;
}

/**
 * Stop one writer stacking up: when an author would appear twice inside `gap`
 * slots, pull the next different author forward. A page dominated by one
 * writer is left in order rather than faked into variety.
 */
export function spaceAuthors<T extends { author_id: string }>(rows: T[], gap = 2): T[] {
  if (rows.length < 2) return rows;
  const out = [...rows];
  for (let index = 1; index < out.length; index += 1) {
    let clash = false;
    for (let back = 1; back <= gap && index - back >= 0; back += 1) {
      if (out[index - back].author_id === out[index].author_id) {
        clash = true;
        break;
      }
    }
    if (!clash) continue;
    const previous = out[index - 1].author_id;
    let swapAt = -1;
    for (let ahead = index + 1; ahead < out.length; ahead += 1) {
      if (out[ahead].author_id !== out[index].author_id && out[ahead].author_id !== previous) {
        swapAt = ahead;
        break;
      }
    }
    if (swapAt === -1) continue;
    [out[index], out[swapAt]] = [out[swapAt], out[index]];
  }
  return out;
}

/**
 * The page mix applied on top of relevance order — the part X and Facebook
 * both do and a scored list does not: interleave near-ranked posts and stop
 * one author from owning consecutive slots.
 *
 * Only For You is mixed. Trending, New and Discussed say what they are, and a
 * topic or search result stays literal. The mix is a fixed permutation of the
 * page it is given, so appending page two cannot reorder page one and a
 * re-render cannot reshuffle what is already on screen.
 */
export function diversifyFeedPage<T extends { id: string; author_id: string }>(
  rows: T[],
  sort: FeedSort,
  seed?: string,
  bandSize = 5
): T[] {
  if (sort !== "for_you" || rows.length < 3) return rows;
  return spaceAuthors(mixWithinBands(rows, seed, bandSize));
}

/**
 * Sorts posts the way `public_feed_page` would.
 *
 * The server is the fast path and the authority; this exists for the database
 * where the premium feed migration has not been applied, so the tabs still do
 * what they say instead of silently all showing the newest posts. It works over
 * the rows already loaded, which is the honest limit of a client-side sort —
 * the tab is right about the window it can see.
 *
 * The weights deliberately mirror the SQL. Two rankers that disagree would mean
 * the tab reorders itself the moment the migration lands.
 */
export function rankFeedPosts(
  posts: FeedPostNode[],
  sort: FeedSort,
  context: { likesByPost: Record<string, FeedLike[]>; myId?: string }
): FeedPostNode[] {
  if (sort === "new") {
    return [...posts].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }

  const now = Date.now();
  const RECENT_WINDOW = 6 * 60 * 60 * 1000;

  /* Which topics this viewer keeps liking. Same signal the SQL uses, read from
     the likes already in memory. */
  const affinity = new Map<string, number>();
  if (context.myId) {
    for (const post of posts) {
      if (!post.topic) continue;
      const mine = (context.likesByPost[post.id] ?? []).some((l) => l.user_id === context.myId);
      if (mine) affinity.set(post.topic, (affinity.get(post.topic) ?? 0) + 1);
    }
  }

  const scored = posts.map((post) => {
    const likes = context.likesByPost[post.id] ?? [];
    const likesTotal = post.like_count ?? likes.length;
    const replies = post.reply_count ?? countDescendants(post);
    const recentReplies = countRecentDescendants(post, now - RECENT_WINDOW);
    const ageHours = Math.max(0.25, (now - new Date(post.created_at).getTime()) / 3_600_000);

    /* Likes carry no timestamp on the client, so "recent likes" can only be
       approximated by the post's own age. A like on a two-hour-old post is at
       most two hours old, which is a sound bound rather than a guess. */
    const likesRecent = ageHours <= 6 ? likesTotal : 0;

    const heat =
      (likesRecent * 3 +
        recentReplies * 5 +
        likesTotal * 0.6 +
        replies * 1 +
        (post.view_count ?? 0) * 0.05 +
        0.5) /
      Math.pow(ageHours + 2, 1.35);

    let score: number;
    if (sort === "trending") {
      score = heat;
    } else if (sort === "discussed") {
      score = replies * 1000 + recentReplies * 50 + new Date(post.created_at).getTime() / 1e12;
    } else {
      const hits = post.topic ? (affinity.get(post.topic) ?? 0) : 0;
      score = heat * (1 + Math.min(0.8, hits * 0.2));
    }

    /* For You carries a stable exploration multiplier so two posts of similar
       heat do not always appear in creation order. It is applied to the order
       key only — `score` stays the engagement number the comments describe. */
    const mix = sort === "for_you" ? 0.85 + 0.3 * explorationRoll(context.myId, post.id) : 1;

    return { post, score, mix };
  });

  return scored
    .sort(
      (a, b) =>
        b.score * b.mix - a.score * a.mix ||
        new Date(b.post.created_at).getTime() - new Date(a.post.created_at).getTime()
    )
    .map((entry) => entry.post);
}

/** Descendants created after `since`, counted through the whole subtree. */
function countRecentDescendants(node: FeedPostNode, since: number): number {
  return node.children.reduce(
    (total, child) =>
      total +
      (new Date(child.created_at).getTime() > since ? 1 : 0) +
      countRecentDescendants(child, since),
    0
  );
}

/* =========================================================================
   Sharing
   ========================================================================= */

export type ShareTarget = "whatsapp" | "x" | "facebook";

/**
 * The outbound URL for one share target.
 *
 * Facebook's sharer takes only a URL — it reads the page's Open Graph tags for
 * the text, so passing a quote is pointless there and is deliberately omitted
 * rather than appended where it would be dropped.
 */
export function shareTargetUrl(target: ShareTarget, text: string, url: string) {
  switch (target) {
    case "whatsapp":
      return `https://wa.me/?text=${encodeURIComponent(`${text}\n\n${url}`)}`;
    case "x":
      return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
    case "facebook":
      return `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`;
  }
}

/** A short, quotable excerpt — enough to carry the whisper, not the whole post. */
export function shareExcerpt(body: string, limit = 160) {
  const clean = stripLinks(body).replace(/\s+/g, " ").trim();
  if (clean.length <= limit) return clean;
  return `${clean.slice(0, limit - 1).trimEnd()}…`;
}

/* =========================================================================
   Hashtags, poll clocks, engagement
   ========================================================================= */

/**
 * One rendered run of a post body: plain text, a tappable hashtag, or an
 * @mention. Mentions are styled but not interactive — Whisper's anonymous
 * names are not addressable, so a mention cannot link anywhere real, and a
 * button that goes nowhere is worse than text that stays text.
 */
export type FeedBodySegment =
  | { kind: "text"; text: string }
  | { kind: "hashtag"; tag: string; text: string }
  | { kind: "mention"; text: string };

const BODY_TOKEN = /(#[A-Za-z0-9_]+|@[A-Za-z0-9_.]+)/g;

/**
 * Splits a body into renderable runs. Pure and allocation-light — one pass,
 * no nested regexes — because it runs for every visible post on every render.
 */
export function parseFeedBody(body: string): FeedBodySegment[] {
  const segments: FeedBodySegment[] = [];
  let last = 0;
  BODY_TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = BODY_TOKEN.exec(body)) !== null) {
    if (match.index > last) {
      segments.push({ kind: "text", text: body.slice(last, match.index) });
    }
    const token = match[0];
    if (token.startsWith("#") && token.length > 1) {
      segments.push({ kind: "hashtag", tag: token.slice(1), text: token });
    } else if (token.startsWith("@") && token.length > 1) {
      segments.push({ kind: "mention", text: token });
    } else {
      segments.push({ kind: "text", text: token });
    }
    last = match.index + token.length;
  }
  if (last < body.length) segments.push({ kind: "text", text: body.slice(last) });
  return segments;
}

/**
 * How long a poll (or any post) has left to live, X style: "45m left",
 * "5h left", "6d left". Posts expire a week after they're written, so the day
 * form is a normal reading now, not a fallback — but the guard at the bottom is
 * still there so a clock change renders something sane instead of a negative
 * number.
 */
/**
 * HOW LONG A PUBLIC FEED POST LIVES.
 *
 * The server owns this: `public_feed_posts.expires_at` defaults to
 * `now() + interval '7 days'` and `set_public_feed_link()` stamps the same
 * value on insert (202610300001_feed_expiry_one_week.sql). This constant exists
 * only for the OPTIMISTIC row a composer inserts before the server answers — the
 * client needs a number to render a countdown with, and guessing 24 hours would
 * make a brand-new post show "1d left" and then jump to "6d left" on
 * reconciliation. It is a prediction of the server's value, never the rule.
 */
export const PUBLIC_FEED_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function timeLeft(expiresAt: string): string {
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return "ending soon";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "ending soon";
  if (minutes < 60) return `${minutes}m left`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h left`;
  return `${Math.floor(hours / 24)}d left`;
}

/**
 * The full timestamp X shows on a post's detail view: "7:42 PM · Sep 16, 2026".
 * Locale-aware, because a detail view is read slowly and a compact "5h" is not
 * what it is for.
 */
export function fullPostDate(createdAt: string): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return "";
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const day = date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  return `${time} · ${day}`;
}

/**
 * Engagement rate for a single post: engagements
 * (likes + replies + reposts) over impressions, as a percentage with one
 * decimal. Bookmarks are deliberately excluded — they are private, so no
 * total exists to divide by, and inventing one would be a fake metric.
 * Not modeled on any external platform's score.
 */
export function engagementRate(input: {
  views: number;
  likes: number;
  replies: number;
  reposts: number;
}): number {
  const engagements = input.likes + input.replies + input.reposts;
  if (input.views <= 0 || engagements <= 0) return 0;
  return Math.min(100, (engagements / input.views) * 100);
}

