"use client";

import { memo, useMemo } from "react";
import Image from "next/image";
import { useAnonNames } from "@/lib/anonNames";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";

type FriendHeaderProps = {
  friendIds: string[];
  onlineUserIds: string[];
  onSelect?: (friendId: string) => void | Promise<void>;
};

function FriendsHeader({ friendIds, onlineUserIds, onSelect }: FriendHeaderProps) {
  const nameOf = useAnonNames(friendIds);
  const onlineIds = useMemo(() => new Set(onlineUserIds), [onlineUserIds]);
  const friends = useMemo(
    () => [...new Set(friendIds)]
      .map((id, index) => ({ id, index, avatarUrl: generatedAvatarUrl(id) }))
      .sort((a, b) => Number(onlineIds.has(b.id)) - Number(onlineIds.has(a.id)) || a.index - b.index),
    [friendIds, onlineIds]
  );

  return (
    <section className="inbox-friends-strip sticky top-0 z-20" aria-labelledby="friends-heading">
      <div className="inbox-friends-header">
        <h2 id="friends-heading" className="inbox-friends-title">Friends</h2>
        {friends.length > 0 && (
          <span className="inbox-friends-count">
            {friends.length} {friends.length === 1 ? "friend" : "friends"}
          </span>
        )}
      </div>

      {friends.length === 0 ? (
        <div className="inbox-friends-empty">No friends yet</div>
      ) : (
        <div className="inbox-friends-scroll" role="group" aria-label="Your friends">
          <div className="inbox-friends-track">
            {friends.map(({ id, avatarUrl }) => {
              const isOnline = onlineIds.has(id);
              const content = (
                <>
                  <span
                    className="inbox-friend-avatar"
                    title={isOnline ? "Online" : "Offline"}
                  >
                    <span className="inbox-friend-avatar-face">
                      <Image
                        src={avatarUrl}
                        alt=""
                        width={60}
                        height={60}
                        sizes="60px"
                        unoptimized
                        loading="lazy"
                        className="inbox-friend-avatar-image"
                      />
                    </span>
                    <span
                      className={`inbox-friend-presence ${isOnline ? "is-online" : "is-offline"}`}
                      aria-hidden="true"
                    />
                  </span>
                  <span className="inbox-friend-name">{nameOf(id)}</span>
                </>
              );

              return onSelect ? (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSelect(id)}
                  className="inbox-friend"
                  aria-label={`Open chat with ${nameOf(id)}, ${isOnline ? "online" : "offline"}`}
                >
                  {content}
                </button>
              ) : (
                <div key={id} className="inbox-friend">
                  {content}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

export default memo(FriendsHeader);
