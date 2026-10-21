"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, ImageOff } from "lucide-react";

import { ordinaryPhotoUrl } from "@/lib/feedPhotoMode";

/**
 * An ordinary photo (or gallery) in the timeline. Tapping the image opens the
 * full-screen viewer without spending a view-once receipt; a multi-photo post
 * exposes a compact pager so every attached image is reachable on mobile too.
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
  const count = Math.max(1, Math.min(4, photoCount));
  const [index, setIndex] = useState(0);
  const src = localUrls?.[index] ?? ordinaryPhotoUrl(postId, index);
  const move = (direction: -1 | 1) => {
    setIndex((current) => (current + count + direction) % count);
  };

  return (
    <div className="feed-photo" aria-label={count > 1 ? `Photo gallery, ${count} photos` : "Photo"}>
      <button
        type="button"
        onClick={() => onOpen(index)}
        disabled={Boolean(localUrls?.length)}
        className="feed-photo-open"
        aria-label={localUrls?.length ? "Photo uploading" : count > 1 ? `Open photo ${index + 1} of ${count}` : "Open photo"}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          className="feed-photo-image"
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
