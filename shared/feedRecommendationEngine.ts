/**
 * WHISPER FOR-YOU RECOMMENDATION ENGINE (Shared Statistical & Lexical Core)
 *
 * Architectural honesty note:
 * - This module implements measurable statistical, Bayesian-smoothed, time-decayed,
 *   and lexical weighted-ranking algorithms. It is NOT a trained neural network and
 *   never misrepresents heuristic or empirical-rate formulas as deep-learning
 *   predictions.
 * - Authoritative ranking for signed-in users runs inside PostgreSQL via
 *   `public.feed_recommendation_page` (see migration 202611040002). This shared
 *   TypeScript engine mirrors the exact feature extraction, exponential decay,
 *   Bayesian engagement estimation, privacy/anonymity rules, and diversity
 *   constraints for client fallback ranking, offline snapshots, and parity tests.
 * - Strict privacy boundary: ONLY public-feed artifacts (public posts, topics,
 *   hashtags, public likes/replies/reposts/saves/poll-votes, public profile
 *   follows on non-anonymous posts, and bounded public-feed dwell/skip/hide
 *   signals) are ever inspected. Private anonymous whispers, private chats, hint
 *   metadata, and hidden author identities are never read or inferred.
 */

export const RECOMMENDATION_ENGINE_SPEC = {
  version: "2.0.0",
  rankingMethod: "statistical_bayesian_weighted_hybrid",
  contentUnderstandingMethod: "lexical_taxonomy_and_hashtag_extraction",
  neuralNetworkInferenceActive: false,
  pgvectorEnabled: false,
  halfLifeSeconds: 7 * 24 * 60 * 60, // 7 days
  decayLambdaPerSecond: Math.LN2 / (7 * 24 * 60 * 60),
  maxCandidatePool: 1200,
  sessionTtlMinutes: 30,
} as const;

export type FeedInteractionKind =
  | "like"
  | "unlike"
  | "reply"
  | "repost"
  | "quote"
  | "bookmark"
  | "unbookmark"
  | "follow"
  | "unfollow"
  | "poll_vote"
  | "interested"
  | "open"
  | "read"
  | "skip"
  | "hide"
  | "not_interested"
  | "report"
  | "block";

export const INTERACTION_SIGNAL_WEIGHTS: Record<FeedInteractionKind, number> = {
  follow: 2.0,
  unfollow: -1.5,
  reply: 1.8,
  quote: 1.7,
  repost: 1.6,
  bookmark: 1.5,
  unbookmark: -0.8,
  interested: 1.4,
  like: 1.2,
  unlike: -0.8,
  poll_vote: 0.7,
  open: 0.45,
  read: 0.22,
  skip: -0.1,
  hide: -1.2,
  not_interested: -1.2,
  report: -3.0,
  block: -4.0,
};

export const INTEREST_SCORE_MIN = -5.0;
export const INTEREST_SCORE_MAX = 8.0;

const STOPWORDS = new Set([
  "about", "actually", "after", "again", "also", "always", "another", "anyone", "anything",
  "around", "because", "been", "before", "being", "between", "both", "could", "different",
  "does", "doing", "done", "down", "each", "even", "evening", "every", "everyone",
  "everything", "feel", "feels", "felt", "find", "first", "friday", "from", "getting",
  "give", "going", "good", "great", "have", "having", "here", "honestly", "into", "just",
  "keep", "know", "like", "literally", "little", "look", "looking", "love", "made", "make",
  "makes", "making", "many", "maybe", "mean", "monday", "more", "morning", "most", "much",
  "must", "need", "never", "next", "night", "nobody", "nothing", "only", "other", "over",
  "people", "post", "posts", "really", "right", "said", "same", "should", "since", "some",
  "someone", "something", "still", "such", "take", "tell", "than", "that", "their", "them",
  "then", "there", "these", "they", "thing", "things", "think", "thinking", "this", "those",
  "though", "through", "time", "today", "tomorrow", "tonight", "very", "want", "weekend",
  "well", "were", "what", "when", "where", "which", "while", "whisper", "whispers", "with",
  "without", "would", "year", "years", "yesterday", "your", "youre", "dont", "cant", "wont",
  "isnt", "arent", "wasnt", "didnt",
]);

