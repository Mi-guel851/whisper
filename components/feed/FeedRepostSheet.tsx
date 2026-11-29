"use client";
import styles from "./FeedRepostSheet.module.css";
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
      title="Repost options"
      className={`feed-sheet ${styles.sheet}`}
    >
      <div className={`feed-sheet-body ${styles.body}`}>
        {post && (
          <header className={`feed-sheet-head ${styles.head}`}>
            <p className={`feed-sheet-quote ${styles.quote}`}><span className={styles.excerpt}>{shareExcerpt(post.body, 160)}</span></p>
            <p className={`feed-sheet-meta ${styles.meta}`}>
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
          className={`feed-sheet-item ${styles.action} is-primary${reposted ? " is-on" : ""}`}
        >
          <span className="feed-sheet-ico" aria-hidden>
            <Repeat2 size={16} />
          </span>
          <span className={styles.label}>{reposted ? "Undo repost" : "Repost"}</span>
        </button>

        <button type="button" onClick={run(onQuote)} className={`feed-sheet-item ${styles.action}`}>
          <span className="feed-sheet-ico" aria-hidden>
            <PenLine size={16} />
          </span>
          <span className={styles.label}>Quote this whisper</span>
        </button>

        <button type="button" onClick={run(onDismiss)} className={`feed-sheet-item ${styles.action}`}>
          <span className="feed-sheet-ico" aria-hidden>
            <EyeOff size={16} />
          </span>
          <span className={styles.label}>Not interested in this repost</span>
        </button>

        <button type="button" onClick={onClose} className={`feed-sheet-cancel ${styles.cancel}`}>
          Cancel
        </button>
      </div>
    </Modal>
  )}</AnimatePresence>;
}
