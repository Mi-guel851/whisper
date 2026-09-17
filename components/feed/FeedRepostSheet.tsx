"use client";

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

  return (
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

        <button type="button" onClick={run(onToggleRepost)} className="feed-sheet-item is-primary">
          <Repeat2 size={17} aria-hidden />
          {reposted ? "Undo repost" : "Repost"}
        </button>

        <button type="button" onClick={run(onQuote)} className="feed-sheet-item">
          <PenLine size={17} aria-hidden />
          Quote this whisper
        </button>

        <button type="button" onClick={run(onDismiss)} className="feed-sheet-item">
          <EyeOff size={17} aria-hidden />
          Not interested in this repost
        </button>

        <button type="button" onClick={onClose} className="feed-sheet-cancel">
          Cancel
        </button>
      </div>
    </Modal>
  );
}
