"use client";

import { memo } from "react";
import Modal from "@/components/Modal";
import { FeedReplyComposer } from "./FeedReplyComposer";
import { formatCount } from "@/lib/feed";
import { useAnonNames } from "@/lib/anonNames";
import type { FeedPost, FeedPostNode } from "@/lib/feed";

/**
 * THE REPLY CARD — Facebook's gesture, on Whisper's feed.
 *
 * Tapping the reply icon used to leave the feed entirely (it routed to
 * `/post/<id>`), which is X's model and expensive: a reader who wants to answer
 * one whisper lost their place in the timeline to do it. Facebook's comment
 * sheet is cheaper and, on a phone, kinder — the post you are answering, its
 * replies, and a box to type in, floating over the feed you were reading.
 *
 * WHAT IS DELIBERATELY NOT HERE
 *
 *   No nested cards. Replies inside the sheet are compact rows — name, text,
 *   time — not full `FeedPostCard`s. A card carries a controller, an action bar,
 *   impressions and an analytics sheet; nesting forty of them inside a dialog is
 *   how a comment sheet becomes slower than the page it covers. Tapping a reply
 *   row opens its own conversation instead, and the "Open full conversation"
 *   control keeps the old destination one tap away.
 *
 *   No anonymity leaks. A reply row names the author exactly as the timeline
 *   does: the anonymous handle for an anonymous post, the chosen @username only
 *   when the author published one. The composer keeps the identity toggle, so
 *   replying from here is identical to replying inline.
 */

type FeedReplySheetProps = {
  post: FeedPostNode | null;
  loading: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  composer: {
    value: string;
    sending: boolean;
    isAnonymous: boolean;
    cost: number;
    onChange: (postId: string, value: string) => void;
    onToggleIdentity: () => void;
    onSend: (postId: string) => void;
  };
  /** Kept in the props so callers can pass their single motion decision; the
   *  house Modal reads `prefers-reduced-motion` itself. */
  reducedMotion?: boolean;
  onClose: () => void;
  onOpenPost: (postId: string) => void;
};

function nameFor(post: FeedPostNode, nameOf: (id: string) => string): string {
  if (post.is_anonymous === false) {
    return post.author_display_name?.trim() || post.author_username || nameOf(post.author_id);
  }
  return nameOf(post.author_id);
}

function when(iso?: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function FeedReplySheetBase({
  post,
  loading,
  hasMore,
  onLoadMore,
  composer,
  onClose,
  onOpenPost,
}: FeedReplySheetProps) {
  const replies = post?.children ?? [];
  /* One batched read for every name in the sheet, the same hook the cards use —
     an anonymous handle must be the same handle here as in the timeline. */
  const nameOf = useAnonNames([post?.author_id ?? "", ...replies.map((reply) => reply.author_id)]);

  return (
    <Modal
      open={Boolean(post)}
      onClose={onClose}
      size="lg"
      variant="sheet"
      glass
      title="Replies"
      description={post ? `Reply to ${nameFor(post, nameOf)}` : undefined}
    >
      {post && (
        <div className="feed-reply-sheet">
          {/* The whisper being answered, quoted rather than re-rendered: the
              reader needs to see what they are replying to, not operate it. */}
          <article className="feed-reply-sheet-post" aria-label="The whisper you are replying to">
            <header>
              <span className="feed-reply-sheet-author">{nameFor(post, nameOf)}</span>
              <span className="feed-reply-sheet-meta">
                {when(post.created_at)}
                {post.reply_count ? ` · ${formatCount(post.reply_count)} ${post.reply_count === 1 ? "reply" : "replies"}` : ""}
              </span>
            </header>
            <p>{post.body}</p>
            <button type="button" className="feed-reply-sheet-open" onClick={() => onOpenPost(post.id)}>
              Open full conversation
            </button>
          </article>

          <div className="feed-reply-sheet-list" role="list" aria-busy={loading}>
            {loading && !replies.length && (
              <div className="feed-reply-sheet-skeleton" aria-label="Loading replies">
                {[0, 1, 2].map((row) => <span key={row} style={{ width: `${88 - row * 12}%` }} />)}
              </div>
            )}

            {!loading && !replies.length && (
              <p className="feed-reply-sheet-empty">
                No replies yet. Yours would be the first — nothing about you travels with it.
              </p>
            )}

            {replies.map((reply) => (
              <article key={reply.id} role="listitem" className="feed-reply-sheet-row">
                <header>
                  <span className="feed-reply-sheet-author">{nameFor(reply, nameOf)}</span>
                  <span className="feed-reply-sheet-meta">{when(reply.created_at)}</span>
                </header>
                <p>{reply.body}</p>
                <button
                  type="button"
                  className="feed-reply-sheet-open"
                  onClick={() => onOpenPost(reply.id)}
                >
                  Reply
                </button>
              </article>
            ))}

            {hasMore && (
              <button type="button" className="feed-reply-sheet-more" onClick={onLoadMore} disabled={loading}>
                {loading ? "Loading…" : "Show more replies"}
              </button>
            )}
          </div>

          {/* The same composer the inline box uses: identity toggle, counter,
              send. Replying from the sheet and replying inline are one code
              path, so they cannot drift. */}
          <div className="feed-reply-sheet-composer">
            <FeedReplyComposer
              postId={post.id}
              value={composer.value}
              sending={composer.sending}
              isAnonymous={composer.isAnonymous}
              replyCost={composer.cost}
              replyingTo={nameFor(post, nameOf)}
              onChange={composer.onChange}
              onToggleIdentity={composer.onToggleIdentity}
              onSend={composer.onSend}
              onCancel={onClose}
            />
          </div>
        </div>
      )}
    </Modal>
  );
}

export const FeedReplySheet = memo(FeedReplySheetBase);
export default FeedReplySheet;
