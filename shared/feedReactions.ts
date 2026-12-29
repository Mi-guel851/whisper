/**
 * REACTIONS ON PUBLIC WHISPERS — the shared vocabulary.
 *
 * X offers one button (a heart). Facebook offers six, and the picker always
 * looks the same. Whisper's public feed shipped only the heart, which on a feed
 * whose whole point is *how a whisper made you feel* was the one place the
 * vocabulary was smaller than the content: "this made me cry" and "this made me
 * laugh" both arrived as the same private red heart.
 *
 * WHAT IS ON SCREEN (revised 2026-12-29, per product direction)
 *
 *   The hold-to-react tray, exactly as Facebook's reads: the same five kinds in
 *   the same fixed order, every time. What is NOT on screen is a public tally
 *   strip — no "❤️ 12 😂 4" line under the whisper. The number beside the
 *   reaction is the one the row already had (how many people reacted), and the
 *   distinct kinds stay private to the person who chose them.
 *
 *   That is a deliberate reversal of the first cut of this feature, and it is
 *   cheaper as well as calmer: no aggregate read, no second network round trip,
 *   and one less thing competing with the whisper itself.
 *
 * WHY REACTIONS DO NOT WEAKEN ANONYMITY
 *
 *   - A reaction is stored on the same row as the old like (`public_feed_likes`,
 *     `reaction` column), keyed by (post_id, user_id). The privacy surface is
 *     byte-for-byte the one a heart already had, and the feed never renders who
 *     reacted to anything.
 *   - Nothing here touches `messages`, `anonymous_hint_metadata` or sender
 *     identity. The recommendation engine's rule stands: affinity and follows
 *     never apply to `is_anonymous` posts, and a reaction is not affinity.
 *   - A reaction authorises nothing. It is not a follow, a friend request, a
 *     hint, or a coin. It cannot be converted into an identity later.
 *
 * WHY FIVE AND NOT SIX
 *
 *   Heart, laugh, surprise, sad, fire — each maps to a distinct reason a whisper
 *   lands, and none is a synonym for the heart. Facebook's angry face is its most
 *   abused reaction; on a feed where the author has no name to defend it would be
 *   a one-tap way to hurt a stranger, so it is deliberately absent.
 *
 * This module is pure data and pure functions so both apps import the same
 * vocabulary — the same reason `shared/chatExpiry.ts` is shared.
 */

/** The tray's contents, in the order it always draws them. */
export const FEED_REACTIONS = [
  { kind: "like", emoji: "❤️", label: "Love" },
  { kind: "funny", emoji: "😂", label: "Funny" },
  { kind: "wow", emoji: "😮", label: "Wow" },
  { kind: "sad", emoji: "😢", label: "Sad" },
  { kind: "fire", emoji: "🔥", label: "Fire" },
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

/** A row as it comes back from the table. */
export type ReactionRow = { post_id?: string; reaction?: string | null };

/**
 * What a tap on the current reaction means: pressing the reaction you already
 * gave takes it back, pressing a different one changes it. Returned as the
 * desired state so the caller never has to special-case the second press.
 */
export function nextReaction(current: FeedReaction | null | undefined, pressed: FeedReaction): FeedReaction | null {
  return current === pressed ? null : pressed;
}
