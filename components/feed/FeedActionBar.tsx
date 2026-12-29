"use client";

import { memo, useCallback, useEffect, useRef, useState } from "react";
import { BarChart3, Bookmark, Heart, MessageCircle, Repeat2, Share2, Sparkles } from "lucide-react";
import { LikeBurstHearts } from "@/components/feed/LikeBurstHearts";
import { FeedReactionPicker } from "@/components/feed/FeedReactionPicker";
import { compactCount, formatCount, formatFullCount } from "@/lib/feed";
import { DEFAULT_REACTION, reactionLabel, reactionMeta, type FeedReaction, type ReactionTally } from "@/shared/feedReactions";

/**
 * The engagement row under a post, laid out the way X lays it out: every
 * control the same kind of unit — icon, then count — in X's own slot order
 * (reply, repost, like, views, bookmark, share), distributed evenly across the
 * full width of the post, so the row reads as one rhythm instead of two
 * groups. Nothing is parked at the far edge and no control is text-only,
 * because a word wedged between icons is the one thing X never does here.
 *
 * Every slot is wired to something real: reply opens the thread and composer,
 * repost opens the repost sheet, like toggles, views opens the analytics
 * sheet, bookmark saves, share shares. A button that looks tappable and does
 * nothing costs more trust than a missing one — so the bookmark slot, the only
 * one whose backend can be absent, hides itself entirely when saves are off
 * rather than drawing a dead icon.
 *
 * Tapping reply is one gesture with one meaning, the same promise X's reply
 * icon makes: take me to the conversation. The card decides what that means
 * concretely (open the thread, and have the composer waiting); this row only
 * reports whether that surface is already up, via `active`, so the icon can
 * wear its open state.
 *
 * Counts sit in `tabular-nums` because they change under realtime updates, and
 * proportional digits make the whole row shuffle sideways when a like lands.
 *
 * The like burst: tapping like on an unliked post throws a fountain of separate
 * blue hearts off the icon. It is decoration on top of the toggle, never the
 * toggle — the count moves in the same frame whether or not the burst plays,
 * and reduced motion skips it silently.
 */

type FeedActionBarProps = {
  replyCount: number;
  repostCount: number;
  likeCount: number;
  viewCount: number;
  liked: boolean;
  reposted: boolean;
  /**
   * Saved state, or null when the saves feature isn't installed — in which
   * case the bookmark slot is absent rather than dead.
   */
  saved: boolean | null;
  /** True while the thread or reply composer this row opens is showing. */
  active?: boolean;
  reducedMotion: boolean;
  onReply: () => void;
  onRepost: () => void;
  onLike: () => void;
  onViews: () => void;
  onBookmark: () => void;
  onShare: () => void;
  onAskAi?: () => void;
  /**
   * The viewer's current reaction, or null. `undefined` means reactions are not
   * installed in this database, and the row draws the plain heart it always did.
   */
  reaction?: FeedReaction | null;
  /** Public tally for the title/aria text — counts only, never identities. */
  reactionCounts?: readonly ReactionTally[];
  /** Desired-state reaction write. `null` takes the reaction back. */
  onReact?: (reaction: FeedReaction | null) => void;
};

