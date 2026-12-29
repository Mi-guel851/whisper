"use client";

import type { FeedPost } from "@/lib/feed";
import type { FeedReaction } from "@/shared/feedReactions";

/**
 * Everything a post card or comment needs from the feed page, bundled.
 *
 * Threads are recursive, so a comment three levels down needs the same
 * handlers the root card does. Passing them as one object keeps the recursion
 * readable instead of forwarding a dozen props at every level.
 *
 * WHY LIKES ARE COUNTS AND NOT ROWS
 *
 * This used to carry `likesByPost: Record<string, FeedLike[]>` and every card
 * derived both its total and its own state by scanning that array. That worked
 * while the feed downloaded every like row for every visible post, and it stops
 * working the moment the server does the counting: `public_feed_page` returns
 * `like_count` and `viewer_liked`, and the only way to feed those into an array
 * of rows is to invent rows nobody actually wrote. A synthesized like row is a
 * fake counter dressed as real activity.
 *
 * So the two facts a card needs are the two facts stored: how many, and whether
 * this viewer is one of them. The fallback path fills the same two maps from real
 * rows, so both paths render from identical state.
 */

/**
 * Lifecycle of a photo whisper, from this viewer's side.
 *
 *   locked       the blurred preview, one tap from being spent
 *   loading      the request is in flight
 *   spent        this viewer has had their look; it will not come back
 *   unavailable  expired, removed, or the server refused
 */
export type FeedImageState = "locked" | "loading" | "spent" | "unavailable";

