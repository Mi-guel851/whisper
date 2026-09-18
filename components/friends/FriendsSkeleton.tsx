"use client";

import { Skeleton } from "@/components/Skeleton";

/**
 * What the hub looks like while it is loading.
 *
 * This replaced a full-screen branded loader. A spinner tells the user the app
 * is busy; a skeleton tells them what is about to appear, and the layout does
 * not jump when the data lands. The shapes are the real ones — a 58px face, a
 * name bar, a shorter sub bar — because a placeholder that does not match the
 * content it becomes is a second, smaller flicker.
 */
export default function FriendsSkeleton({
  rows = 4,
  showRail = true,
}: {
  rows?: number;
  showRail?: boolean;
}) {
  return (
    <div className="friends-skeleton" aria-hidden>
      {showRail && (
        <div className="friends-skeleton-rail">
          {Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="friends-skeleton-tile">
              <Skeleton width={58} height={58} rounded="full" />
              <Skeleton width={38} height="0.55rem" rounded="sm" />
            </div>
          ))}
        </div>
      )}

      <div className="person-list friends-skeleton-list">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="friend-row">
            <Skeleton width={54} height={54} rounded="full" />
            <div className="friends-skeleton-copy">
              <Skeleton width="45%" height="0.8rem" rounded="sm" />
              <Skeleton width="30%" height="0.6rem" rounded="sm" />
            </div>
            <Skeleton width={44} height={44} rounded="lg" />
          </div>
        ))}
      </div>
    </div>
  );
}
