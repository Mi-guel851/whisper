import { asIdArray, asIdSet } from "./cacheIds";
import { fetchBlockedIds } from "./blocks";
import {
  fetchFriendRows,
  fetchOwnCountryCode,
  fetchRelatedUserIds,
  fetchRequestRows,
  type FriendRequestRow,
  type FriendRow,
  type RelatedUserIds,
} from "./friends";
import { cacheKey, peekCacheSync, writeCache } from "./offlineCache";

/**
 * THE FRIENDS BUNDLE — one read path for the roster, shared by the screen
 * and the background warm (lib/dataWarm.ts).
 *
 * The bundle used to be assembled inside app/friends.tsx, which meant the
 * prefetch could not warm it without copying five queries and the cache
 * shape — and a copy is how a warm and a screen drift apart. Now the screen
 * and the warm call the same fetch and write the same envelope under the
 * same key, so whichever runs first paints the other.
 */

/**
 * The related-id sets as they exist *on disk*.
 *
 * A `Set` does not survive `JSON.stringify` — it serialises as `{}` — and this
 * bundle used to cache three of them. The next cold launch hydrated those empty
 * objects, the first render called `blockedIds.has(...)` on one, and the whole
 * screen died with "undefined is not a function" before a row could paint. That
 * was the friends crash: not an import, not a package — a `Set` that the cache
 * turned into `{}` and the render still believed.
 */
export type CachedRelatedIds = { friendIds: string[]; pendingIds: string[]; blockedUserIds: string[] };

/** The friends hub's cached bundle — one entry per account, not per tab. */
export type FriendsCache = {
  friends: FriendRow[];
  incoming: FriendRequestRow[];
  outgoing: FriendRequestRow[];
  /** `CachedRelatedIds` — arrays, because Sets do not survive JSON. */
  related: CachedRelatedIds | null;
  blocked: string[];
  countryCode: string | null;
};

/** The live bundle, Sets intact. */
export type FriendsBundle = {
  friends: FriendRow[];
  incoming: FriendRequestRow[];
  outgoing: FriendRequestRow[];
  related: RelatedUserIds;
  blocked: string[];
  countryCode: string | null;
};

/** Cache → state. Tolerates the array form and the `{}` an older build wrote. */
export function relatedFromCache(saved: CachedRelatedIds | null | undefined): RelatedUserIds | null {
  if (!saved) return null;
  return {
    friendIds: asIdSet(saved.friendIds),
    pendingIds: asIdSet(saved.pendingIds),
    blockedUserIds: asIdSet(saved.blockedUserIds),
  };
}

/** State → cache. `asIdArray` is what keeps the ids on disk. */
export function relatedToCache(related: RelatedUserIds | null): CachedRelatedIds | null {
  if (!related) return null;
  return {
    friendIds: asIdArray(related.friendIds),
    pendingIds: asIdArray(related.pendingIds),
    blockedUserIds: asIdArray(related.blockedUserIds),
  };
}

export function friendsCacheKey(userId: string): string {
  return cacheKey("friends", userId);
}

/** Age of the cached bundle in ms, or null when nothing is cached. */
export function friendsCacheAgeMs(userId: string): number | null {
  return peekCacheSync<FriendsCache>(friendsCacheKey(userId))?.age ?? null;
}

/** The five roster reads, in parallel — the screen's refresh, verbatim. */
export async function fetchFriendsBundle(userId: string): Promise<FriendsBundle> {
  const [friends, requests, related, countryCode, blockedRows] = await Promise.all([
    fetchFriendRows(userId),
    fetchRequestRows(userId),
    fetchRelatedUserIds(userId),
    fetchOwnCountryCode(userId),
    fetchBlockedIds(userId),
  ]);
  return {
    friends,
    incoming: requests.incoming,
    outgoing: requests.outgoing,
    related,
    blocked: [...blockedRows],
    countryCode,
  };
}

/** Persist a bundle under the screen's key, in the screen's shape. */
export function writeFriendsBundleCache(userId: string, bundle: FriendsBundle): void {
  void writeCache<FriendsCache>(friendsCacheKey(userId), {
    friends: bundle.friends,
    incoming: bundle.incoming,
    outgoing: bundle.outgoing,
    related: relatedToCache(bundle.related),
    blocked: bundle.blocked,
    countryCode: bundle.countryCode,
  });
}
