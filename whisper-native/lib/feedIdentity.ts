import type { FeedPost, Profile } from "./types";

/** Only public-mode optimistic rows may carry the account's public identity. */
export function optimisticFeedIdentity(anonymous: boolean, profile: Pick<Profile, "username" | "display_name" | "avatar_url"> | null | undefined): Pick<FeedPost, "author_username" | "author_display_name" | "author_avatar_url"> {
  return anonymous ? { author_username: null, author_display_name: null, author_avatar_url: null } : {
    author_username: profile?.username ?? null,
    author_display_name: profile?.display_name ?? null,
    author_avatar_url: profile?.avatar_url ?? null,
  };
}