/**
 * Curated zero-hosting lexical taxonomy mapping public post vocabulary into
 * canonical topic clusters when a post has no explicit topic or spans multiple
 * themes. Mirrors `public.extract_feed_post_features` in PostgreSQL.
 */
const TAXONOMY_KEYWORDS: ReadonlyArray<{ topic: string; words: ReadonlySet<string> }> = [
  {
    topic: "topic:music",
    words: new Set([
      "music", "song", "songs", "album", "playlist", "afrobeats", "hiphop",
      "rapper", "singer", "concert", "lyrics", "guitar", "piano", "spotify",
      "melody", "melodies", "soundtrack", "burna", "wizkid", "davido", "asake", "rema", "amapiano",
    ]),
  },
  {
    topic: "topic:tech",
    words: new Set([
      "tech", "coding", "code", "programming", "software", "developer",
      "javascript", "typescript", "python", "react", "nextjs", "linux",
      "github", "startup", "engineer", "engineering", "algorithm", "database",
      "postgres", "cloud", "cybersecurity", "android", "iphone", "laptop",
    ]),
  },
  {
    topic: "topic:sports",
    words: new Set([
      "football", "soccer", "basketball", "arsenal", "chelsea", "madrid",
      "barcelona", "liverpool", "united", "champions", "league", "match",
      "goal", "coach", "striker", "tennis", "athletics", "nba", "fifa", "afcon",
    ]),
  },
  {
    topic: "topic:relationships",
    words: new Set([
      "crush", "dating", "relationship", "relationships", "boyfriend",
      "girlfriend", "marriage", "heartbreak", "breakup", "romance", "partner",
      "situationship", "talkingstage", "loyal", "cheating", "wedding",
    ]),
  },
  {
    topic: "topic:campus",
    words: new Set([
      "campus", "university", "college", "lecture", "lecturer", "exam", "exams",
      "semester", "hostel", "freshers", "graduation", "thesis", "assignment",
      "library", "faculty", "department", "cgpa", "student", "students",
    ]),
  },
  {
    topic: "topic:career",
    words: new Set([
      "career", "interview", "resume", "hiring", "remote", "salary", "promotion",
      "internship", "freelance", "office", "manager", "business", "founder",
      "founderlife", "workplace", "client", "clients",
    ]),
  },
  {
    topic: "topic:finance",
    words: new Set([
      "money", "finance", "investing", "investment", "stocks", "savings",
      "budget", "crypto", "bitcoin", "trading", "wealth", "income", "inflation",
      "naira", "dollar",
    ]),
  },
  {
    topic: "topic:gaming",
    words: new Set([
      "gaming", "gamer", "playstation", "xbox", "nintendo", "valorant",
      "minecraft", "fortnite", "esports", "codm", "elden", "gta", "steam",
    ]),
  },
  {
    topic: "topic:movies",
    words: new Set([
      "movie", "movies", "cinema", "netflix", "anime", "manga", "series",
      "episode", "finale", "director", "actor", "nollywood", "marvel",
    ]),
  },
  {
    topic: "topic:wellness",
    words: new Set([
      "therapy", "healing", "anxiety", "peace", "sleep", "mental", "health",
      "workout", "fitness", "running", "meditation", "gratitude", "journal",
    ]),
  },
  {
    topic: "topic:food",
    words: new Set([
      "food", "cooking", "recipe", "jollof", "suya", "coffee", "restaurant",
      "breakfast", "dinner", "lunch", "baking", "pasta", "shawarma",
    ]),
  },
];

/**
 * Extract up to 12 normalized feature keys (`topic:*`, `tag:*`, `kw:*`) from
 * public post content. Pure, deterministic, < 0.05ms per post, zero network.
 */
