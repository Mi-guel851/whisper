import type { FeedPost } from "./types";

/**
 * FIRST-PARTY FEED RANKING — the client's read of the same formula the server
 * uses in `public_feed_page` (supabase/migrations/202608220003_public_feed_premium.sql).
 *
 * This is OUR ranking, written down so it can be checked. It is not, and does
 * not claim to be, any other product's algorithm.
 *
 * Where it runs. The RPC path ranks on the server and is authoritative. This
 * module ranks the table fallback — the window fetched when `public_feed_page`
 * is not deployed. Before this module, the fallback ignored the requested sort
 * and returned newest-first for every tab.
 *
 * What the fallback can and cannot see. The fallback does not return like or
 * reply counts, viewer affinity, or per-viewer "already seen" state. Those
 * factors are scored as zero and each one says so in its reason, instead of
 * being invented. Ranking therefore uses post age and view counts, plus any
 * counts the row does carry (`like_count`, `reply_count`) when present.
 *
 * Known divergence. The server's trending counts only the last 6 hours. The
 * fallback has only lifetime totals, so on the fallback a heavily engaged older
 * post can rank above a newer one that the server would have ranked first.
 *
 * Every function here is pure: no network, no clock except the `now` argument.
 */

export type RankSort = "for_you" | "trending" | "new" | "discussed";

export type RankContext = {
  /** Epoch ms. Injected so fixtures are deterministic. */
  now: number;
  /** Topic slug → number of likes this viewer gave in that topic. Empty when unknown. */
  affinity?: Record<string, number>;
  /** Post ids this viewer has already scrolled past. Empty when unknown. */
  seen?: ReadonlySet<string>;
  /**
   * Who is reading. The exploration mix is derived from this, so two people
   * looking at the same window do not get the identical order, while one
   * person's order stays stable across pagination and re-renders. Defaults to
   * `guest` (the signed-out preview).
   */
  seed?: string;
};

export type RankedPost = {
  post: FeedPost;
  score: number;
  /**
   * Deterministic exploration multiplier applied on top of `score` when
   * ordering For You. It is not part of `score`, so the engagement maths stays
   * inspectable and the affinity/seen invariants can be tested in isolation.
   * 1 for every other sort.
   */
  mix: number;
  /** Human-readable factors, in the order they were applied. */
  reasons: string[];
};

/* The weights. Mirrors the server; change them here and the fixtures will say so. */
export const RANK_WEIGHTS = {
  likeTotal: 0.6,
  replyTotal: 1.0,
  viewCount: 0.05,
  floor: 0.5,
  /** Hours of age floor, so a brand-new post does not divide by ~0. */
  minAgeHours: 0.25,
  /** Decay exponent on (age + 2). */
  decay: 1.35,
  affinityPerLike: 0.2,
  affinityCap: 0.8,
  seenMultiplier: 0.35,
  discussedReply: 1000,
  discussedTime: 1e12,
  /**
   * For You exploration. A stable per-viewer roll multiplies heat by
   * 0.85–1.15, so posts of a similar age/engagement no longer appear in
   * strict creation order. Deliberately narrow: this breaks ties and nudges
   * near-ranked posts past each other, while the page-level mix
   * (`diversifyFeedPage`) does the visible exploring.
   */
  exploreMin: 0.85,
  exploreSpan: 0.3,
} as const;

/**
 * FNV-1a over `seed:postId`. Same input, same roll — this is what keeps a
 * ranked page stable while the reader scrolls, and makes two viewers' orders
 * differ without a server round trip.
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

function count(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function ageHours(createdAt: string, now: number): number | null {
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return null;
  return Math.max((now - created) / 3_600_000, RANK_WEIGHTS.minAgeHours);
}

/** The heat of a post: engagement over a decaying age. Shared by trending and For You. */
function heatOf(post: FeedPost, hours: number): number {
  const engagement =
    count(post.like_count) * RANK_WEIGHTS.likeTotal +
    count(post.reply_count) * RANK_WEIGHTS.replyTotal +
    count(post.view_count) * RANK_WEIGHTS.viewCount +
    RANK_WEIGHTS.floor;
  return engagement / Math.pow(hours + 2, RANK_WEIGHTS.decay);
}

