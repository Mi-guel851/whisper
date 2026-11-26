"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { spring, tween } from "@/lib/motion";

/**
 * Fullscreen photo viewer.
 *
 * Deliberately not built on `Modal`. Modal is a glass panel with a title, a
 * close button and padding — the right frame for a form and the wrong one for a
 * photograph, which wants the whole screen and no chrome competing with it. What
 * this borrows from Modal is only the parts that are about correctness: a
 * portal so it escapes transformed ancestors, Escape to dismiss, and a scroll
 * lock so the feed doesn't move underneath.
 *
 * The `src` is an object URL for bytes that will never be served again. The page
 * owns it and revokes it on close — doing that here would race the exit
 * animation and blank the image on its way out.
 */

type FeedPhotoViewerProps = {
  src: string | null;
  onClose: () => void;
  /**
   * Whether the photo being shown was a one-look whisper.
   *
   * It decides one line of copy and nothing else: an ordinary photo has no look
   * to spend, so telling its viewer "this was your one look" would be a lie about
   * their own picture — and about a photo they can open again tomorrow. The
   * default is `true` so a caller that says nothing gets the whisper sentence,
   * which is the one that is only wrong in the harmless direction.
   */
  viewOnce?: boolean;
  photoIndex?: number;
  photoCount?: number;
  onNavigate?: (direction: -1 | 1) => void;
};

export default function FeedPhotoViewer({
  src,
  onClose,
  viewOnce = true,
  photoIndex = 0,
  photoCount = 1,
  onNavigate,
}: FeedPhotoViewerProps) {
  const open = Boolean(src);

  /* The full-size original can take a moment even after the timeline's square
     has arrived. So the square the user just tapped is drawn, blurred, behind
     the full image until it decodes — opening a photo then reads as the same
     picture getting sharper rather than as a black screen. Every feed photo is
     served by `/api/feed/photo`, so the rendition can be derived from the URL
     the caller already built. */
  const placeholder = useMemo(() => {
    if (!src || !src.startsWith("/api/feed/photo?")) return null;
    if (src.includes("variant=")) return null;
    return `${src}&variant=feed`;
  }, [src]);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const fullLoaded = Boolean(src && loadedSrc === src);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      } else if (!viewOnce && photoCount > 1 && onNavigate && event.key === "ArrowLeft") {
        event.stopPropagation();
        onNavigate(-1);
      } else if (!viewOnce && photoCount > 1 && onNavigate && event.key === "ArrowRight") {
        event.stopPropagation();
        onNavigate(1);
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown, true);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [onClose, onNavigate, open, photoCount, viewOnce]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="feed-photo-viewer"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={tween.fast}
          role="dialog"
          aria-modal="true"
          aria-label="Photo"
          onClick={onClose}
        >
          {placeholder && !fullLoaded ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={placeholder}
              alt=""
              aria-hidden
              decoding="async"
              className="feed-photo-full feed-photo-full-placeholder"
              onClick={(event) => event.stopPropagation()}
            />
          ) : null}

          <motion.img
            src={src ?? undefined}
            alt={viewOnce ? "Photo from a whisper" : "Photo"}
            className="feed-photo-full"
            onLoad={() => setLoadedSrc(src)}
            initial={{ scale: 0.9, opacity: 0 }}
            /* Held at zero until the bytes are decoded: the blurred square from
               the timeline carries the frame until then, so there is never an
               empty panel between the tap and the photo. */
            animate={{ scale: 1, opacity: fullLoaded ? 1 : 0 }}
            exit={{ scale: 0.94, opacity: 0, transition: tween.fast }}
            transition={spring.smooth}
            /* Flick down to dismiss, the gesture a fullscreen image already
               implies on both platforms. Constrained to y so a horizontal drag
               doesn't half-move the photo and then snap back. */
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={0.35}
            onDragEnd={(_, info) => {
              if (Math.abs(info.offset.y) > 120 || Math.abs(info.velocity.y) > 640) onClose();
            }}
            onClick={(event) => event.stopPropagation()}
            draggable={false}
          />

          {!viewOnce && photoCount > 1 && onNavigate ? (
            <>
              <button type="button" className="feed-photo-viewer-page feed-photo-viewer-prev" aria-label="Previous photo" onClick={(event) => { event.stopPropagation(); onNavigate(-1); }}>
                <ChevronLeft size={23} aria-hidden />
              </button>
              <button type="button" className="feed-photo-viewer-page feed-photo-viewer-next" aria-label="Next photo" onClick={(event) => { event.stopPropagation(); onNavigate(1); }}>
                <ChevronRight size={23} aria-hidden />
              </button>
              <span className="feed-photo-viewer-count" aria-live="polite">{photoIndex + 1} / {photoCount}</span>
            </>
          ) : null}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close photo"
            className="feed-photo-close"
          >
            <X size={20} />
          </button>

          {/* Said only when it is true. An ordinary photo is not spent by being
              looked at; it is public, and it will be there next time. */}
          {viewOnce && (
            <p className="feed-photo-spent-note">
              This was your one look — it&apos;s gone now.
            </p>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
