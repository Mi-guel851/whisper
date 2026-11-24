"use client";
import { AnimatePresence } from "framer-motion";


import { useEffect, useState } from "react";
import { Copy, PenLine, Share2, Type } from "lucide-react";
import Modal from "@/components/Modal";
import SocialIcon, { SOCIAL_LABELS } from "@/components/SocialIcon";
import { shareExcerpt, shareTargetUrl, type FeedPost, type ShareTarget } from "@/lib/feed";
import { publicPostUrl } from "@/lib/postUrl";
import { vibrate, HAPTIC } from "@/lib/haptics";

/**
 * Sharing one whisper outward.
 *
 * The link is the post's own permalink — `/post/<id>` — not the
 * author's Whisper link. Both were candidates and the permalink wins because a
 * share is a pointer at *this* whisper: someone who follows it should land on the
 * thing they were shown, with its replies and its author's link already on it. A
 * share that opened a blank "send an anonymous message" form instead makes the
 * quote unverifiable, which is the fastest way for a shared post to read as
 * invented.
 *
 * Native share is offered first where it exists, because on a phone it is the
 * only option that reaches WhatsApp *and* the fifty other places people
 * actually send things. The three named targets are underneath for the desktop
 * case and for the phones whose share sheet people don't trust.
 */

type FeedShareSheetProps = {
  post: FeedPost | null;
  onClose: () => void;
  onCopy: (post: FeedPost) => void;
  /**
   * Feed-only extras, optional so the saved-posts page keeps the plain sheet.
   * Quoting from a share is X's own flow — the share sheet is where someone
   * who wants to pass a post on has already arrived.
   */
  onQuote?: (post: FeedPost) => void;
  onCopyText?: (post: FeedPost) => void;
};

/**
 * The marks come from `SocialIcon`, not from lucide — lucide dropped every brand
 * glyph, and the approximations people reach for instead ("a speech bubble means
 * WhatsApp") are the exact tell this app already decided not to ship. `ShareTarget`
 * is a subset of `SocialPlatform`, so the same authoritative geometry and labels
 * serve both this sheet and the follow prompt.
 */
const TARGETS: ShareTarget[] = ["whatsapp", "x", "facebook"];

export function feedPostUrl(postId: string) {
  return publicPostUrl(postId);
}

export default function FeedShareSheet({ post, onClose, onCopy, onQuote, onCopyText }: FeedShareSheetProps) {
  /* Resolved in an effect rather than inline: `navigator.share` does not exist
     during the server render, and reading it in the render body is a hydration
     mismatch that swaps a button in on the second frame. */
  const [canNativeShare, setCanNativeShare] = useState(false);
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        setCanNativeShare(typeof navigator !== "undefined" && typeof navigator.share === "function");
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const url = post ? feedPostUrl(post.id) : "";
  const text = post ? `"${shareExcerpt(post.body)}" — on Whisper 👻` : "";

  async function nativeShare() {
    if (!post) return;
    vibrate(HAPTIC.tap);
    try {
      await navigator.share({ title: "Whisper", text, url });
      onClose();
    } catch {
      /* Cancelled, or the payload was refused. Either way the sheet stays open
         so the named targets are still there — closing it would look like the
         share had succeeded. */
    }
  }

  return <AnimatePresence propagate>{(
    <Modal
      open={Boolean(post)}
      onClose={onClose}
      variant="sheet"
      title="Share this whisper"
      className="feed-sheet feed-share-sheet"
    >
      <div className="feed-sheet-body">
        {post && <p className="feed-sheet-quote">{shareExcerpt(post.body, 220)}</p>}

        <p className="feed-share-heading">Share this post</p>
        {canNativeShare && (
          <button type="button" onClick={() => void nativeShare()} className="feed-sheet-item is-primary feed-share-main">
            <span className="feed-sheet-ico" aria-hidden><Share2 size={17} /></span>
            Share via…
          </button>
        )}

        <div className="feed-share-utilities">
          <button
            type="button"
            onClick={() => {
              if (!post) return;
              vibrate(HAPTIC.tap);
              onCopy(post);
              onClose();
            }}
            className="feed-sheet-item feed-share-utility"
          >
            <span className="feed-sheet-ico" aria-hidden><Copy size={16} /></span>
            <span>Copy link</span>
          </button>

          {onCopyText && (
            <button
              type="button"
              onClick={() => {
                if (!post) return;
                vibrate(HAPTIC.tap);
                onCopyText(post);
                onClose();
              }}
              className="feed-sheet-item feed-share-utility"
            >
              <span className="feed-sheet-ico" aria-hidden><Type size={16} /></span>
              <span>Copy post text</span>
            </button>
          )}
        </div>

        {onQuote && (
          <button
            type="button"
            onClick={() => {
              if (!post) return;
              vibrate(HAPTIC.tap);
              onClose();
              onQuote(post);
            }}
            className="feed-sheet-item feed-share-quote-action"
          >
            <span className="feed-sheet-ico" aria-hidden><PenLine size={16} /></span>
            Quote this whisper
          </button>
        )}

        <p className="feed-share-heading feed-share-heading-targets">Send to</p>
        <div className="feed-share-targets">
          {TARGETS.map((target) => (
            <a
              key={target}
              href={post ? shareTargetUrl(target, text, url) : "#"}
              target="_blank"
              /* `noopener` is the security half and `noreferrer` the privacy
                 half — without the latter the destination learns which Whisper
                 page the share came from. */
              rel="noopener noreferrer"
              onClick={() => {
                vibrate(HAPTIC.tap);
                onClose();
              }}
              className={`feed-share-target is-${target}`}
            >
              <span className="feed-share-brand"><SocialIcon platform={target} size={20} /></span>
              <span>{SOCIAL_LABELS[target]}</span>
            </a>
          ))}
        </div>
      </div>
    </Modal>
  )}</AnimatePresence>;
}
