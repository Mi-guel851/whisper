/**
 * Shared vocabulary for the Friends hub.
 *
 * The four sections are the page's routing unit (they map to `?tab=`), so the
 * union lives here rather than being re-declared in every component that needs
 * to point at one. Nothing in this file imports the page — the direction of
 * dependency is always page → part, never part → page, which is what keeps
 * these pieces reusable and testable on their own.
 */

export type FriendTab = "discover" | "active" | "requests" | "friends";

/** How the roster is ordered. "online" is the default: live presence first. */
export type FriendSort = "online" | "recent" | "name";

/** One row of `find_match_candidates` — the radar's answer. */
export type MatchCandidate = {
  profile_id: string;
  country_code: string | null;
  active_recent: boolean;
};

/** Someone the hub can render a row, tile or sheet for. */
export type HubPerson = {
  id: string;
  name: string;
  avatarUrl: string;
  online: boolean;
  verified: boolean;
};

export const FRIEND_TAB_LABELS: Record<FriendTab, string> = {
  discover: "Discover",
  active: "Active",
  requests: "Requests",
  friends: "Friends",
};