function scorePost(post: FeedPost, sort: RankSort, ctx: RankContext): RankedPost {
  const reasons: string[] = [];
  const hours = ageHours(post.created_at, ctx.now);

  if (hours === null) {
    /* An unreadable timestamp sinks to the bottom rather than ranking on a guess. */
    return { post, score: Number.NEGATIVE_INFINITY, mix: 1, reasons: ["Unknown post time, ranked last"] };
  }

  const createdMs = Date.parse(post.created_at);

  if (sort === "new") {
    return { post, score: createdMs, mix: 1, reasons: ["Newest first"] };
  }

  if (sort === "discussed") {
    const replies = count(post.reply_count);
    if (replies === 0) reasons.push("No reply counts in this window; ordered by time");
    else reasons.push(`${replies} repl${replies === 1 ? "y" : "ies"}`);
    const score =
      replies * RANK_WEIGHTS.discussedReply + createdMs / RANK_WEIGHTS.discussedTime;
    return { post, score, mix: 1, reasons };
  }

  let score = heatOf(post, hours);
  reasons.push(`Posted ${formatAge(hours)} ago`);
  const views = count(post.view_count);
  if (views > 0) reasons.push(`${views} view${views === 1 ? "" : "s"}`);

  if (sort === "trending") {
    return { post, score, mix: 1, reasons };
  }

  /* For You: topic affinity, and a penalty for posts already scrolled past. */
  const likesInTopic = post.topic && ctx.affinity ? count(ctx.affinity[post.topic]) : 0;
  if (likesInTopic > 0) {
    const boost = Math.min(RANK_WEIGHTS.affinityCap, likesInTopic * RANK_WEIGHTS.affinityPerLike);
    score *= 1 + boost;
    reasons.push(`Topic you engage with (+${Math.round(boost * 100)}%)`);
  } else if (!ctx.affinity || Object.keys(ctx.affinity).length === 0) {
    reasons.push("No topic history available; no topic boost");
  }

  if (ctx.seen && ctx.seen.has(post.id)) {
    score *= RANK_WEIGHTS.seenMultiplier;
    reasons.push("Already scrolled past (demoted)");
  }

  /* Exploration is a stable roll, not `Math.random()`: it must survive a
     re-render, a pagination append and a pull-to-refresh in the same order.
     It is deliberately not folded into `score` — the engagement score stays
     the number the tests and explanations describe. */
  const roll = explorationRoll(ctx.seed, post.id);
  const mix = RANK_WEIGHTS.exploreMin + RANK_WEIGHTS.exploreSpan * roll;

  return { post, score, mix, reasons };
}

function formatAge(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 48) return `${Math.round(hours)}h`;
  return `${Math.round(hours / 24)}d`;
}

/**
 * Rank rows for a sort. Ties break on newest-first, matching the server's
 * `order by rank_score desc, created_at desc`. Stable: input is not mutated.
 */
export function rankFeedRows(rows: FeedPost[], sort: RankSort, ctx: RankContext): RankedPost[] {
  const orderKey = (entry: RankedPost) =>
    Number.isFinite(entry.score) ? entry.score * entry.mix : entry.score;
  return rows
    .map((post) => scorePost(post, sort, ctx))
    .sort((a, b) => {
      const left = orderKey(a);
      const right = orderKey(b);
      if (left !== right) return right > left ? 1 : -1;
      return Date.parse(b.post.created_at) - Date.parse(a.post.created_at) || 0;
    });
}

/** Just the ordering, for callers that do not need the explanations. */
export function orderFeedRows(rows: FeedPost[], sort: RankSort, ctx: RankContext): FeedPost[] {
  return rankFeedRows(rows, sort, ctx).map((entry) => entry.post);
}

/* -------------------------------------------------------------------------
   The page mix — what makes For You read as a timeline, not a table
   ------------------------------------------------------------------------- */

/**
 * Mix a page of already-ordered posts the way a large feed does: keep the
 * strong posts near the top, but stop the order from being a strict ranking
 * or a strict clock.
 *
 * X and Facebook both interleave near-ranked posts and keep one author from
 * stacking up. This applies the same two ideas to a page that the server (or
 * the fallback ranker) has already scored:
 *
 *   1. contiguous bands of five are re-ordered by a seeded per-post roll;
 *   2. a writer who would appear twice inside three slots is moved back.
 *
 * It is a fixed permutation of the page it is handed, derived from the viewer
 * and the post ids. Appending page two cannot reorder page one, and a
 * re-render cannot reshuffle the screen under the reader's thumb. Only For
 * You is mixed: Trending, New and Discussed say what they are, and a topic
 * or search result stays literal.
 */
export function diversifyFeedPage(
  rows: FeedPost[],
  sort: RankSort,
  seed?: string,
  bandSize = 5
): FeedPost[] {
  if (sort !== "for_you" || rows.length < 3) return rows;
  return spaceAuthors(mixWithinBands(rows, seed, bandSize));
}

/**
 * Re-order each contiguous band by the seeded roll for its posts. Bands are
 * contiguous so a page's strongest posts stay in the top band; only their
 * order within it changes.
 */
export function mixWithinBands(rows: FeedPost[], seed: string | undefined, bandSize = 5): FeedPost[] {
  const size = Math.max(2, Math.floor(bandSize) || 5);
  const out: FeedPost[] = [];
  for (let start = 0; start < rows.length; start += size) {
    const slice = rows.slice(start, start + size);
    const band = slice
      .map((post, index) => ({ post, index, roll: explorationRoll(seed, post.id) }))
      .sort((a, b) => b.roll - a.roll || a.index - b.index)
      .map((entry) => entry.post);
    /* The top-ranked post keeps the top slot. Relevance still decides what
       opens the feed; the mix starts at the second slot, so a post the reader
       just published (or one the ranker is sure about) does not get pushed
       down for no reason. */
    if (start === 0 && band.length > 1 && band[0].id !== slice[0].id) {
      const head = band.findIndex((post) => post.id === slice[0].id);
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
 * Keep one author from appearing twice inside `gap` consecutive slots by
 * pulling the next different author forward. When the page is dominated by a
 * single writer there is nothing honest to swap, so the remaining order is
 * left alone rather than faked.
 */
export function spaceAuthors(rows: FeedPost[], gap = 2): FeedPost[] {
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

    const previous = index > 0 ? out[index - 1].author_id : null;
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
