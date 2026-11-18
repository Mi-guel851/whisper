"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ImageOff } from "lucide-react";

import { ordinaryPhotoUrl } from "@/lib/feedPhotoMode";

/**
 * An ordinary photo (or gallery) in the timeline.
 *
 * WHAT THE TIMELINE ASKS FOR, AND WHY IT IS SMALL
 *
 * The square in the feed is ~600px wide at most. It used to request the
 * original file — a 4 MB phone photo, proxied through `/api/feed/photo` with
 * `no-store` — so a scroll stalled on bytes nobody would ever see at full size,
 * and the box sat empty (or black) until the last of them arrived. It now asks
 * for the server's bounded `feed` rendition (960×640 WebP) and the full-size
 * original is requested only when the viewer opens — which is the one place a
 * photo is actually looked at at scale. Same rule the native app already
 * followed (`PhotoWhisper` appends `&variant=feed` for the timeline).
 *
 * The box also paints its own skeleton immediately, then fades the picture in
 * over it. That is what makes a slow connection feel like a photograph
 * arriving rather than a hole in the post.
 */
export default function FeedOrdinaryPhoto({
  postId,
  alt,
  photoCount = 1,
  localUrls,
  onOpen,
}: {
  postId: string;
  alt: string;
  photoCount?: number;
  /** In-flight photo uploads have no public post id yet. */
  localUrls?: string[];
  onOpen: (photoIndex: number) => void;
}) {
  /* Ten photos is the Premium/Gold ceiling (`feedPhotoLimitFor`); the server
     refuses an index past 9, so the pager cannot offer a page that 404s. */
  const count = Math.max(1, Math.min(10, photoCount));
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const currentSrc = useRef<string | null>(null);

  const src = localUrls?.[index] ?? ordinaryPhotoUrl(postId, index, "feed");

  /* A new page is a new picture: the fade starts over so page two does not
     appear already-opaque over page one's pixels. */
   useEffect(() => {
    if (currentSrc.current === src) return;
    currentSrc.current = src;
    setLoaded(false);
  }, [src]);

  const move = (direction: -1 | 1) => {
    setIndex((current) => (current + count + direction) % count);
  };

  return (
    <div className="feed-photo" aria-label={count > 1 ? `Photo gallery, ${count} photos` : "Photo"}>
      <button
        type="button"
        onClick={() => onOpen(index)}
        disabled={Boolean(localUrls?.length)}
        className={`feed-photo-open${loaded ? " is-loaded" : ""}`}
        aria-label={localUrls?.length ? "Photo uploading" : count > 1 ? `Open photo ${index + 1} of ${count}` : "Open photo"}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          /* Off-screen squares are not fetched at all; the browser starts the
             small rendition just before the post scrolls into view. */
          loading="lazy"
          decoding="async"
          onLoad={() => setLoaded(true)}
          className={`feed-photo-image${loaded ? " is-loaded" : ""}`}
          onError={(event) => {
            /* An expired or unavailable photo should have a useful label, not a broken frame. */
            event.currentTarget.replaceWith(
              Object.assign(document.createElement("span"), {
                className: "feed-photo-missing",
                textContent: "Photo unavailable",
              })
            );
          }}
        />
        {!loaded ? <span aria-hidden className="feed-photo-skeleton" /> : null}
      </button>
      {count > 1 ? (
        <>
          <button type="button" className="feed-photo-page feed-photo-page-prev" onClick={() => move(-1)} aria-label="Previous photo">
            <ChevronLeft size={17} aria-hidden />
          </button>
          <button type="button" className="feed-photo-page feed-photo-page-next" onClick={() => move(1)} aria-label="Next photo">
            <ChevronRight size={17} aria-hidden />
          </button>
          <span className="feed-photo-count" aria-live="polite">{index + 1} / {count}</span>
        </>
      ) : null}
      <span className="feed-photo-icon" aria-hidden>
        <ImageOff size={13} />
      </span>
    </div>
  );
}
