"use client";
import { showFeedTimestamp } from "@/shared/feedPresentation";

import { memo } from "react";
import { useAnonNames } from "@/lib/anonNames";
import { timeAgo, type FeedPost } from "@/lib/feed";
import VerifiedBadge from "@/components/verification/VerifiedBadge";

/**
 * The embedded post inside a quote, X style: a bordered card with the quoted
 * author's name, timestamp and a clamped excerpt. Tapping it jumps the feed to
 * the original — a quote that can't show its source is a screenshot, not a
 * reference.
 *
 * Three states: the quote when it's loaded, a skeleton while it's being
 * fetched, and an honest "unavailable" plate when the original was deleted or
 * expired. The plate matters — quotes outlive their originals by design, and
 * the card must say so rather than render an empty box.
 */

type FeedQuoteCardProps = {
  /** The quoted row, or null while loading / when gone. */
  quoted: FeedPost | null | undefined;
  onOpen: (postId: string) => void;
};

function FeedQuoteCardBase({ quoted, onOpen }: FeedQuoteCardProps) {
  const nameOf = useAnonNames([quoted?.author_id]);

  if (quoted === undefined) {
    return (
      <div className="feed-quote" aria-busy="true" aria-label="Loading quoted whisper">
        <div className="feed-quote-skeleton" aria-hidden />
      </div>
    );
  }

  if (quoted === null) {
    return (
      <div className="feed-quote is-unavailable">
        <p className="feed-quote-unavailable-text">
          This whisper is unavailable — it was deleted or it expired.
        </p>
      </div>
    );
  }

  const authorName = quoted.is_anonymous === false
    ? quoted.author_display_name?.trim() || quoted.author_username || nameOf(quoted.author_id)
    : nameOf(quoted.author_id);

  return (
    <button type="button" onClick={() => onOpen(quoted.id)} className="feed-quote">
      <span className="feed-quote-head">
        <span className="feed-quote-author truncate">{authorName}</span>
        {/* The quoted post keeps its author's full identity — the mark that
            follows the name on the original follows it into the quote. */}
        {<VerifiedBadge size="compact" userId={quoted.author_id} />}
        <span className="feed-dot shrink-0" aria-hidden>
          ·
        </span>
        <time dateTime={quoted.created_at} className="feed-quote-time shrink-0">
          {showFeedTimestamp(quoted.created_at) ? timeAgo(quoted.created_at) : ""}
        </time>
      </span>
      <span className="feed-quote-body">{quoted.body}</span>
    </button>
  );
}

export const FeedQuoteCard = memo(FeedQuoteCardBase);
export default FeedQuoteCard;