function FeedActionBarBase({
  replyCount,
  repostCount,
  likeCount,
  viewCount,
  liked,
  reposted,
  saved,
  active = false,
  reducedMotion,
  onReply,
  onRepost,
  onLike,
  onViews,
  onBookmark,
  onShare,
  onAskAi,
  reaction,
  reactionCounts,
  onReact,
}: FeedActionBarProps) {
  const wasLiked = useRef(liked);
  const [burstKey, setBurstKey] = useState(0);

  /* The hold that opens the reaction tray.
     A hold must not also fire the tap, so the press is tracked and the click is
     swallowed when the tray wins. Both the timer and the flag live in refs: a
     re-render mid-press (a realtime count landing, say) must not restart the
     hold or arm the click again. */
  const [trayOpen, setTrayOpen] = useState(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const reactionsOn = Boolean(onReact);
  const current = reaction ?? null;
  const meta = reactionMeta(current);
  const showingEmoji = reactionsOn && current !== null;

  const clearHold = useCallback(() => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
  }, []);

  const startHold = useCallback(() => {
    if (!reactionsOn || trayOpen) return;
    held.current = false;
    clearHold();
    holdTimer.current = setTimeout(() => {
      held.current = true;
      setTrayOpen(true);
    }, 380);
  }, [clearHold, reactionsOn, trayOpen]);

  useEffect(() => clearHold, [clearHold]);

  const closeTray = useCallback(() => setTrayOpen(false), []);

  const pick = useCallback(
    (next: FeedReaction | null) => {
      setTrayOpen(false);
      onReact?.(next);
    },
    [onReact]
  );

  const reactionTitle = reactionCounts?.length
    ? reactionCounts.map((tally) => `${tally.count} ${reactionLabel(tally.kind).toLowerCase()}`).join(", ")
    : undefined;

  /* Fires only on the false → true edge, so realtime likes from other people
     never burst — the celebration belongs to the tap, not the count. */
  useEffect(() => {
    if (liked && !wasLiked.current && !reducedMotion) setBurstKey((key) => key + 1);
    wasLiked.current = liked;
  }, [liked, reducedMotion]);

  return (
    <div className="feed-action-row" role="group" aria-label="Post actions">
      <button
        type="button"
        onClick={onReply}
        aria-expanded={active}
        aria-label={
          replyCount > 0
            ? `Replies and reply box — ${replyCount} ${replyCount === 1 ? "reply" : "replies"}`
            : "Write a reply"
        }
        className={`feed-action feed-action-reply ${active ? "is-active" : ""}`}
      >
        <span className="feed-action-icon">
          <MessageCircle size={16} strokeWidth={2} />
        </span>
        {replyCount > 0 && <span className="tabular-nums">{compactCount(replyCount)}</span>}
      </button>

      <button
        type="button"
        onClick={onRepost}
        aria-pressed={reposted}
        aria-label={
          repostCount > 0
            ? `Reposted ${repostCount} ${repostCount === 1 ? "time" : "times"} — open repost options`
            : "Repost options"
        }
        className={`feed-action feed-action-repost ${reposted ? "is-active" : ""}`}
      >
        <span className="feed-action-icon">
          <Repeat2 size={17} strokeWidth={2} />
        </span>
        {repostCount > 0 && <span className="tabular-nums">{compactCount(repostCount)}</span>}
      </button>

      <span className="feed-action-slot feed-action-slot-like">
        <button
          type="button"
          onClick={(event) => {
            /* A hold that already opened the tray must not also toggle the
               reaction out from under the tray the reader is looking at. */
            if (held.current) {
              held.current = false;
              event.preventDefault();
              return;
            }
            onLike();
          }}
          onPointerDown={startHold}
          onPointerUp={clearHold}
          onPointerLeave={clearHold}
          onPointerCancel={clearHold}
          onContextMenu={(event) => {
            if (!reactionsOn) return;
            event.preventDefault();
            held.current = true;
            setTrayOpen(true);
          }}
          aria-pressed={liked}
          aria-haspopup={reactionsOn ? "menu" : undefined}
          aria-expanded={reactionsOn ? trayOpen : undefined}
          aria-label={
            reactionsOn
              ? current
                ? `${reactionLabel(current)} — hold for more reactions, press to remove`
                : "React to this whisper — hold for more reactions"
              : liked
                ? "Remove like"
                : "Like"
          }
          title={reactionTitle}
          className={`feed-action feed-action-like ${liked ? "is-active" : ""} ${trayOpen ? "is-held" : ""}`}
        >
          <span className={`feed-action-icon ${showingEmoji ? "feed-action-emoji" : ""}`}>
            {showingEmoji ? (
              <span aria-hidden="true">{meta?.emoji}</span>
            ) : (
              <Heart size={16} strokeWidth={2} fill={liked && !reactionsOn ? "currentColor" : "none"} />
            )}
            {burstKey > 0 && <LikeBurstHearts key={burstKey} />}
          </span>
          {likeCount > 0 && <span className="tabular-nums">{compactCount(likeCount)}</span>}
        </button>
        {trayOpen && reactionsOn && (
          <FeedReactionPicker
            current={current ?? (liked ? DEFAULT_REACTION : null)}
            reducedMotion={reducedMotion}
            onPick={pick}
            onClose={closeTray}
          />
        )}
      </span>

      {/* Views open the analytics sheet — X's bar-chart icon is a control, not
          a label, and the sheet it opens is what makes the count meaningful.
          The visible number is abbreviated (1.25K); the label carries the
          exact integer. */}
      <button
        type="button"
        onClick={onViews}
        aria-label={`${formatFullCount(viewCount)} views — open post analytics`}
        className="feed-action feed-action-view"
      >
        <span className="feed-action-icon">
          <BarChart3 size={16} strokeWidth={2} />
        </span>
        <span className="tabular-nums">{formatCount(viewCount)}</span>
      </button>

      {saved !== null && (
        <button
          type="button"
          onClick={onBookmark}
          aria-pressed={saved}
          aria-label={saved ? "Remove from saved" : "Save this whisper"}
          className={`feed-action feed-action-bookmark ${saved ? "is-active" : ""}`}
        >
          <span className="feed-action-icon">
            <Bookmark size={16} strokeWidth={2} fill={saved ? "currentColor" : "none"} />
          </span>
        </button>
      )}

      <button
        type="button"
        onClick={onShare}
        aria-label="Share this post"
        className="feed-action feed-action-share"
      >
        <span className="feed-action-icon">
          <Share2 size={16} strokeWidth={2} />
        </span>
      </button>
      {onAskAi && <button type="button" className="feed-action" onClick={onAskAi} aria-label="Ask Whisper AI about this post" title="Ask Whisper AI"><span className="feed-action-icon"><Sparkles size={16} strokeWidth={2} /></span></button>}
    </div>
  );
}

export const FeedActionBar = memo(FeedActionBarBase);
export default FeedActionBar;
