"use client";

import { generatedAvatarUrl } from "@/lib/generatedAvatar";

/**
 * The identity chip for a feed author.
 *
 * A non-anonymous author's own profile picture wins; otherwise the generated
 * face for their id. There is no special-case avatar for any account — the
 * official account's picture is whatever its profile row holds, like
 * everyone else's.
 */
export default function FeedAvatar({
  authorId,
  size = 40,
  imageUrl = null,
}: {
  authorId: string;
  size?: number;
  imageUrl?: string | null;
}) {
  return (
    <span
      className="feed-avatar-ring relative inline-flex shrink-0 items-center justify-center rounded-full"
      style={{ width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={imageUrl || generatedAvatarUrl(authorId)}
        alt=""
        aria-hidden="true"
        className="feed-avatar-img h-full w-full rounded-full object-cover"
      />
    </span>
  );
}
