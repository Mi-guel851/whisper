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
};

export type RankedPost = {
  post: FeedPost;
  score: number;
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
} as const;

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
    return { post, score: Number.NEGATIVE_INFINITY, reasons: ["Unknown post time, ranked last"] };
  }

  const createdMs = Date.parse(post.created_at);

  if (sort === "new") {
    return { post, score: createdMs, reasons: ["Newest first"] };
  }

  if (sort === "discussed") {
    const replies = count(post.reply_count);
    if (replies === 0) reasons.push("No reply counts in this window; ordered by time");
    else reasons.push(`${replies} repl${replies === 1 ? "y" : "ies"}`);
    const score =
      replies * RANK_WEIGHTS.discussedReply + createdMs / RANK_WEIGHTS.discussedTime;
    return { post, score, reasons };
  }

  let score = heatOf(post, hours);
  reasons.push(`Posted ${formatAge(hours)} ago`);
  const views = count(post.view_count);
  if (views > 0) reasons.push(`${views} view${views === 1 ? "" : "s"}`);

  if (sort === "trending") {
    return { post, score, reasons };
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

  return { post, score, reasons };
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
  return rows
    .map((post) => scorePost(post, sort, ctx))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score > a.score ? 1 : -1;
      return Date.parse(b.post.created_at) - Date.parse(a.post.created_at) || 0;
    });
}

/** Just the ordering, for callers that do not need the explanations. */
export function orderFeedRows(rows: FeedPost[], sort: RankSort, ctx: RankContext): FeedPost[] {
  return rankFeedRows(rows, sort, ctx).map((entry) => entry.post);
}
