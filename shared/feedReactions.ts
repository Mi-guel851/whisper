/**
 * REACTIONS ON PUBLIC WHISPERS — the shared vocabulary.
 *
 * X offers one button (a heart). Facebook offers five. Whisper shipped only the
 * heart, which on a feed whose whole point is *how a whisper made you feel* is
 * the one place the vocabulary was smaller than the content: "this made me cry"
 * and "this made me laugh" both arrived as the same private red heart.
 *
 * WHY REACTIONS DO NOT WEAKEN ANONYMITY
 *
 *   - A reaction is stored on the same row as the old like (`public_feed_likes`,
 *     `reaction` column), keyed by (post_id, user_id). The privacy surface is
 *     byte-for-byte the one a heart already had — the reader can see aggregate
 *     numbers, never a list of who reacted, and the author is never told
 *     anything about who reacted beyond a count.
 *   - Nothing here touches `messages`, `anonymous_hint_metadata` or sender
 *     identity. The recommendation engine's rule stands: affinity and follows
 *     never apply to `is_anonymous` posts, and a reaction is not affinity.
 *   - A reaction authorises nothing. It is not a follow, a friend request, a
 *     hint, or a coin. It cannot be converted into an identity later.
 *
 * WHY FIVE AND NOT SIX
 *
 *   The set is chosen to be *distinguishable at a glance on a small screen*:
 *   heart, laugh, surprise, sad, fire. Each one maps to a distinct reason a
 *   whisper lands, and none is a synonym for the heart. "Angry" is deliberately
 *   absent: Facebook's angry face is its most abused reaction and on an
 *   anonymous feed it becomes a one-tap way to hurt a stranger with no name.
 *
 * This module is pure data and pure functions so both apps import the same
 * vocabulary — the same reason `shared/chatExpiry.ts` is shared.
 */

export const FEED_REACTIONS = [
  { kind: "like", emoji: "❤️", label: "Love", verb: "loved" },
  { kind: "funny", emoji: "😂", label: "Funny", verb: "laughed at" },
  { kind: "wow", emoji: "😮", label: "Wow", verb: "was surprised by" },
  { kind: "sad", emoji: "😢", label: "Sad", verb: "felt this" },
  { kind: "fire", emoji: "🔥", label: "Fire", verb: "called fire" },
] as const;

export type FeedReaction = (typeof FEED_REACTIONS)[number]["kind"];

export const FEED_REACTION_KINDS: readonly FeedReaction[] = FEED_REACTIONS.map((reaction) => reaction.kind);

/** The reaction a plain tap gives. It is also the column default, so a client
 *  that predates this feature keeps writing valid rows. */
export const DEFAULT_REACTION: FeedReaction = "like";

const LOOKUP = new Map(FEED_REACTIONS.map((reaction) => [reaction.kind, reaction]));

export function isFeedReaction(value: unknown): value is FeedReaction {
  return typeof value === "string" && LOOKUP.has(value as FeedReaction);
}

export function reactionMeta(kind: string | null | undefined) {
  return isFeedReaction(kind) ? LOOKUP.get(kind)! : undefined;
}

export function reactionEmoji(kind: string | null | undefined): string {
  return reactionMeta(kind)?.emoji ?? FEED_REACTIONS[0].emoji;
}

export function reactionLabel(kind: string | null | undefined): string {
  return reactionMeta(kind)?.label ?? FEED_REACTIONS[0].label;
}

/** One row of a post's public tally. Aggregate only — never a user id. */
export type ReactionTally = { kind: FeedReaction; count: number };

/** A row as it comes back from the table or the summary RPC. */
export type ReactionRow = { post_id?: string; reaction?: string | null };

const ORDER = new Map(FEED_REACTIONS.map((reaction, index) => [reaction.kind, index]));

/**
 * Collapse rows (or pre-grouped `{reaction, count}` pairs) into a tally ordered
 * by size, breaking ties in the vocabulary's own order so the strip does not
 * reshuffle when two counts are equal.
 *
 * Unknown values are dropped rather than guessed: a reaction added by a future
 * client must not render as a heart here.
 */
export function summariseReactions(rows: readonly (ReactionRow | ReactionTally)[]): ReactionTally[] {
  const counts = new Map<FeedReaction, number>();
  for (const row of rows) {
    const kind = (row as ReactionRow).reaction ?? (row as ReactionTally).kind;
    if (!isFeedReaction(kind)) continue;
    const explicit = (row as ReactionTally).count;
    const step = typeof explicit === "number" ? explicit : 1;
    if (!Number.isFinite(step) || step <= 0) continue;
    counts.set(kind, (counts.get(kind) ?? 0) + step);
  }
  return [...counts.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count || (ORDER.get(a.kind)! - ORDER.get(b.kind)!));
}

/** Total reactions, i.e. what the heart counter shows. */
export function reactionTotal(tallies: readonly ReactionTally[]): number {
  return tallies.reduce((sum, tally) => sum + tally.count, 0);
}

/** How many distinct kinds were used, which is what decides whether the
 *  Facebook-style summary strip earns its row. */
export function reactionVariety(tallies: readonly ReactionTally[]): number {
  return tallies.filter((tally) => tally.count > 0).length;
}

/**
 * The strip is worth a line only when it says something the heart count cannot:
 * either a second kind is in play, or the only kind is not the heart (a post
 * with twelve hearts and nothing else needs no second "❤️ 12").
 */
export function shouldShowReactionSummary(tallies: readonly ReactionTally[]): boolean {
  const variety = reactionVariety(tallies);
  if (variety > 1) return true;
  return variety === 1 && tallies[0].kind !== DEFAULT_REACTION;
}

/**
 * The picker's order. Five fixed buttons laid over a scrolling feed is a row
 * that moves for no reason; keeping the current choice first means the thing
 * you most likely want to press is where your thumb already is.
 */
export function pickerOrder(current: FeedReaction | null | undefined): readonly FeedReaction[] {
  if (!isFeedReaction(current) || current === DEFAULT_REACTION) return FEED_REACTION_KINDS;
  return [current, ...FEED_REACTION_KINDS.filter((kind) => kind !== current)];
}

/**
 * What a tap on the current reaction means: pressing the reaction you already
 * gave takes it back, pressing a different one changes it. Returned as the
 * desired state so the caller never has to special-case the second press.
 */
export function nextReaction(current: FeedReaction | null | undefined, pressed: FeedReaction): FeedReaction | null {
  return current === pressed ? null : pressed;
}
