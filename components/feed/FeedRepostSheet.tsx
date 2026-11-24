"use client";
import { AnimatePresence } from "framer-motion";


import { EyeOff, PenLine, Repeat2 } from "lucide-react";
import Modal from "@/components/Modal";
import { shareExcerpt, timeAgo, topicMeta, type FeedPost } from "@/lib/feed";
import { vibrate, HAPTIC } from "@/lib/haptics";

/**
 * What the repost icon opens: X's own three-way choice.
 *
 * Repost is instant and undoable from this same sheet (the row reads Undo when
 * it's already reposted); Quote opens the composer with this post attached;
 * "Not interested in this repost" removes it from this device's feed without
 * touching the server. The sheet closes before acting, like the overflow
 * menu — Quote opens the composer sheet, and two stacked sheets means two
 * backdrops and two focus traps.
 */

type FeedRepostSheetProps = {
  post: FeedPost | null;
  reposted: boolean;
  onClose: () => void;
  onToggleRepost: (post: FeedPost) => void;
  onQuote: (post: FeedPost) => void;
  onDismiss: (post: FeedPost) => void;
};

export default function FeedRepostSheet({
  post,
  reposted,
  onClose,
  onToggleRepost,
  onQuote,
  onDismiss,
}: FeedRepostSheetProps) {
  const topic = topicMeta(post?.topic);

  const run = (action: (post: FeedPost) => void) => () => {
    if (!post) return;
    vibrate(HAPTIC.tap);
    onClose();
    action(post);
  };

  return <AnimatePresence propagate>{(
    <Modal
      open={Boolean(post)}
      onClose={onClose}
      variant="sheet"
      showClose={false}
      className="feed-sheet"
    >
      <div className="feed-sheet-body">
        {post && (
          <header className="feed-sheet-head">
            <p className="feed-sheet-quote">{shareExcerpt(post.body, 160)}</p>
            <p className="feed-sheet-meta">
              {topic ? `${topic.emoji} ${topic.label} · ` : ""}
              {timeAgo(post.created_at)} ago
            </p>
          </header>
        )}

        {/* The repost row wears the same blue as the action bar's reposted
            state, and its label sits on a saturated plate — never a pale
            fill that swallows the words. */}
        <button
          type="button"
          onClick={run(onToggleRepost)}
          className={`feed-sheet-item is-primary${reposted ? " is-on" : ""}`}
        >
          <span className="feed-sheet-ico" aria-hidden>
            <Repeat2 size={16} />
          </span>
          {reposted ? "Undo repost" : "Repost"}
        </button>

        <button type="button" onClick={run(onQuote)} className="feed-sheet-item">
          <span className="feed-sheet-ico" aria-hidden>
            <PenLine size={16} />
          </span>
          Quote this whisper
        </button>

        <button type="button" onClick={run(onDismiss)} className="feed-sheet-item">
          <span className="feed-sheet-ico" aria-hidden>
            <EyeOff size={16} />
          </span>
          Not interested in this repost
        </button>

        <button type="button" onClick={onClose} className="feed-sheet-cancel">
          Cancel
        </button>
      </div>
    </Modal>
  )}</AnimatePresence>;
}