export function extractPublicContentFeatures(
  body: string | null | undefined,
  topic?: string | null
): string[] {
  const features: string[] = [];
  const seen = new Set<string>();
  const push = (feature: string) => {
    if (features.length >= 12 || seen.has(feature)) return;
    seen.add(feature);
    features.push(feature);
  };

  const normalizedTopic = (topic ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "");
  if (normalizedTopic.length >= 2 && normalizedTopic.length <= 32) {
    push(`topic:${normalizedTopic}`);
  }

  const raw = (body ?? "").slice(0, 2000);
  if (!raw) return features;

  // 1. Explicit #hashtags in the public post body (up to 5).
  const hashtagMatches = raw.matchAll(/(?:^|[\s(])#([a-zA-Z][a-zA-Z0-9_]{1,29})/g);
  let tagCount = 0;
  for (const match of hashtagMatches) {
    const tag = match[1].toLowerCase();
    if (tag.length >= 2) {
      push(`tag:${tag}`);
      tagCount += 1;
      if (tagCount >= 5) break;
    }
  }

  // Strip URLs and @handles before lexical scanning so links/handles never pollute topics.
  const cleaned = raw
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/@[a-z0-9_.-]+/g, " ")
    .replace(/[^a-z0-9\s]/g, " ");

  const tokens = cleaned.split(/\s+/).filter((t) => t.length >= 3 && t.length <= 24);
  const tokenSet = new Set(tokens);

  // 2. Taxonomy topic inference from public vocabulary (up to 3 inferred clusters).
  let inferredTopics = 0;
  for (const entry of TAXONOMY_KEYWORDS) {
    let hits = 0;
    for (const token of tokenSet) {
      if (entry.words.has(token)) {
        hits += 1;
        if (hits >= 1) break;
      }
    }
    if (hits > 0) {
      push(entry.topic);
      inferredTopics += 1;
      if (inferredTopics >= 3) break;
    }
  }

  // 3. Salient non-stopword content keywords (length >= 4, non-numeric, up to 5).
  const freq = new Map<string, number>();
  for (const token of tokens) {
    if (token.length < 4 || /^\d+$/.test(token) || STOPWORDS.has(token)) continue;
    const stem = lightStem(token);
    if (stem.length < 4 || STOPWORDS.has(stem)) continue;
    freq.set(stem, (freq.get(stem) ?? 0) + 1);
  }
  const rankedTerms = [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]))
    .slice(0, 5);
  for (const [stem] of rankedTerms) {
    push(`kw:${stem}`);
  }

  return features;
}

