"use client";

import { ImageOff } from "lucide-react";

import { ordinaryPhotoUrl } from "@/lib/feedPhotoMode";

/**
 * An ordinary photo, in the timeline.
 *
 * The opposite decision to `FeedImageWhisper`, for the opposite case. A whisper
 * is a chip because there is a secret behind it and most viewers will never
 * spend the look; an ordinary photo has nothing to spend, so it is simply shown
 * — full width, at the photo's own shape, the way a photo appears in any feed.
 *
 * WHAT IS LOADED, AND FROM WHERE
 *
 * `image_preview` is a ~32px thumbnail and cannot be blown up into a photograph,
 * so this asks for the real bytes from the public address: `/api/feed/photo?post=<id>`.
 * That route serves an ordinary photo only (`is_view_once = false`), never a
 * whisper's, and the response carries no author identity — which is what allows
 * the same URL to be cached, shared, and put in a link preview.
 */
export default function FeedOrdinaryPhoto({
  postId,
  alt,
  onOpen,
}: {
  postId: string;
  alt: string;
  onOpen: () => void;
}) {
  const src = ordinaryPhotoUrl(postId);

  return (
    <button
      type="button"
      onClick={onOpen}
      className="feed-photo"
      aria-label="Open photo"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        className="feed-photo-image"
        onError={(event) => {
          /* A photo that has expired, or a deployment without the route: say so
             rather than leaving a broken frame. */
          event.currentTarget.replaceWith(
            Object.assign(document.createElement("span"), {
              className: "feed-photo-missing",
              textContent: "Photo unavailable",
            })
          );
        }}
      />
      <span className="feed-photo-icon" aria-hidden>
        <ImageOff size={13} />
      </span>
    </button>
  );
}