export type FeedController = {
  myId: string;
  replyCost: number;
  /**
   * Resolved once by the page and carried down rather than read per card.
   * `useReducedMotion` in forty cards is forty subscriptions to one media query.
   */
  reducedMotion: boolean;

  /** Authoritative like totals, server-counted on the RPC path. */
  likeCount: Record<string, number>;
  /** Whether this viewer has liked each post. */
  liked: Record<string, boolean>;

  /**
   * REACTIONS (optional — absent means "this database has no reaction column").
   *
   * `reaction` is the viewer's own kind per post. There is no public tally: the
   * row shows the count it always showed, and the distinct kinds stay with the
   * people who chose them. Optional so a second controller (the profile
   * timeline) keeps compiling without pretending it has the data.
   */
  reaction?: Record<string, FeedReaction | null>;
  /** Desired-state write. `null` removes the reader's reaction. */
  onReact?: (postId: string, reaction: FeedReaction | null) => void;

  /**
   * Repost totals and viewer state, from the side query in lib/feedApi
   * (`fetchRepostStates`) — `public_feed_page` was deliberately left
   * untouched, so these arrive a beat after the rows. Absent entries read as
   * zero / false. Pre-migration the device-local mirror in lib/feedLocal is
   * the base instead, so the control works identically either way.
   */
  repostCount: Record<string, number>;
  reposted: Record<string, boolean>;

  /**
   * Saved ids, owned by the page. Null when the saves feature isn't installed,
   * in which case the bookmark slot hides itself (see FeedActionBar).
   */
  savedIds: ReadonlySet<string> | null;

  /**
   * Quoted-post lookups: quoting post id → the quoted row, fetched on demand
   * when a quote scrolls into view. Only holds quotes the page has resolved;
   * a missing entry means "not loaded yet", never "not a quote".
   */
  quotes: Record<string, FeedPost | null>;
  /** Translate requests by post id — bumped by the overflow menu; FeedBody
   *  translates when its own entry changes. Starts absent everywhere. */
  translateNonce: Record<string, number>;

  replyOpen: Record<string, boolean>;
  replyText: Record<string, string>;
  replyAnonymous: Record<string, boolean>;
  replySending: Record<string, boolean>;
  expanded: Record<string, boolean>;
  /** A thread whose replies are being fetched, so the card can say so. */
  threadLoading: Record<string, boolean>;

  /** Live tallies, replacing `poll_counts` once this viewer has voted. */
  pollCounts: Record<string, number[]>;
  /** This viewer's chosen option, 0-based. */
  pollChoice: Record<string, number>;
  /** A vote in flight, so the options can't be double-tapped into a race. */
  pollPending: Record<string, boolean>;

  /** Only holds posts whose state has changed since load; see `FeedImageState`. */
  imageState: Record<string, FeedImageState>;

  onToggleLike: (postId: string) => void;
  /**
   * Open the reply card over the feed (Facebook's comment sheet).
   *
   * Absent on surfaces that have no feed behind them — the permalink page shows
   * the conversation in place, so a dialog there would be a second copy of the
   * page. When it is absent the reply control falls back to the inline
   * composer, which is what every caller had before the sheet existed.
   */
  onOpenReplies?: (postId: string) => void;
  /** Instant repost / undo, optimistic with a server write-through. */
  onToggleRepost: (postId: string) => void;
  /** Opens the repost sheet (repost / quote / dismiss) for a post. */
  onOpenRepost: (post: FeedPost) => void;
  /** Opens the analytics sheet for a post. */
  onOpenAnalytics: (post: FeedPost) => void;
  /** Opens the composer with this post attached as a quote. */
  onQuote: (post: FeedPost) => void;
  /** Saves or unsaves, from the action bar's bookmark slot. */
  onToggleSave: (post: FeedPost) => void;
  onToggleReplyBox: (postId: string) => void;
  onReplyTextChange: (postId: string, value: string) => void;
  onToggleReplyIdentity: (postId: string) => void;
  onRequestSend: (postId: string) => void;
  /** Opens a closed thread, closes an open one. Threads start closed. */
  onToggleThread: (postId: string) => void;
  threadHasMore?: Record<string, boolean>;
  onLoadMoreThread?: (postId: string) => void;
  onRequestDelete: (postId: string) => void;
  onShare: (post: FeedPost) => void;
  onVote: (postId: string, optionIndex: number) => void;
  /**
   * Re-sends a post whose request failed, in place.
   *
   * Optional so the feed degrades on a database or a build without the optimistic
   * path: a card that can't retry is still a card, whereas a required handler that
   * a caller forgot would be a crash.
   */
  onRetryPost?: (postId: string) => void;
  /** Spends this viewer's single look at a photo whisper. */
  onOpenImage: (postId: string) => void;
  /**
   * Opens an ordinary (non-view-once) photo. It spends nothing and writes no
   * receipt, so it is a different action from `onOpenImage` rather than a branch
   * inside it — a claim route called by accident would burn a look.
   */
  onOpenOrdinaryPhoto: (postId: string, photoIndex?: number) => void;
  /**
   * Opens the overflow sheet — copy link, share, report, block, delete.
   *
   * One handler rather than one per item, because the sheet itself is rendered
   * once at page level. A `Modal` inside every card would mean forty portals and
   * forty focus traps mounted to serve one that is open at a time.
   */
  onOpenMenu: (post: FeedPost) => void;

  /**
   * The viewer's relationship to each visible author, server-computed by
   * `friend_states_for` per loaded page. Absent entries read as "none".
   * The client never supplies its own friendship state — this map is the
   * only thing the friend buttons render from.
   */
  friendStates?: Record<string, "none" | "outgoing" | "incoming" | "friends">;
  /** Sends (or re-sends) a friend request to the author, rate-limited
   *  server-side. The page owns the cooldown display. */
  onFriendAction?: (authorId: string) => void;
  /** Filters the feed to a hashtag tapped in a body. Absent on surfaces
   *  without a feed to filter (saved posts), where tags stay inert. */
  onHashtag?: (tag: string) => void;
  /** Jumps to a quoted original. Feed-only; absent elsewhere. */
  onOpenPost?: (postId: string) => void;
  /** The dedicated conversation keeps its own reply composer; feed rows navigate. */
  conversationMode?: boolean;
};

