"use client";

import { memo } from "react";
import { compactCount } from "@/lib/feed";
import {
  FEED_REACTIONS,
  shouldShowReactionSummary,
  type ReactionTally,
} from "@/shared/feedReactions";

/**
 * The Facebook-style tally under a whisper: "❤️ 12  😂 4  😢 2".
 *
 * This is the one piece of social proof reactions add for free, and it is
 * aggregate-only by construction — the component is handed counts and has no
 * way to ask who. It renders nothing at all when it would only repeat the heart
 * counter (see `shouldShowReactionSummary`), because a strip that echoes the
 * number underneath it is noise, and noise is what made the old feed feel like a
 * form.
 *
 * The order is already "biggest bucket first, ties in vocabulary order" from
 * `summariseReactions`, so the strip does not reshuffle when two counts cross.
 */

type FeedReactionSummaryProps = {
  tallies: readonly ReactionTally[];
  /** The reader's own reaction, ringed so they can find themselves in the crowd. */
  mine?: string | null;
};

function FeedReactionSummaryBase({ tallies, mine }: FeedReactionSummaryProps) {
  if (!shouldShowReactionSummary(tallies)) return null;

  return (
    <div className="feed-reaction-summary" aria-label="Reactions to this whisper">
      {tallies.map((tally) => {
        const meta = FEED_REACTIONS.find((reaction) => reaction.kind === tally.kind);
        if (!meta || tally.count <= 0) return null;
        return (
          <span
            key={tally.kind}
            className={`feed-reaction-chip ${mine === tally.kind ? "is-mine" : ""}`}
            title={`${tally.count} ${meta.label.toLowerCase()}`}
          >
            <span aria-hidden="true" className="feed-reaction-chip-emoji">{meta.emoji}</span>
            <span className="tabular-nums">{compactCount(tally.count)}</span>
          </span>
        );
      })}
    </div>
  );
}

export const FeedReactionSummary = memo(FeedReactionSummaryBase);
export default FeedReactionSummary;
