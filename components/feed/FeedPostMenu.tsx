"use client";

import { Ban, BarChart3, Bookmark, Copy, EyeOff, Flag, Languages, PenLine, Share2, Trash2 } from "lucide-react";
import Modal from "@/components/Modal";
import { timeAgo, topicMeta, type FeedPost } from "@/lib/feed";
import { vibrate, HAPTIC } from "@/lib/haptics";

/**
 * The overflow sheet for one post.
 *
 * Rendered once by the page and pointed at whichever post was tapped, rather
 * than mounted per card — see the note on `onOpenMenu` in ./types.
 *
 * What lives here and what stays on the action bar is a deliberate split. The
 * action bar carries the four things people do constantly (reply, like, see the
 * count, share) and nothing else; everything rare or destructive comes here.
 * Delete moved off the bar for exactly that reason: it was one row away from the
 * like button, at thumb height, on your own posts.
 */

type FeedPostMenuProps = {
  post: FeedPost | null;
  isMine: boolean;
  /**
   * Whether this post is currently saved, so the row reads "Save" or "Unsave". Null
   * hides the row entirely — the database has no saved-posts migration and a control
   * that cannot work is worse than one that is absent.
   */
  saved: boolean | null;
  onClose: () => void;
  onCopyLink: (post: FeedPost) => void;
  onCopyText: (post: FeedPost) => void;
  onShare: (post: FeedPost) => void;
  onToggleSave: (post: FeedPost) => void;
  onQuote: (post: FeedPost) => void;
  onTranslate: (post: FeedPost) => void;
  onOpenAnalytics: (post: FeedPost) => void;
  onHide: (post: FeedPost) => void;
  onReport: (post: FeedPost) => void;
  onBlock: (post: FeedPost) => void;
  onDelete: (post: FeedPost) => void;
};

export default function FeedPostMenu({
  post,
  isMine,
  saved,
  onClose,
  onCopyLink,
  onCopyText,
  onShare,
  onToggleSave,
  onQuote,
  onTranslate,
  onOpenAnalytics,
  onHide,
  onReport,
  onBlock,
  onDelete,
}: FeedPostMenuProps) {
  const topic = topicMeta(post?.topic);

  /* Each item closes the sheet before acting. Two of these open another sheet,
     and leaving this one mounted underneath would stack two backdrops and two
     focus traps. */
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
            <p className="feed-sheet-quote">{post.body}</p>
            <p className="feed-sheet-meta">
              {topic ? `${topic.emoji} ${topic.label} · ` : ""}
              {timeAgo(post.created_at)} ago
            </p>
          </header>
        )}

        {/* Above Copy link, because saving is the thing people came to this sheet
            for most often. Absent entirely when the feature is not installed. */}
        {saved !== null && (
          <button type="button" onClick={run(onToggleSave)} className="feed-sheet-item">
            <Bookmark
              size={17}
              aria-hidden
              /* Filled when saved — the same language the rest of the app uses for
                 an active toggle, and the only way this row shows state at all. */
              fill={saved ? "currentColor" : "none"}
            />
            {saved ? "Remove from saved" : "Save this whisper"}
          </button>
        )}

        <button type="button" onClick={run(onQuote)} className="feed-sheet-item">
          <PenLine size={17} aria-hidden />
          Quote this whisper
        </button>

        <button type="button" onClick={run(onTranslate)} className="feed-sheet-item">
          <Languages size={17} aria-hidden />
          Translate post
        </button>

        <button type="button" onClick={run(onOpenAnalytics)} className="feed-sheet-item">
          <BarChart3 size={17} aria-hidden />
          View analytics
        </button>

        <button type="button" onClick={run(onCopyLink)} className="feed-sheet-item">
          <Copy size={17} aria-hidden />
          Copy link
        </button>

        <button type="button" onClick={run(onCopyText)} className="feed-sheet-item">
          <Copy size={17} aria-hidden />
          Copy post text
        </button>

        <button type="button" onClick={run(onShare)} className="feed-sheet-item">
          <Share2 size={17} aria-hidden />
          Share whisper
        </button>

        {/* Device-local and quiet: the post leaves this feed without the server
            ever learning it was dismissed. Own posts can't be hidden from
            themselves — deleting is the honest control there. */}
        {!isMine && (
          <button type="button" onClick={run(onHide)} className="feed-sheet-item">
            <EyeOff size={17} aria-hidden />
            Not interested in this post
          </button>
        )}

        {/* Reporting your own post is refused by the table's insert policy, so
            the control is absent rather than shown and then rejected. */}
        {!isMine && (
          <>
            <button type="button" onClick={run(onReport)} className="feed-sheet-item is-danger">
              <Flag size={17} aria-hidden />
              Report this whisper
            </button>

            <button type="button" onClick={run(onBlock)} className="feed-sheet-item is-danger">
              <Ban size={17} aria-hidden />
              Block this author
            </button>
          </>
        )}

        {isMine && (
          <button type="button" onClick={run(onDelete)} className="feed-sheet-item is-danger">
            <Trash2 size={17} aria-hidden />
            Delete whisper
          </button>
        )}

        <button type="button" onClick={onClose} className="feed-sheet-cancel">
          Cancel
        </button>
      </div>
    </Modal>
  );
}