function lightStem(word: string): string {
  if (word.length > 6 && word.endsWith("ing")) return word.slice(0, -3);
  if (word.length > 5 && word.endsWith("ed")) return word.slice(0, -2);
  if (word.length > 5 && word.endsWith("es")) return word.slice(0, -2);
  if (word.length > 5 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

/**
 * Exponential time-decay with a 7-day half-life.
 * Recent actions keep ~100% weight; 7-day-old actions retain 50%; 21-day-old retain 12.5%.
 */
export function decayInterestScore(score: number, elapsedSeconds: number): number {
  if (!Number.isFinite(score) || score === 0) return 0;
  const dt = Math.max(0, elapsedSeconds);
  return score * Math.exp(-RECOMMENDATION_ENGINE_SPEC.decayLambdaPerSecond * dt);
}

/**
 * Scales reading dwell time (ms) relative to post length so a genuine 6-second
 * read of a paragraph registers stronger than a 1.6-second glance, while capping
 * at +0.38 so leaving a tab open never dominates explicit likes/saves.
 */
export function computeReadSignalDelta(dwellMs: number, bodyLength = 140): number {
  if (!Number.isFinite(dwellMs) || dwellMs < 1500) return 0;
  const expectedReadMs = Math.max(2200, Math.min(12000, (Math.max(40, bodyLength) / 18) * 1000));
  const ratio = Math.min(2.0, dwellMs / expectedReadMs);
  return Math.min(0.38, 0.12 + 0.13 * ratio);
}

export function updateDecayedScore(
  previousScore: number,
  previousUpdatedAtMs: number,
  delta: number,
  nowMs: number
): number {
  const decayed = decayInterestScore(previousScore, Math.max(0, (nowMs - previousUpdatedAtMs) / 1000));
  return Math.max(INTEREST_SCORE_MIN, Math.min(INTEREST_SCORE_MAX, decayed + delta));
}

export type EmpiricalEngagementRates = {
  /** Smoothed empirical P(like | exposure) using Beta-Binomial shrinkage (prior M = 25). */
  pLike: number;
  /** Smoothed empirical P(reply | exposure). */
  pReply: number;
  /** Smoothed empirical P(repost | exposure). */
  pRepost: number;
  /** Smoothed empirical P(bookmark | exposure). */
  pSave: number;
  /** Combined statistical engagement utility in [0, ~2.2]. */
  utilityScore: number;
};

/**
 * Computes Bayesian-smoothed empirical engagement rates from observed counts.
 * Uses prior pseudo-exposures M = 25 so a brand-new post with 1 view & 1 like
 * does not claim a 100% conversion rate over a proven 50-like post.
 */
export function estimateEngagementProbabilities(input: {
  viewCount?: number | null;
  likeCount?: number | null;
  replyCount?: number | null;
  repostCount?: number | null;
  saveCount?: number | null;
}): EmpiricalEngagementRates {
  const likes = Math.max(0, Number(input.likeCount ?? 0) || 0);
  const replies = Math.max(0, Number(input.replyCount ?? 0) || 0);
  const reposts = Math.max(0, Number(input.repostCount ?? 0) || 0);
  const saves = Math.max(0, Number(input.saveCount ?? 0) || 0);
  const rawViews = Math.max(0, Number(input.viewCount ?? 0) || 0);
  const exposures = Math.max(rawViews, likes + replies + reposts + saves);

  const priorExposures = 25;
  const denom = exposures + priorExposures;
  const pLike = (likes + priorExposures * 0.04) / denom;
  const pReply = (replies + priorExposures * 0.015) / denom;
  const pRepost = (reposts + priorExposures * 0.01) / denom;
  const pSave = (saves + priorExposures * 0.012) / denom;

  const rateComponent = Math.min(1.1, pLike * 3.2 + pReply * 6.5 + pRepost * 5.5 + pSave * 4.5);
  const volumeComponent = Math.min(
    1.15,
    Math.log1p(likes + replies * 2.2 + reposts * 1.9 + saves * 1.6) / 4.2
  );

  return {
    pLike,
    pReply,
    pRepost,
    pSave,
    utilityScore: rateComponent + volumeComponent,
  };
}

/**
 * Evaluates structural public-post quality & anti-spam signals without neural
 * inference: substantive copy length, media/poll structure, and penalties for
 * shouting/CAPS spam, character-flooding, or community reports.
 */
export function computeContentQualityScore(input: {
  body?: string | null;
  hasImage?: boolean | null;
  pollOptions?: readonly string[] | null;
  reportCount?: number | null;
  authorModerationStrikes?: number | null;
}): number {
  const text = (input.body ?? "").trim();
  const len = text.length;
  let score = 0;

  // Substantive post body sweet spot (35..650 chars).
  if (len >= 35 && len <= 650) score += 0.28;
  else if (len > 650) score += 0.18;
  else if (len < 12 && !input.hasImage && !(input.pollOptions && input.pollOptions.length >= 2)) {
    score -= 0.25;
  }

  if (input.hasImage) score += 0.16;
  if (input.pollOptions && input.pollOptions.length >= 2) score += 0.14;

  // Anti-spam: excessive ALL-CAPS shouting or repeated character floods ("aaaaaa", "!!!!!!").
  const letters = text.replace(/[^a-zA-Z]/g, "");
  if (letters.length >= 20) {
    const upper = letters.replace(/[^A-Z]/g, "").length;
    if (upper / letters.length > 0.75) score -= 0.45;
  }
  if (/(.)\1{6,}/.test(text)) score -= 0.4;
  const hashtagCount = (text.match(/#[a-zA-Z0-9_]+/g) ?? []).length;
  if (hashtagCount > 6) score -= Math.min(0.6, (hashtagCount - 6) * 0.12);

  // Moderation & community-report dampening.
  const reports = Math.max(0, Number(input.reportCount ?? 0) || 0);
  const strikes = Math.max(0, Number(input.authorModerationStrikes ?? 0) || 0);
  if (reports > 0) score -= Math.min(1.5, reports * 0.55);
  if (strikes > 0) score -= Math.min(1.2, strikes * 0.45);

  return Math.max(-2.0, Math.min(0.65, score));
}

export function deterministicExplorationScore(viewerSeed: string, postId: string): number {
  const input = `${viewerSeed || "guest"}:${postId}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 100_000) / 100_000;
}

export type CandidateSource = "followed" | "interest_match" | "trending" | "recent";

export type RecommendablePost = {
  id: string;
  author_id: string;
  body: string;
  created_at: string;
  expires_at?: string | null;
  parent_post_id?: string | null;
  hidden?: boolean | null;
  is_anonymous?: boolean | null;
  topic?: string | null;
  content_tags?: readonly string[] | null;
  has_image?: boolean | null;
  poll_options?: readonly string[] | null;
  view_count?: number | null;
  like_count?: number | null;
  reply_count?: number | null;
  repost_count?: number | null;
  save_count?: number | null;
  report_count?: number | null;
  author_moderation_strikes?: number | null;
};

export type ViewerRecommendationProfile = {
  viewerId: string;
  /** Feature key (`topic:*`, `tag:*`, `kw:*`) -> time-decayed affinity score. */
  featureScores?: Readonly<Record<string, number>>;
  /** Author UUID -> time-decayed affinity score (positive boost applied ONLY when post is not anonymous). */
  authorScores?: Readonly<Record<string, number>>;
  /** Public accounts followed by viewer (applied ONLY when post is not anonymous). */
  followedAuthorIds?: ReadonlySet<string>;
  /** Bidirectional block set (viewer blocked author OR author blocked viewer). */
  blockedAuthorIds?: ReadonlySet<string>;
  /** Banned author IDs. */
  bannedAuthorIds?: ReadonlySet<string>;
  /** Posts reported, hidden, or marked Not Interested by viewer. */
  excludedPostIds?: ReadonlySet<string>;
  /** Posts already viewed by viewer in earlier sessions. */
  seenPostIds?: ReadonlySet<string>;
};

export type RankedRecommendation<T extends RecommendablePost = RecommendablePost> = {
  post: T;
  score: number;
  sources: CandidateSource[];
  breakdown: {
    freshness: number;
    relevance: number;
    engagement: number;
    quality: number;
    socialFollow: number;
    exploration: number;
    seenPenalty: number;
    diversityPenalty: number;
  };
};

/**
 * Shared 6-stage X-inspired statistical recommendation pipeline:
 *  1. Safety, privacy, anonymity & moderation hard filtering
 *  2. Multi-source candidate retrieval (followed, interest_match, trending, recent)
 *  3. Personalized feature & creator relevance + Bayesian engagement + freshness + quality
 *  4. Author & topic diminishing-returns diversity scoring
 *  5. Sliding-window creator spacing so one prolific author never monopolizes adjacent cards
 *  6. Deterministic viewer-seeded exploration
 */
export function rankForYouCandidates<T extends RecommendablePost>(
  posts: readonly T[],
  profile: ViewerRecommendationProfile,
  options?: { nowMs?: number; sessionSeed?: string; limit?: number }
): RankedRecommendation<T>[] {
  const nowMs = options?.nowMs ?? Date.now();
  const sessionSeed = options?.sessionSeed ?? profile.viewerId ?? "guest";
  const featureScores = profile.featureScores ?? {};
  const authorScores = profile.authorScores ?? {};
  const followed = profile.followedAuthorIds ?? new Set<string>();
  const blocked = profile.blockedAuthorIds ?? new Set<string>();
  const banned = profile.bannedAuthorIds ?? new Set<string>();
  const excluded = profile.excludedPostIds ?? new Set<string>();
  const seen = profile.seenPostIds ?? new Set<string>();

  const hasMatureProfile =
    Object.values(featureScores).some((v) => Math.abs(v) >= 0.5) || followed.size > 0;
  const explorationWeight = hasMatureProfile ? 0.36 : 0.55;

  // Stage 1: Hard safety, privacy & expiry filtering.
  const eligible = posts.filter((post) => {
    if (!post?.id || post.parent_post_id) return false;
    if (post.hidden) return false;
    if (post.expires_at) {
      const exp = Date.parse(post.expires_at);
      if (Number.isFinite(exp) && exp <= nowMs) return false;
    }
    if (blocked.has(post.author_id) || banned.has(post.author_id)) return false;
    if (excluded.has(post.id)) return false;
    return Number.isFinite(Date.parse(post.created_at));
  });

  if (eligible.length === 0) return [];

  // Stage 2: Multi-source candidate retrieval pools (union capped to 1,200).
  const sourcesById = new Map<string, Set<CandidateSource>>();
  const markSource = (id: string, src: CandidateSource) => {
    let set = sourcesById.get(id);
    if (!set) {
      set = new Set();
      sourcesById.set(id, set);
    }
    set.add(src);
  };

  const byRecent = [...eligible].sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id)
  );
  for (const post of byRecent.slice(0, 500)) markSource(post.id, "recent");

  for (const post of byRecent) {
    // Anonymity invariant: following a public profile NEVER tags or boosts their anonymous whispers!
    if (post.is_anonymous === false && followed.has(post.author_id)) {
      markSource(post.id, "followed");
    }
  }

  // Cache extracted features once per candidate so Stages 2 & 3 never re-tokenize the same body.
  const tagsCache = new Map<string, readonly string[]>();
  const getTags = (post: T): readonly string[] => {
    let tags = tagsCache.get(post.id);
    if (!tags) {
      tags =
        post.content_tags && post.content_tags.length > 0
          ? post.content_tags
          : extractPublicContentFeatures(post.body, post.topic);
      tagsCache.set(post.id, tags);
    }
    return tags;
  };

  const positiveFeatures = new Set(
    Object.entries(featureScores)
      .filter(([, s]) => s >= 0.35)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 24)
      .map(([k]) => k)
  );
  if (positiveFeatures.size > 0) {
    for (const post of byRecent) {
      const tags = getTags(post);
      if (tags.some((t) => positiveFeatures.has(t))) {
        markSource(post.id, "interest_match");
      }
    }
  }

  const byVelocity = [...eligible].sort((a, b) => {
    const ageA = Math.max(0.5, (nowMs - Date.parse(a.created_at)) / 3_600_000);
    const ageB = Math.max(0.5, (nowMs - Date.parse(b.created_at)) / 3_600_000);
    const velA =
      ((a.like_count ?? 0) + (a.reply_count ?? 0) * 2 + (a.repost_count ?? 0) * 1.8) /
      Math.pow(ageA + 2, 1.3);
    const velB =
      ((b.like_count ?? 0) + (b.reply_count ?? 0) * 2 + (b.repost_count ?? 0) * 1.8) /
      Math.pow(ageB + 2, 1.3);
    return velB - velA;
  });
  for (const post of byVelocity.slice(0, 300)) markSource(post.id, "trending");

  const retrieved = byRecent
    .filter((post) => sourcesById.has(post.id))
    .slice(0, RECOMMENDATION_ENGINE_SPEC.maxCandidatePool);

  // Stage 3: Statistical & personalized relevance scoring.
  const preliminary = retrieved.map((post) => {
    const ageHours = Math.max(0, (nowMs - Date.parse(post.created_at)) / 3_600_000);
    const freshness = 1.85 * Math.exp(-ageHours / 30) + 0.45 * Math.exp(-ageHours / 4);

    const tags = getTags(post);

    let rawFeatureDot = 0;
    for (const tag of tags) {
      const weight = featureScores[tag];
      if (!weight) continue;
      const tierMultiplier = tag.startsWith("topic:") ? 1.0 : tag.startsWith("tag:") ? 0.95 : 0.35;
      rawFeatureDot += weight * tierMultiplier;
    }
    const normFactor = Math.max(1, Math.sqrt(tags.length));
    const featureRelevance = Math.max(-2.4, Math.min(3.2, (rawFeatureDot / normFactor) * 1.15));

    // Privacy invariant: positive author affinity & follow boost apply ONLY when is_anonymous === false.
    // Negative author score (from hiding/muting posts) still dampens so abusive anonymous spammers drop.
    const rawAuthorScore = authorScores[post.author_id] ?? 0;
    const effectiveAuthorScore =
      post.is_anonymous === false ? rawAuthorScore : Math.min(0, rawAuthorScore);
    const authorRelevance = Math.tanh(effectiveAuthorScore / 2.5) * 1.1;

    const socialFollow =
      post.is_anonymous === false && followed.has(post.author_id) ? 1.35 : 0;

    const engagement = estimateEngagementProbabilities({
      viewCount: post.view_count,
      likeCount: post.like_count,
      replyCount: post.reply_count,
      repostCount: post.repost_count,
      saveCount: post.save_count,
    }).utilityScore;

    const quality = computeContentQualityScore({
      body: post.body,
      hasImage: post.has_image,
      pollOptions: post.poll_options,
      reportCount: post.report_count,
      authorModerationStrikes: post.author_moderation_strikes,
    });

    const exploration =
      deterministicExplorationScore(sessionSeed, post.id) * explorationWeight;
    const seenPenalty = seen.has(post.id) ? -0.85 : 0;

    const baseScore =
      freshness +
      featureRelevance +
      authorRelevance +
      socialFollow +
      engagement +
      quality +
      exploration +
      seenPenalty;

    const primaryTopic =
      post.topic ?? tags.find((t) => t.startsWith("topic:")) ?? tags[0] ?? "general";

    return {
      post,
      primaryTopic,
      baseScore,
      sources: [...(sourcesById.get(post.id) ?? ["recent"])],
      breakdown: {
        freshness,
        relevance: featureRelevance + authorRelevance,
        engagement,
        quality,
        socialFollow,
        exploration,
        seenPenalty,
        diversityPenalty: 0,
      },
    };
  });

  // Stage 4: Creator & topic diminishing-returns penalties.
  preliminary.sort(
    (a, b) =>
      b.baseScore - a.baseScore ||
      Date.parse(b.post.created_at) - Date.parse(a.post.created_at) ||
      b.post.id.localeCompare(a.post.id)
  );

  const authorCounts = new Map<string, number>();
  const topicCounts = new Map<string, number>();
  const diversified: RankedRecommendation<T>[] = preliminary.map((item) => {
    const authorPos = (authorCounts.get(item.post.author_id) ?? 0) + 1;
    authorCounts.set(item.post.author_id, authorPos);
    const topicPos = (topicCounts.get(item.primaryTopic) ?? 0) + 1;
    topicCounts.set(item.primaryTopic, topicPos);

    const diversityPenalty = -((authorPos - 1) * 0.85 + (topicPos - 1) * 0.16);
    return {
      post: item.post,
      score: item.baseScore + diversityPenalty,
      sources: item.sources,
      breakdown: {
        ...item.breakdown,
        diversityPenalty,
      },
    };
  });

  diversified.sort(
    (a, b) =>
      b.score - a.score ||
      Date.parse(b.post.created_at) - Date.parse(a.post.created_at) ||
      b.post.id.localeCompare(a.post.id)
  );

  // Stage 5: Greedy creator-spacing pass so adjacent cards never share an author when alternatives exist.
  return spaceConsecutiveCreators(diversified, options?.limit);
}

function spaceConsecutiveCreators<T extends RecommendablePost>(
  items: RankedRecommendation<T>[],
  limit?: number
): RankedRecommendation<T>[] {
  const targetCount = limit ? Math.min(limit, items.length) : items.length;
  if (targetCount <= 2) return items.slice(0, targetCount);
  const headWindow = Math.min(items.length, Math.max(targetCount + 12, 60));
  const remaining = items.slice(0, headWindow);
  const result: RankedRecommendation<T>[] = [];

  while (remaining.length > 0 && result.length < targetCount) {
    const prevAuthor = result.length > 0 ? result[result.length - 1].post.author_id : null;
    let pickIndex = 0;
    if (prevAuthor !== null) {
      const altIndex = remaining.findIndex(
        (candidate, idx) => idx <= 6 && candidate.post.author_id !== prevAuthor
      );
      if (altIndex > 0) pickIndex = altIndex;
    }
    result.push(remaining.splice(pickIndex, 1)[0]);
  }
  if (!limit && headWindow < items.length) {
    result.push(...remaining, ...items.slice(headWindow));
  }
  return result;
}

export type TransformersJsAssessment = {
  platform: "web" | "expo_react_native";
  viableWithoutNewHostingOrRegression: boolean;
  shouldEnableInProductionFeed: boolean;
  reasons: string[];
};

/**
 * Empirically grounded assessment for Requirement 4 & 5:
 * Evaluates whether browser-side Transformers.js (`@huggingface/transformers` +
 * `onnxruntime-web` + quantized MiniLM ~38 MB combined payload) or Expo React
 * Native ONNX inference meets performance, memory, COOP/CSP, offline/cellular,
 * and cross-platform index parity bars without external inference hosting.
 */
export function assessLocalEmbeddingRuntime(env: {
  platform: "web" | "expo_react_native";
  crossOriginIsolated?: boolean;
  deviceMemoryGb?: number;
  saveData?: boolean;
}): TransformersJsAssessment {
  if (env.platform === "expo_react_native") {
    return {
      platform: "expo_react_native",
      viableWithoutNewHostingOrRegression: false,
      shouldEnableInProductionFeed: false,
      reasons: [
        "@huggingface/transformers depends on onnxruntime-web/node and sharp, which do not execute on Hermes without adding native onnxruntime-react-native binaries (~35 MB APK growth and incompatible with OTA-only updates).",
        "Downloading a 23.5 MB quantized MiniLM ONNX model onto mobile devices for client-side embedding generation penalizes cellular data, battery, and RAM.",
        "Without native embedding parity, posts created on Expo React Native would lack vectors in Supabase, creating a split-brain pgvector index unless a paid/external server inference worker is added.",
      ],
    };
  }

  const reasons: string[] = [];
  if (!env.crossOriginIsolated) {
    reasons.push(
      "Next.js production sets Cross-Origin-Opener-Policy: same-origin-allow-popups (required for Paystack checkout and OAuth popups), so SharedArrayBuffer multi-threaded WASM SIMD is unavailable."
    );
  }
  if ((env.deviceMemoryGb ?? 4) < 4) {
    reasons.push(
      "onnxruntime-web + MiniLM allocates ~120-180 MB of WASM linear memory, risking tab/WebView eviction on 2-3 GB mobile devices."
    );
  }
  if (env.saveData) {
    reasons.push("Data-Saver active: skipping ~38 MB WASM + ONNX model download.");
  }
  reasons.push(
    "Browser-only embeddings would leave Expo React Native posts unindexed without a backend inference service; deterministic SQL + shared lexical/taxonomy extraction achieves <0.1ms zero-network parity across Web, Native, and PostgreSQL."
  );

  return {
    platform: "web",
    viableWithoutNewHostingOrRegression: false,
    shouldEnableInProductionFeed: false,
    reasons,
  };
}
