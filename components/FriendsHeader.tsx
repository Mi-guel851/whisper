"use client";

import { memo, useMemo, type ReactNode } from "react";
import Image from "next/image";
import { useAnonNames } from "@/lib/anonNames";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";

type FriendHeaderProps = {
  friendIds: string[];
  onlineUserIds: string[];
  onSelect?: (friendId: string) => void | Promise<void>;
  /**
   * Rendered at the right end of the strip's own header row.
   *
   * The strip is `sticky top-0`, so on phones it *is* the inbox's header — the
   * one place a wallet pill can sit where a signed-in person reads it every time
   * they open a chat. Optional and unstyled by the host so this component stays
   * about friends; the inbox passes the coin pill, nobody else has to.
   */
  accessory?: ReactNode;
};

function FriendsHeader({ friendIds, onlineUserIds, onSelect, accessory }: FriendHeaderProps) {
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
        <span className="inbox-friends-meta">
          {friends.length > 0 && (
            <span className="inbox-friends-count">
              {friends.length} {friends.length === 1 ? "friend" : "friends"}
            </span>
          )}
          {accessory}
        </span>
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
