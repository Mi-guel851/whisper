/**
 * WHO TO FOLLOW — the module X puts in the timeline, and the rules that keep it
 * from suggesting somebody you are already friends with.
 *
 * Whisper's relationship is a friendship, so "Follow" here means the friend
 * request the rest of the app already knows how to send. The server's
 * `find_match_candidates` (202609090003/5) already excludes friends, both
 * directions of a block, and pending requests — but this file does not take
 * that on faith:
 *
 *   • A mixed-version deployment is normal for this app (the native client ships
 *     independently of the SQL), and an older RPC answered `find_match_candidates`
 *     without every exclusion.
 *   • The client is the one place that knows what the PERSON has already done
 *     this session — requested, dismissed.
 *
 * So the same exclusions are re-applied here from the ids the app already
 * fetches (`fetchRelatedUserIds`), and the module shows nothing rather than
 * showing somebody twice. Suggesting an existing friend is the one failure a
 * "who to follow" module is allowed to look stupid for.
 *
 * Pure: no supabase, no react-native, so the rules are unit-tested (the module
 * that renders them cannot be).
 */

/** How many people the in-feed module shows. X shows three. */
export const SUGGESTION_LIMIT = 3;

/**
 * Where the module sits. Zero-based, and deliberately not the top: a timeline
 * that opens with an advert for other people is not a timeline. X puts it a few
 * posts down; so does this.
 */
export const MODULE_SLOT_INDEX = 3;

export type SuggestionCandidate = {
  profile_id: string;
  country_code?: string | null;
  active_recent?: boolean | null;
};

export type SuggestionInput = {
  candidates: readonly SuggestionCandidate[];
  /** The signed-in viewer, never suggested to themselves. */
  viewerId: string | null;
  friendIds: Iterable<string>;
  /** Pending friend requests, EITHER direction (`fetchRelatedUserIds`). */
  pendingIds: Iterable<string>;
  /** Blocks, either direction. */
  blockedIds: Iterable<string>;
  /** People this viewer has just sent a request to, or hidden by hand. */
  requestedIds?: Iterable<string>;
  /** Accounts the module has already introduced and the viewer waved away. */
  dismissedIds?: Iterable<string>;
  limit?: number;
};

/**
 * The people worth showing, in the order the server ranked them.
 *
 * Order is preserved rather than re-sorted: the ranker knows about region and
 * activity, and this function's job is to subtract, never to invent a better
 * order than the one it was handed.
 */
export function filterFollowSuggestions(input: SuggestionInput): SuggestionCandidate[] {
  const limit = input.limit ?? SUGGESTION_LIMIT;
  if (limit <= 0) return [];

  const friends = new Set(input.friendIds);
  const pending = new Set(input.pendingIds);
  const blocked = new Set(input.blockedIds);
  const requested = new Set(input.requestedIds ?? []);
  const dismissed = new Set(input.dismissedIds ?? []);

  const seen = new Set<string>();
  const chosen: SuggestionCandidate[] = [];

  for (const candidate of input.candidates) {
    const id = candidate?.profile_id;
    if (typeof id !== "string" || !id) continue;
    if (id === input.viewerId) continue;
    if (seen.has(id)) continue;

    /* Every reason this person is not a suggestion. */
    if (friends.has(id) || pending.has(id) || blocked.has(id)) continue;
    if (requested.has(id) || dismissed.has(id)) continue;

    seen.add(id);
    chosen.push(candidate);
    if (chosen.length >= limit) break;
  }

  return chosen;
}

/** Is there enough of a timeline to hang the module on yet? */
export function shouldShowModule(rowCount: number, options: { signedIn: boolean; dismissed: boolean }): boolean {
  if (!options.signedIn || options.dismissed) return false;
  return rowCount > MODULE_SLOT_INDEX;
}

/**
 * The second line of a suggestion: only what the app actually knows.
 *
 * X writes "Followed by Ada and 2 others" because it has the graph; we do not
 * have that shape of data, so the line is activity or region, and an empty
 * string when neither is known — a blank line beats an invented one.
 */
export function suggestionReason(candidate: SuggestionCandidate): string {
  if (candidate.active_recent === true) return "Active today";
  const country = candidate.country_code?.trim().toUpperCase();
  if (country && country.length === 2) return `From ${country}`;
  return "";
}

/** Where the "do not show me this again" flag lives, per viewer. */
export function whoToFollowDismissKey(userId: string): string {
  return `whisper:who-to-follow-dismissed:${userId}`;
}

/**
 * What "dismissed" remembers: the people waved away one at a time, and whether
 * the whole module was closed. Two different wishes — "not this person" and
 * "not this module" — and storing them as one list would make the second one
 * forget the first.
 */
export type DismissedState = {
  ids: string[];
  hidden: boolean;
};

/** Parses whatever was on disk, however old or corrupt. */
export function parseDismissed(raw: string | null | undefined): DismissedState {
  if (!raw) return { ids: [], hidden: false };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ids: [], hidden: false };
    const ids = Array.isArray(parsed.ids)
      ? parsed.ids.filter((value: unknown): value is string => typeof value === "string" && value.length > 0)
      : [];
    return { ids, hidden: parsed.hidden === true };
  } catch {
    return { ids: [], hidden: false };
  }
}

/** The exact string `parseDismissed` reads back. */
export function serializeDismissed(state: DismissedState): string {
  return JSON.stringify({ ids: [...new Set(state.ids)], hidden: state.hidden === true });
}
