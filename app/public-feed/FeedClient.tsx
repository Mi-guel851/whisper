"use client";
import { useLocalePreferences } from "@/lib/localePreferences";
import { FeedEntranceScope } from "@/components/feed/FirstFeedEntrance";

import { withOperationDeadline } from "@/shared/operationDeadline";
import { createRemovalLedger, subtreeIds } from "@/shared/optimisticRemoval";
import { useOpenedActivity } from "@/lib/useOpenedActivity";
import {
  nextFeedRefreshSeed,
  readFeedVisitMemory,
  refreshedFeedRows,
  rememberFeedVisit,
} from "@/shared/feedRefresh";

import { appendRootWindow, retainRootContexts } from "@/shared/feedWindow";
import {
  fetchRecommendedFeedPage,
  queueFeedInterestEvents,
  type RecommendationCursor,
} from "@/lib/feedRecommendations";
import { withRequestDeadline } from "@/lib/requestDeadline";
import { FeedReplySheet } from "@/components/feed/FeedReplySheet";
import { areReactionsAvailable, fetchMyReactions, writeFeedReaction } from "@/lib/feedReactions";
import { nextReaction, type FeedReaction } from "@/shared/feedReactions";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowDown, ArrowLeft, ArrowUp, Loader2, MessageSquareDashed, SearchX } from "lucide-react";
import BottomNavigation from "@/components/BottomNavigation";
import SignUpGate from "@/components/feed/SignUpGate";
import ConfirmDialog from "@/components/ConfirmDialog";
import EmptyState from "@/components/ui/EmptyState";
import FeedPostCard from "@/components/feed/FeedPostCard";
import FeedTabs from "@/components/feed/FeedTabs";
import FeedTopBar from "@/components/feed/FeedTopBar";
import FeedDrawer from "@/components/feed/FeedDrawer";
import FeedFab from "@/components/feed/FeedFab";
import FeedSearchExplore from "@/components/feed/FeedSearchExplore";
import FeedSearchBar from "@/components/feed/FeedSearchBar";
import FeedSearchFilters from "@/components/feed/FeedSearchFilters";
import FeedComposerSheet from "@/components/feed/FeedComposerSheet";
import { type ComposerDraft } from "@/components/feed/FeedComposer";
import { useCreatorAccess } from "@/lib/useCreatorAccess";
import FeedSkeleton from "@/components/feed/FeedSkeleton";
import FeedPhotoViewer from "@/components/feed/FeedPhotoViewer";
import FeedPostMenu from "@/components/feed/FeedPostMenu";
import FeedShareSheet, { feedPostUrl } from "@/components/feed/FeedShareSheet";
import FeedRepostSheet from "@/components/feed/FeedRepostSheet";
import FeedAnalyticsSheet from "@/components/feed/FeedAnalyticsSheet";
import FeedReportSheet from "@/components/feed/FeedReportSheet";
import type { FeedController, FeedImageState } from "@/components/feed/types";
import { supabase } from "@/lib/supabase/client";
import { hydrateMissingFeedLikes, readPostLikeSnapshot, writeFeedLike } from "@/lib/feedLikes";
import { safeErrorMessage } from "@/lib/safeErrorMessage";
import { useToast } from "@/components/ToastProvider";
import {
  CLOUDINARY_FOLDERS,
  CloudinaryUploadError,
  discardCloudinaryUpload,
  uploadManyToCloudinary,
} from "@/lib/cloudinary";
import {
  buildPostTree,
  dailyQuestionFor,
  diversifyFeedPage,
  FEED_SORTS,
  FEED_TOPICS,
  PUBLIC_FEED_TTL_MS,
  rankFeedPosts,
  type FeedLike,
  type FeedPost,
  type FeedPostNode,
  type FeedSort,
  type FeedTopic,
} from "@/lib/feed";
import { ordinaryPhotoUrl } from "@/lib/feedPhotoMode";
import {
  FEED_PAGE_SIZE,
  withFeedAuthorIdentity,
  blockAuthor,
  fetchFeedPage,
  fetchLikes,
  fetchNewerPosts,
  fetchPostById,
  fetchPostsByIds,
  fetchRandomPost,
  fetchSpotlight,
  fetchThread,
  invalidateThreadReads,
  fetchConversationPage,
  type ConversationCursor,
  fetchSavedIds,
  fetchQuoteRefs,
  fetchRepostStates,
  areRepostsAvailable,
  toggleRepost as writeRepost,
  toggleSave,
  reportPost,
  votePoll,
  type FeedQuery,
  type ReportReason,
} from "@/lib/feedApi";
import {
  confirmServerRepost,
  dismissRepostLocal,
  flipLocalRepost,
  hidePostLocal,
  isPostHidden,
  subscribeFeedLocal,
} from "@/lib/feedLocal";
import { optimisticVote } from "@/lib/feedState";
import { tempId } from "@/lib/tempId";
import { FEED_PHOTO_POST_COST, FEED_POST_COST, FEED_REPLY_COST, feedPostCost } from "@/lib/coins";
import { useMembership } from "@/lib/membership";
import { feedPhotoLimitFor, feedTextLimitFor } from "@/shared/membership";
import { requireOnline, isOnline } from "@/lib/offline";
import { useAnonNames } from "@/lib/anonNames";
import { tween } from "@/lib/motion";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import useHideOnScroll from "@/lib/useHideOnScroll";
import { vibrate, HAPTIC } from "@/lib/haptics";

import {
  fetchFriendStates,
  fetchMyVerificationStatus,
  fetchMyVerificationStatusRpc,
  fetchVerifiedAuthors,
  sendFriendRequest,
} from "@/lib/verification";

/**
 * The Public Feed.
 *
 * This page is the orchestrator and almost nothing else: the timeline, the
 * composer, the discovery strip, the sheets and the photo viewer are all their
 * own components under components/feed/, and everything that talks to Supabase
 * lives in lib/feedApi. What is left here is the state those pieces share and the
 * handful of decisions that only make sense at page level.
 *
 * TWO READ PATHS, ONE RENDER
 *
 * On a database with the premium feed migration, `public_feed_page` does the
 * ranking, filtering, counting and blocking in one round trip and this page
 * paginates it ten roots at a time. Without that migration the page falls back to
 * the original whole-window table read and does the same work in the browser via
 * `rankFeedPosts`, paginating the array instead of the query. `mode` says which
 * one is live. Both fill the same state, so the components below never branch.
 *
 * WHY THE SHEETS LIVE HERE
 *
 * One overflow sheet, one share sheet, one report sheet, one photo viewer — each
 * mounted once and pointed at whichever post was tapped. A `Modal` inside every
 * card would mean forty portals and forty focus traps to serve the one that is
 * open.
 *
 * WHAT IS OPTIMISTIC AND WHAT IS NOT
 *
 * Likes are optimistic, because a like is a fact the client already knows: it is
 * my own row and the count moves by exactly one. Poll tallies are not, because a
 * total is only knowable server-side — so the option shows a pending state and
 * the real counts arrive with the response. Guessing at them would put a number
 * on screen that nobody wrote.
 */

/* Replies are free and posting is what costs — see lib/coins.ts for why. */

/**
 * Strips `image_path` and settles `has_image`.
 *
 * Realtime payloads carry every column of the inserted row, including the
 * storage key, and there is no reason for that key to sit in client state: the
 * bytes come from /api/feed/photo by post id. `has_image` is derived where it is
 * absent, which is exact — the API route refuses a photo without a preview, so
 * "has a preview" and "has a photo" are the same fact.
 */
function sanitize(row: FeedPost): FeedPost {
  const copy: Record<string, unknown> = { ...row };
  delete copy.image_path;
  copy.has_image = row.has_image ?? Boolean(row.image_preview);
  return copy as unknown as FeedPost;
}

/** Merges rows by id, keeping fields the incoming row doesn't carry. */
function mergeRows(current: FeedPost[], incoming: FeedPost[]): FeedPost[] {
  if (!incoming.length) return current;
  const byId = new Map(current.map((post) => [post.id, post]));
  for (const row of incoming) {
    const existing = byId.get(row.id);
    byId.set(row.id, existing ? { ...existing, ...row } : row);
  }
  return Array.from(byId.values());
}

export default function PublicFeedPage({ focusId, searchPage = false }: { focusId?: string; searchPage?: boolean }) {
  const router = useRouter();
  const isConversation = Boolean(focusId);
  const { showToast } = useToast();
  /* Resolved once here and passed down through the controller. Forty cards each
     subscribing to the same media query is forty listeners for one boolean.

     `useSafeReducedMotion` rather than Framer's `useReducedMotion`: this value
     decides `initial` transforms and whether decorative elements mount at all, so
     reading the media query during the hydration render — which is what Framer's
     hook does — disagrees with the server HTML and throws the whole tree away for
     exactly the users who asked for less work. See lib/useSafeReducedMotion.ts. */
  const reducedMotion = useSafeReducedMotion();
  /* Display-only: decides whether the drawer offers the official-post entry.
     Answered by the database per session; never cached in storage. */
  const { isCreator } = useCreatorAccess();

  const [myId, setMyId] = useState("");
  useOpenedActivity(myId, undefined, true);
  const [username, setUsername] = useState("");
  const [ready, setReady] = useState(false);
  /* Resolved means "we know whether there is a session", not "there is one".
     Without it a guest would be indistinguishable from the half-second before
     the session read finishes, and the sign-up gate would fire on the first tap
     of a signed-in reader's session. */
  const [authResolved, setAuthResolved] = useState(false);
  /* What the guest tried to do, so the prompt can say it in their words
     ("Sign up to like this") rather than a generic wall. */
  const [gateAction, setGateAction] = useState<string | null>(null);
  const isGuest = authResolved && !myId;

  /**
   * The line between reading and writing.
   *
   * Returns true when the action may proceed. For a guest it opens the sign-up
   * prompt instead and returns false, so the caller's only job is the early
   * return — every handler below reads as one guard, and there is exactly one
   * place that decides what an account is required for.
   *
   * `authResolved` matters: before the session read finishes, `myId` is empty
   * for a signed-in reader too, and gating on that would show the prompt to
   * someone who is already signed in and tapped in the first 200ms.
   */
  const requireAccount = useCallback(
    (action: string) => {
      if (!authResolved) return false;
      if (myId) return true;
      setGateAction(action);
      return false;
    },
    [authResolved, myId]
  );

  const [sort, setSort] = useState<FeedSort>(searchPage ? "trending" : "for_you");
  const [topic, setTopic] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  /* Search is a control, not a permanent row. Collapsed by default so the first
     paint is the feed rather than a stack of chrome; forced open whenever a term
     is applied, so the box that owns the filter is always the box you can see. */
  const [searchOpen, setSearchOpen] = useState(searchPage);

  const removals = useMemo(() => createRemovalLedger<FeedPost>(), [myId]);
  const currentRemovalScope = useRef(removals); useLayoutEffect(() => { currentRemovalScope.current = removals; }, [removals]);
  const [posts, setRawRows] = useState<FeedPost[]>([]);
  const setPosts = useCallback((action: FeedPost[] | ((rows: FeedPost[]) => FeedPost[])) => {
    setRawRows(current => removals.filter(typeof action === "function" ? action(current) : action));
  }, [removals]);
  const [rootOrder, setRootOrder] = useState<string[]>([]);
  const [mode, setMode] = useState<"rpc" | "fallback" | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [visibleCount, setVisibleCount] = useState(FEED_PAGE_SIZE);
  const [loading, setLoading] = useState(true);
  const [feedLoadError, setFeedLoadError] = useState(false);
  const [feedRetry, setFeedRetry] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const pullStart = useRef<number | null>(null);
  const pullDistanceRef = useRef(0);
  const refreshingRef = useRef(false);
  /* Object URLs live only in this tab. A temp id has no working photo endpoint.
   * Revoke after confirmation or on unmount; failed posts retain their photo
   * through Retry rather than showing a broken frame. */
  const localPhotos = useRef(new Map<string, string[]>());
  useEffect(() => () => {
    for (const urls of localPhotos.current.values()) urls.forEach(URL.revokeObjectURL);
    localPhotos.current.clear();
  }, []);
  const [threadUnavailable, setThreadUnavailable] = useState(false);

  const [likeCount, setLikeCount] = useState<Record<string, number>>({});
  const [liked, setLiked] = useState<Record<string, boolean>>({});
  /* REACTIONS — the same row as the like, one column wider. `reaction` is the
     viewer's own kind, and it is all the feed renders: there is no public tally
     strip, so no aggregate read is needed either. Absent keys read as "no
     reaction", which is exactly the pre-reactions feed, so a database without
     the migration renders the plain heart. */
  const [reaction, setReaction] = useState<Record<string, FeedReaction | null>>({});
  const [likeRows, setLikeRows] = useState<FeedLike[]>([]);

  const [replyOpen, setReplyOpen] = useState<Record<string, boolean>>({});
  /* The reply card: which whisper's conversation is open over the feed, if any.
     Facebook's gesture — the post, its replies and a box, over the timeline —
     instead of routing away to /post/<id> for one answer. */
  const [replySheetId, setReplySheetId] = useState<string | null>(null);
  const [replyTextMap, setReplyTextMap] = useState<Record<string, string>>({});
  const [replyAnonymousMap, setReplyAnonymousMap] = useState<Record<string, boolean>>({});
  const [replySendingMap, setReplySendingMap] = useState<Record<string, boolean>>({});
  const [expandedThreads, setExpandedThreads] = useState<Record<string, boolean>>({});
  const [threadLoading, setThreadLoading] = useState<Record<string, boolean>>({});

  const [pollCounts, setPollCounts] = useState<Record<string, number[]>>({});
  const [pollChoice, setPollChoice] = useState<Record<string, number>>({});
  const [pollPending, setPollPending] = useState<Record<string, boolean>>({});

  const [imageState, setImageState] = useState<Record<string, FeedImageState>>({});
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoGallery, setPhotoGallery] = useState<{ postId: string; index: number; count: number } | null>(null);
  /* Which kind of photo the viewer is holding open, so its one line of copy can
     tell the truth: a whisper's look is spent, an ordinary photo's is not. Set by
     both open paths, below. */
  const [photoViewOnce, setPhotoViewOnce] = useState(true);

  /* Verification still decides the badge-only affordances (featuring a post),
     but the composer's SIZE is the membership's: Free posts one photo and up to
     650 characters, Premium and Gold attach ten photos and write without a
     ceiling (2026-11-18). The route re-derives the same answer from its own
     RPCs, so these numbers only decide what the author SEES. */
  const [myVerified, setMyVerified] = useState(false);
  const { state: membership } = useMembership();
  const membershipTier = membership?.tier ?? "free";
  const maxFeedPhotos = feedPhotoLimitFor(membershipTier);
  const maxFeedChars = feedTextLimitFor(membershipTier);
  /* Posting cooldown: remaining seconds, seeded from the server's
     retry_after_seconds and ticked down locally for display. The authority is
     public.rate_limits — a stale display here costs nothing, the next request
     gets the honest answer. */
  const [cooldownRemaining, setCooldownRemaining] = useState(0);
  /* Viewer -> author relationship per loaded page, server-computed. */
  const [friendStates, setFriendStates] = useState<
    Record<string, "none" | "outgoing" | "incoming" | "friends">
  >({});

  const [menuPost, setMenuPost] = useState<FeedPost | null>(null);
  /*
   * Which posts the viewer has saved, and whether saving exists at all.
   *
   * A Set rather than a per-post flag on the row: a save is the viewer's private
   * state, not a property of the post, and the RPC that reads it takes a page of ids
   * at once. `savesOn` is null until the first call answers — the menu row stays
   * hidden rather than flickering in on a database without the migration.
   */
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [savesOn, setSavesOn] = useState<boolean | null>(null);
  const [sharePost, setSharePost] = useState<FeedPost | null>(null);
  /* Repost totals + viewer state, seeded per page by `seedRepostsAndQuotes`. */
  const [repostCount, setRepostCount] = useState<Record<string, number>>({});
  const [reposted, setReposted] = useState<Record<string, boolean>>({});
  /* Quoting post id → the quoted row (null = known gone, absent = loading). */
  const [quotes, setQuotes] = useState<Record<string, FeedPost | null>>({});
  /* Menu-requested translations, one nonce per post — see FeedBody. */
  const [translateNonce, setTranslateNonce] = useState<Record<string, number>>({});
  const [repostTarget, setRepostTarget] = useState<FeedPost | null>(null);
  const [analyticsTarget, setAnalyticsTarget] = useState<FeedPost | null>(null);
  const [quoteTarget, setQuoteTarget] = useState<{ id: string; authorId: string; body: string } | null>(null);
  /* Bumped whenever device-local feed state changes, so hidden posts leave. */
  const [localVersion, setLocalVersion] = useState(0);
  const [reportTarget, setReportTarget] = useState<FeedPost | null>(null);
  const [reporting, setReporting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

  const [spotlight, setSpotlight] = useState<FeedPost | null>(null);
  const [surprising, setSurprising] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [pendingNew, setPendingNew] = useState<string[]>([]);

  const [prefillNonce, setPrefillNonce] = useState(0);
  const [prefillBody, setPrefillBody] = useState("");
  const [prefillTopic, setPrefillTopic] = useState<FeedTopic | null>(null);
  const [prefillPoll, setPrefillPoll] = useState(false);

  /* The two surfaces the X layout replaces the old stacked chrome with. Both are
     page state rather than component state because more than one control opens
     each: the avatar and the attention dot both open the drawer, and the FAB, the
     empty state, the Daily Question and the drawer's poll row all open the
     composer. */
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);

  /*
   * The top bar retracts on the way down the timeline and comes back the moment
   * the reader turns around, leaving the tab row as the top edge. See
   * lib/useHideOnScroll.ts for the gesture handling.
   *
   * The hook reports scroll direction only; the exceptions are composed here.
   * Search, because the field's toggle lives *in* the bar — retracting it hides
   * the only way to close a filter that is currently emptying the feed. The
   * drawer and the composer, so momentum still in flight when a surface opens
   * cannot finish retracting the bar behind it, which would leave it missing on
   * dismiss. Reduced motion is the hook's own `enabled`, since that one is
   * permanent for the session rather than a passing state.
   */
  const scrolledAway = useHideOnScroll({ enabled: !reducedMotion });
  const chromeHidden = scrolledAway && !searchOpen && !drawerOpen && !composerOpen;

  /* Whether this user has already answered today's question, so the drawer button
     only carries a dot while there is genuinely something new behind it. Derived
     from what is already loaded — no extra query — by looking for one of their own
     posts on today's question topic since the question rolled over at 00:00 UTC. */
  const answeredToday = useMemo(() => {
    if (!myId) return false;
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const cutoff = dayStart.getTime();
    return posts.some(
      (post) =>
        post.author_id === myId &&
        post.topic === "question" &&
        new Date(post.created_at).getTime() >= cutoff
    );
  }, [posts, myId]);

  const ownLink = username ? `/u/${username}` : "";
  /* One id, so this is a cache read in every case but the first. The drawer shows
     the poster their own generated identity — the same one their posts carry, which
     is the only name that means anything on an anonymous feed. */
  const anonName = useAnonNames([myId]);
  const dailyQuestion = useMemo(() => dailyQuestionFor(), []);
  const query = useMemo<FeedQuery>(() => ({ sort, topic, search }), [sort, topic, search]);

  /* ---------------------------------------------------------------------
     Synchronous mirrors. Handlers read these instead of state so a tap
     resolves against the current value rather than the one from the render
     that created the closure.
     --------------------------------------------------------------------- */
  const myIdRef = useRef("");
  const postsRef = useRef<FeedPost[]>([]);
  const loadedPostIds = useMemo(() => new Set(posts.map(post => post.id)), [posts]);
  const loadedPostIdsRef = useRef(loadedPostIds); useLayoutEffect(() => { loadedPostIdsRef.current = loadedPostIds; }, [loadedPostIds]);
  const likedRef = useRef<Record<string, boolean>>({});
  const likeCountRef = useRef<Record<string, number>>({});
  /** One write per post. A double tap while a request is in flight must not
      send an unlike before the first insert has committed. */
  const likesInFlight = useRef<Set<string>>(new Set());
  const repostedRef = useRef<Record<string, boolean>>({});
  /** Posts with a repost write in flight, so a hydration cannot overwrite the
      optimistic flip with a row it read before the write landed. */
  const repostsInFlight = useRef<Set<string>>(new Set());
  const expandedRef = useRef<Record<string, boolean>>({});
  const modeRef = useRef<"rpc" | "fallback" | null>(null);
  const threadsLoaded = useRef<Set<string>>(new Set());
  const threadCursors = useRef(new Map<string, ConversationCursor | null>());
  const [threadHasMore, setThreadHasMore] = useState<Record<string, boolean>>({});
  const threadRequests = useRef(new Set<string>());
  const recommendation = useRef<RecommendationCursor | null>(null);
  const pageOffset = useRef(0);
  const feedReadGeneration = useRef(0);
  const scrollAnchor = useRef<{id:string;top:number}|null>(null);
  useLayoutEffect(() => {
    const anchor = scrollAnchor.current; scrollAnchor.current = null;
    if (!anchor) return;
    const element = document.querySelector<HTMLElement>(`[data-post-id="${anchor.id}"]`);
    if (element) window.scrollBy(0, element.getBoundingClientRect().top - anchor.top);
  }, [posts]);
  useEffect(() => {
    const keep = loadedPostIdsRef.current;
    const prune = <T,>(value: Record<string,T>): Record<string,T> => {
      const keys = Object.keys(value);
      return keys.every(id => keep.has(id) || likesInFlight.current.has(id) || repostsInFlight.current.has(id))
        ? value : Object.fromEntries(Object.entries(value).filter(([id]) => keep.has(id) || likesInFlight.current.has(id) || repostsInFlight.current.has(id)));
    };
    setLikeCount(prune); setLiked(prune); setRepostCount(prune); setReposted(prune); setQuotes(prune);
    setReplyOpen(prune); setReplyTextMap(prune); setReplyAnonymousMap(prune); setReplySendingMap(prune);
    setExpandedThreads(prune); setThreadHasMore(prune); setThreadLoading(prune); setTranslateNonce(prune);
    setLikeRows(current => current.filter(row => keep.has(row.post_id)));
    for (const id of threadsLoaded.current) if (!keep.has(id)) threadsLoaded.current.delete(id);
    for (const id of threadCursors.current.keys()) if (!keep.has(id)) threadCursors.current.delete(id);
  }, [rootOrder]);
  const imageStateRef = useRef<Record<string, FeedImageState>>({});
  const pollPendingRef = useRef<Record<string, boolean>>({});
  /* The choice and tallies the NEXT tap should read, written synchronously on
     every tap so the optimistic step and its rollback both start from the
     state the previous tap produced — the same rule as `likedRef`. */
  const pollChoiceRef = useRef<Record<string, number>>({});
  const pollCountsRef = useRef<Record<string, number[]>>({});
  const seenRandom = useRef<string[]>([]);
  const noticeShown = useRef(false);
  /* The query, mirrored for the same reason: the realtime handler is created
     once and must not decide whether a new post may be prepended by consulting
     the sort that was active when it subscribed. */
  const sortRef = useRef(sort);
  const topicRef = useRef(topic);
  const searchRef = useRef(search);

  useEffect(() => { myIdRef.current = myId; }, [myId]);
  useEffect(() => { postsRef.current = posts; }, [posts]);
  useEffect(() => { likedRef.current = liked; }, [liked]);
  /* The reaction write needs last frame's kind, not last render's — the same
     reason `likedRef` exists. */
  const reactionRef = useRef<Record<string, FeedReaction | null>>({});
  useEffect(() => { reactionRef.current = reaction; }, [reaction]);
  useEffect(() => { likeCountRef.current = likeCount; }, [likeCount]);
  useEffect(() => { repostedRef.current = reposted; }, [reposted]);
  useEffect(() => { expandedRef.current = expandedThreads; }, [expandedThreads]);
  useEffect(() => { modeRef.current = mode; }, [mode]);
  useEffect(() => { imageStateRef.current = imageState; }, [imageState]);
  useEffect(() => { pollPendingRef.current = pollPending; }, [pollPending]);
  useEffect(() => { pollChoiceRef.current = pollChoice; }, [pollChoice]);
  useEffect(() => { pollCountsRef.current = pollCounts; }, [pollCounts]);
  useEffect(() => { sortRef.current = sort; }, [sort]);
  useEffect(() => { topicRef.current = topic; }, [topic]);
  useEffect(() => { searchRef.current = search; }, [search]);

  // Visible-exposure recording is shared by all FeedPostCard surfaces.
  /**
   * Applies authoritative counts from the database to the feed rows.
   *
   * Uses the max of the value already on screen and the one the database just
   * confirmed, so a stale or out-of-order realtime payload can never roll a
   * counter backwards — a view count only ever moves up, exactly as the server
   * counts it.
   */
  const applyViewCounts = useCallback((counts: { post_id: string; view_count: number }[]) => {
    if (!counts.length) return;
    const byId = new Map(counts.map((c) => [c.post_id, c.view_count]));
    setPosts((current) =>
      current.map((post) => {
        const fresh = byId.get(post.id);
        if (fresh === undefined) return post;
        const currentCount = post.view_count ?? 0;
        // Keep the larger: the server is the source of truth.
        return fresh > currentCount ? { ...post, view_count: fresh } : post;
      })
    );
  }, []);


  /* ---------------------------------------------------------------------
     Verification + friend states + posting cooldown
     --------------------------------------------------------------------- */

  /**
   * Batched friend states for one loaded page of posts. Server-computed by
   * `friend_states_for` — the buttons below never render a client-invented
   * friendship. Fails quiet: no states means every button reads "+".
   */
  const refreshFriendStates = useCallback(async (rows: FeedPost[]) => {
    /* A guest has no friendships to ask about, and `friend_states_for` answers
       as `anon` — which is a wasted round trip per page on a public feed. */
    if (!myIdRef.current) return;
    const authors = Array.from(
      new Set(rows.map((row) => row.author_id).filter((id) => id && id !== myIdRef.current))
    );
    if (authors.length === 0) return;
    const states = await fetchFriendStates(authors);
    if (states.size === 0) return;
    setFriendStates((current) => {
      const next = { ...current };
      for (const [authorId, state] of states) next[authorId] = state;
      return next;
    });
  }, []);

  /** Send a friend request through the rate-limited route and mirror the
   *  server's answer locally: pending on success, countdown on 429. */
  const onFriendAction = useCallback(
    async (authorId: string) => {
      if (!requireAccount("add friends")) return;
      const result = await sendFriendRequest(authorId);
      if (result.ok) {
        setFriendStates((current) => ({ ...current, [authorId]: "outgoing" }));
        showToast(result.duplicate ? "Already sent — it's still waiting for them." : "Friend request sent.", {
          variant: "success",
        });
        return;
      }
      if (!result.ok && result.rateLimited) {
        setCooldownRemaining(result.retryAfterSeconds);
        showToast(
          "Slow down! You're sending friend requests too quickly. Try again shortly.",
          { variant: "error" }
        );
        return;
      }
      showToast(result.ok ? "" : (result as { error?: string }).error ?? "Friend request failed.", {
        variant: "error",
      });
    },
    [requireAccount, showToast]
  );

  /* The cooldown clock: while a count is live, tick once a second so the
     composer's countdown stays honest. The timer restarts when a cooldown
     BEGINS (0 -> N), not on every tick. */
  const coolingDown = cooldownRemaining > 0;
  useEffect(() => {
    if (!coolingDown) return;
    const timer = window.setInterval(() => {
      setCooldownRemaining((current) => {
        if (current <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return current - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [coolingDown]);

  const cooldownSeconds = cooldownRemaining;

  /* ---------------------------------------------------------------------
     Reading the feed
     --------------------------------------------------------------------- */

  /** Seeds the like maps so an optimistic toggle has a real base to move from. */
  const seedLikes = useCallback((rows: FeedPost[]) => {
    setLikeCount((current) => {
      let changed = false;
      const next = { ...current };
      for (const row of rows) {
        if (likesInFlight.current.has(row.id)) continue;
        if (typeof row.like_count === "number" && next[row.id] !== row.like_count) {
          next[row.id] = row.like_count;
          changed = true;
        }
      }
      return changed ? next : current;
    });
    setLiked((current) => {
      let changed = false;
      const next = { ...current };
      for (const row of rows) {
        if (likesInFlight.current.has(row.id)) continue;
        if (typeof row.viewer_liked === "boolean" && next[row.id] !== row.viewer_liked) {
          next[row.id] = row.viewer_liked;
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, []);

  /**
   * Seeds the viewer's own reaction for a page of rows.
   *
   * ONE narrow read, skipped entirely once the database is known to lack the
   * migration — the feed then keeps the heart it always had rather than asking
   * once per page forever. A post whose write is in flight keeps its optimistic
   * value, so a slow read never undoes a press.
   */
  const seedReactions = useCallback(async (rows: FeedPost[]) => {
    const ids = rows.map((row) => row.id).filter((id) => !id.startsWith("pending-"));
    if (!ids.length || areReactionsAvailable() === false) return;

    /* Reactions are decoration on the like row: a failing read leaves the plain
       heart and the page keeps rendering. */
    let mine: Record<string, FeedReaction> = {};
    try {
      mine = await fetchMyReactions(ids, myIdRef.current);
    } catch (error) {
      console.warn("[feed] Reaction seeding skipped:", error instanceof Error ? error.message : String(error));
      return;
    }

    if (areReactionsAvailable() === false) return;

    if (Object.keys(mine).length) {
      setReaction((current) => {
        const next = { ...current };
        for (const [id, kind] of Object.entries(mine)) {
          if (likesInFlight.current.has(id)) continue;
          next[id] = kind;
        }
        return next;
      });
    }
  }, []);

  /* Device-local hides and repost mirrors re-render the timeline. Subscribed
     once; the version is the only state, so the subscription is trivially
     cheap and never re-fires a network request. */
  useEffect(() => subscribeFeedLocal(() => setLocalVersion((version) => version + 1)), []);

  /**
   * Seeds repost state and quote embeds for freshly loaded rows.
   *
   * Both arrive as side queries because `public_feed_page` keeps its shape.
   * Reposts fall back to the device mirror when the table is missing, so the
   * control works identically pre-migration; quotes resolve their originals
   * from rows already on screen first, and fetch only what's missing. A quoted
   * post that fails to load is stored as null — known gone — rather than
   * retried on every render.
   */
  const seedRepostsAndQuotes = useCallback(async (rows: FeedPost[]) => {
    const ids = rows.map((row) => row.id).filter((id) => !id.startsWith("pending-"));
    if (ids.length === 0) return;

    const states = await fetchRepostStates(ids, myIdRef.current);

    /* When the table answered, its rows are the truth and the device mirror is
       repaired to match. The mirror exists only for databases without
       `public_feed_reposts`; letting it win produced the bug this replaced — a
       post kept rendering "Reposted" with no row behind it, so the next tap took
       the undo branch (a delete of nothing) instead of inserting, and the repost
       never registered anywhere but this device.

       Only meaningful once we know who the viewer is: without an id every post
       would read as "not mine" and the mirror would be wiped for no reason. */
    const serverTruth = areRepostsAvailable() === true && Boolean(myIdRef.current);

    setRepostCount((current) => {
      const next = { ...current };
      for (const id of ids) {
        if (repostsInFlight.current.has(id)) continue;
        if (serverTruth) next[id] = states.counts[id] ?? 0;
        else if (next[id] === undefined) next[id] = 0;
      }
      return next;
    });

    const nextReposted = { ...repostedRef.current };
    for (const id of ids) {
      if (repostsInFlight.current.has(id)) continue;
      const mine = serverTruth ? states.mine.has(id) : false;
      nextReposted[id] = mine;
      /* Pre-migration nothing changed; post-migration this drops a stale local
         repost so the control and the table agree. */
      if (serverTruth) confirmServerRepost(id, mine);
    }
    repostedRef.current = nextReposted;
    setReposted(nextReposted);

    const refs = await fetchQuoteRefs(ids);
    const refEntries = Object.entries(refs);
    if (refEntries.length === 0) return;

    /* Stamp the refs onto the rows so cards know they're quotes. */
    setPosts((current) =>
      current.map((post) =>
        refs[post.id] && !post.quote_post_id ? { ...post, quote_post_id: refs[post.id] } : post
      )
    );

    /* Resolve the originals: from screen first, network only for the rest. */
    const onScreen = new Map(postsRef.current.map((post) => [post.id, post]));
    const missing = [...new Set(refEntries.map(([, quotedId]) => quotedId))].filter(
      (quotedId) => !onScreen.has(quotedId)
    );
    const fetched = new Map((await fetchPostsByIds(missing)).map(row => [row.id, sanitize(row)]));
    setQuotes((current) => {
      const next = { ...current };
      const retained = new Set(postsRef.current.map(post => post.id));
      for (const [quotingId, quotedId] of refEntries) {
        if (!retained.has(quotingId)) continue;
        if (next[quotingId] === undefined) {
          next[quotingId] = onScreen.get(quotedId) ?? fetched.get(quotedId) ?? null;
        }
      }
      return next;
    });
  }, []);

  const {feedKey:localeFeedKey} = useLocalePreferences();
  const loadPage = useCallback(
    async (offset: number, replace: boolean, refresh?: { previousTop: string[]; newer: Promise<FeedPost[]> }) => {
      const generation = replace ? ++feedReadGeneration.current : feedReadGeneration.current;
      const personalized = Boolean(myIdRef.current) && query.sort === "for_you" && !query.topic && !query.search.trim();
      const pageSize = replace && refresh ? FEED_PAGE_SIZE * 2 : FEED_PAGE_SIZE;
      const response = personalized
        ? await fetchRecommendedFeedPage(replace ? null : recommendation.current, offset, pageSize)
        : await withRequestDeadline(fetchFeedPage(query, offset, pageSize), 13000);
      const newer = refresh ? await withRequestDeadline(refresh.newer, 4000).catch(() => []) : [];
      if (generation !== feedReadGeneration.current) return;
      if ("recommendation" in response) recommendation.current = response.recommendation;
      pageOffset.current = offset + response.rows.length;

      if (response.mode === "rpc") {
        const sanitizedRows = response.rows.map(sanitize);
        const rows = refresh
          ? refreshedFeedRows(sanitizedRows, refresh.previousTop, newer.map(sanitize), { persistSession: true })
          : sanitizedRows;
        setMode("rpc");
        if (!replace && offset >= 1000) {
          const anchor = document.elementFromPoint(window.innerWidth / 2, Math.min(140, window.innerHeight - 1))?.closest<HTMLElement>("[data-post-id]");
          if (anchor?.dataset.postId) scrollAnchor.current = { id: anchor.dataset.postId, top: anchor.getBoundingClientRect().top };
        }
        setPosts(current => {
          const all = replace ? rows : mergeRows(current, rows);
          const window = appendRootWindow(current, rows, {reset:replace, limit:1000});
          return retainRootContexts(all, window.rows);
        });
        /* For You is mixed after the server has ranked it: the strongest posts
           stay near the top, but a band of five is re-rolled for this reader
           and one author cannot take consecutive slots. A topic or search
           result is a literal answer, so it keeps the server's order. The mix
           is a fixed permutation of the page, so a later page cannot reorder
           what is already read. */
        const mixed =
          !refresh && !personalized && !query.topic && !query.search.trim()
            ? diversifyFeedPage(rows, query.sort, `${myIdRef.current || "guest"}:${nextFeedRefreshSeed()}`)
            : rows;
        if (replace && !refresh && !query.topic && !query.search.trim()) {
          rememberFeedVisit(mixed);
        }
        setRootOrder((current) => {
          const ids = mixed.map((row) => row.id);
          if (replace) return ids;
          const seen = new Set(current);
          return [...current, ...ids.filter((id) => !seen.has(id))].slice(-1000);
        });
        setHasMore(response.hasMore);
        seedLikes(rows);
        void refreshFriendStates(rows);
        void seedRepostsAndQuotes(rows);
        void seedReactions(rows);
        if (replace) {
          threadsLoaded.current.clear();
        }
        return;
      }

      /* The whole live window in one response. Pagination becomes a slice, so a
         "load more" on this path never touches the network again. */
      const rawFallbackRows = response.rows.map(sanitize);
      const rows = refresh
        ? refreshedFeedRows(rawFallbackRows, refresh.previousTop, newer.map(sanitize), { persistSession: true })
        : rawFallbackRows;
      if (replace && !refresh && !query.topic && !query.search.trim()) {
        rememberFeedVisit(rows);
      }
      setMode("fallback");
      setPosts(rows);
      setRootOrder(refresh ? rows.map((row) => row.id) : []);
      setVisibleCount(FEED_PAGE_SIZE);
      setHasMore(false);
      threadsLoaded.current.clear();

      if (!noticeShown.current) {
        noticeShown.current = true;
        showToast(
          response.threaded
            ? "Running in basic mode — apply the feed migration for topics, photos and polls."
            : "Replies are showing as separate posts until the feed migration is applied."
        );
      }

      void refreshFriendStates(rows);

      const ids = rows.map((row) => row.id);
      const likes = await withRequestDeadline(fetchLikes(ids), 3000).catch(() => null);
      if (!likes) return;
      setLikeRows((current) => [
        ...likes.filter((row) => !likesInFlight.current.has(row.post_id)),
        ...current.filter((row) => likesInFlight.current.has(row.post_id)),
      ]);

      const counts: Record<string, number> = {};
      const mine: Record<string, boolean> = {};
      for (const like of likes) {
        counts[like.post_id] = (counts[like.post_id] ?? 0) + 1;
        if (like.user_id === myIdRef.current) mine[like.post_id] = true;
      }
      /* A page read started before a tap must not rewind its optimistic like. */
      setLikeCount((current) => {
        for (const id of likesInFlight.current) if (id in current) counts[id] = current[id];
        return counts;
      });
      setLiked((current) => {
        for (const id of likesInFlight.current) if (id in current) mine[id] = current[id];
        return mine;
      });
      void seedRepostsAndQuotes(rows);
        void seedReactions(rows);
    },
    [query, seedLikes, showToast, refreshFriendStates, seedRepostsAndQuotes, seedReactions, localeFeedKey]
  );

  // Session, profile, first page, notifications, realtime.
  useEffect(() => {
    let cancelled = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    async function init() {
      const { data: { session } } = await withRequestDeadline(supabase.auth.getSession(), 5000);

      /* A GUEST READS THE FEED — 2026-10-20.
       *
       * This used to be `if (!session) { setLoading(false); return }`: no feed,
       * no posts, no impressions, and the only way to see a shared link was to
       * have an account. The public feed is public (its RLS policy says so), and
       * a link sent to a friend almost never opens on a signed-in browser.
       *
       * Everything below that needs an identity is now conditional on `uid`;
       * what does not (the first page, the spotlight, the tabs, the search) runs
       * for everyone. Reading is open; writing is still gated, and the gate is
       * the prompt rather than a blank screen. */
      const uid = session?.user?.id ?? "";
      if (!uid) {
        if (cancelled) return;
        const params = new URLSearchParams(window.location.search);
        const requestedSearch = params.get("q")?.trim() || params.get("search")?.trim();
        if (requestedSearch) { setSearch(requestedSearch); setSearchOpen(true); }
        setAuthResolved(true);
        setReady(true);
        return;
      }

      myIdRef.current = uid;
      setMyId(uid);
      setAuthResolved(true);

      void supabase
        .from("profiles")
        .select("username")
        .eq("id", uid)
        .single().then(({ data: profile }) => {
          if (!cancelled) setUsername(profile?.username || "");
        }, () => {});

      if (cancelled) return;

      /* Non-blocking: the feed renders with the standard limit until this
         resolves, and the route re-checks the badge anyway. Resolved through
         EVERY server check rather than the status route alone: that route is
         one fetch, and when it alone hiccups (a deployment where its RPC is
         missing from the schema cache answers 503) the composer silently
         demoted a verified author — standard limit, no featured flag, and
         NO MULTI-PHOTO PICKER — while the native app, asking
         `verified_author_ids`, showed the same account as badged. The badge
         is a fact the server states several ways; believe any of them. The
         post route re-derives it before honouring a gallery, so a generous
         answer here can only offer, never grant. */
      void (async () => {
        let verified = Boolean((await fetchMyVerificationStatus().catch(() => null))?.verified);
        if (!verified) {
          verified = Boolean((await fetchMyVerificationStatusRpc().catch(() => null))?.verified);
        }
        if (!verified) {
          const badged = await fetchVerifiedAuthors([uid]).catch(() => new Set<string>());
          verified = badged.has(uid);
        }
        if (!cancelled) setMyVerified(verified);
      })();

      /* Dashboard and shared links carry their intended feed view in the URL.
         Apply it before `ready` flips so the first request is the requested
         view — not a throwaway For You request followed by a second fetch. */
      const params = new URLSearchParams(window.location.search);
      const requestedSort = params.get("sort");
      if (requestedSort && FEED_SORTS.some((entry) => entry.key === requestedSort)) {
        setSort(requestedSort as FeedSort);
      }
      const requestedTopic = params.get("topic");
      if (requestedTopic && FEED_TOPICS.some((entry) => entry.key === requestedTopic)) {
        setTopic(requestedTopic);
      }
      const requestedSearch = (params.get("q") || params.get("search") || "").trim();
      if (requestedSearch) {
        setSearch(requestedSearch);
        setSearchOpen(true);
      }
      setReady(true);

      await supabase
        .from("public_feed_notifications")
        .update({ is_read: true })
        .eq("user_id", uid)
        .eq("is_read", false);

      /* Re-read one post's repost count and membership from the table. The
         realtime payload says *that* a repost changed, not what the total is
         now, and a client-side +/- drifts the moment two events arrive out of
         order. One small query per event is the honest price of a number that
         matches the server. */
      const syncRepost = async (postId: string) => {
        const viewer = myIdRef.current;
        if (!viewer || !loadedPostIdsRef.current.has(postId) || repostsInFlight.current.has(postId)) return;
        const states = await fetchRepostStates([postId], viewer);
        if (areRepostsAvailable() !== true) return;
        setRepostCount((current) => ({ ...current, [postId]: states.counts[postId] ?? 0 }));
        const mine = states.mine.has(postId);
        repostedRef.current = { ...repostedRef.current, [postId]: mine };
        setReposted((current) => ({ ...current, [postId]: mine }));
        confirmServerRepost(postId, mine);
      };

      channel = supabase
        .channel(`public-feed-${uid}-${Date.now()}`)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "public_feed_posts" },
          async (payload) => {
            const incoming = sanitize(payload.new as FeedPost);
            if (incoming.parent_post_id && !loadedPostIdsRef.current.has(incoming.parent_post_id)) return;
            const row = (await withFeedAuthorIdentity([incoming]))[0];
            if (!row || new Date(row.expires_at).getTime() <= Date.now()) return;
            /* My own post is already in state from the POST response, which
               carries more of the row than this payload does. */
            if (row.author_id === myIdRef.current) return;

            if (row.parent_post_id) {
              const parentId = row.parent_post_id;
              /* A reply only belongs in the tree if its parent's thread is
                 loaded; otherwise the count is the honest thing to move, and
                 opening the thread will fetch it properly. */
              if (threadsLoaded.current.has(parentId) || expandedRef.current[parentId] || modeRef.current === "fallback") {
                setPosts(current => {
                  if (current.some(post => post.id === row.id)) return current;
                  return mergeRows(current.map(post => post.id === parentId ? { ...post, reply_count: (post.reply_count ?? 0) + 1 } : post), [row]);
                });
              } else {
                setPosts((current) =>
                  current.map((post) =>
                    post.id === parentId
                      ? { ...post, reply_count: (post.reply_count ?? 0) + 1 }
                      : post
                  )
                );
              }
              return;
            }

            /* A new root only belongs at the top of a feed that is actually
               ordered newest-first and unfiltered. Anywhere else it would jump
               the ranking, so it is announced instead. */
            const canPrepend =
              modeRef.current === "rpc" && sortRef.current === "new" &&
              !topicRef.current && !searchRef.current.trim();

            if (canPrepend) {
              setPosts(current => retainRootContexts(mergeRows(current, [row]), appendRootWindow(current, [row], {prepend:true}).rows));
              setRootOrder(current => current.includes(row.id) ? current : [row.id, ...current].slice(0,1000));
              seedLikes([row]);
              void seedRepostsAndQuotes([row]);
              void seedReactions([row]);
              return;
            }

            setPendingNew((current) =>
              current.includes(row.id) ? current : [...current, row.id].slice(-1000)
            );
          }
        )
        .on(
          "postgres_changes",
          { event: "DELETE", schema: "public", table: "public_feed_posts" },
          (payload) => {
            const { id } = payload.old as { id: string };
            setPosts((current) => current.filter((post) => post.id !== id));
            setRootOrder((current) => current.filter((rootId) => rootId !== id));
            setPendingNew((current) => current.filter((pendingId) => pendingId !== id));
          }
        )
        /* Own-post counters update live. The visible-impression transport and
           periodic reconciliation update other posts without broadcasting every
           impression on the entire network to every open feed. */
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "public_feed_posts", filter: `author_id=eq.${uid}` },
          (payload) => {
            const updated = payload.new as { id?: string; view_count?: number };
            const id = updated.id;
            const count = updated.view_count;
            if (!id || typeof count !== "number") return;
            applyViewCounts([{ post_id: id, view_count: count }]);
          }
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "public_feed_likes" },
          (payload) => {
            const like = payload.new as FeedLike;
            // My own like is already counted locally; counting it twice is the bug.
            if (like.user_id === myIdRef.current || !loadedPostIdsRef.current.has(like.post_id)) return;
            setLikeCount((current) => ({
              ...current,
              [like.post_id]: (current[like.post_id] ?? 0) + 1,
            }));
            setLikeRows((current) =>
              current.some((row) => row.post_id === like.post_id && row.user_id === like.user_id)
                ? current
                : [...current, like]
            );
          }
        )
        .on(
          "postgres_changes",
          { event: "DELETE", schema: "public", table: "public_feed_likes" },
          (payload) => {
            const like = payload.old as FeedLike;
            if (like.user_id === myIdRef.current || !loadedPostIdsRef.current.has(like.post_id)) return;
            setLikeCount((current) => ({
              ...current,
              [like.post_id]: Math.max(0, (current[like.post_id] ?? 0) - 1),
            }));
            setLikeRows((current) =>
              current.filter(
                (row) => !(row.post_id === like.post_id && row.user_id === like.user_id)
              )
            );
          }
        )
        /* Reposts are the third social counter and the only one with no live
           path until now: a repost made anywhere else reached this feed only on
           the next refetch, so the count in the analytics sheet looked stuck.
           Both events carry the row's key — (post_id, user_id) is the primary
           key, so the DELETE payload identifies the post without FULL replica
           identity. */
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "public_feed_reposts" },
          (payload) => {
            const row = payload.new as { post_id?: string };
            if (row?.post_id) void syncRepost(row.post_id);
          }
        )
        .on(
          "postgres_changes",
          { event: "DELETE", schema: "public", table: "public_feed_reposts" },
          (payload) => {
            const row = payload.old as { post_id?: string };
            if (row?.post_id) void syncRepost(row.post_id);
          }
        )
        /* `public_feed_poll_votes` is in the realtime publication but is
           deliberately not subscribed to. A vote *change* arrives as an UPDATE
           whose `old` record carries only the primary key, so there is no way to
           know which option to decrement — and a tally that drifts is worse than
           one that refreshes when you vote. */
        .subscribe();
    }

    void init().catch(() => {
      if (!cancelled) { setAuthResolved(true); setReady(true); }
    });
    return () => { cancelled = true; if (channel) supabase.removeChannel(channel); };
    // showToast is stable from the provider; init must run exactly once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // First page, and again whenever the tab, topic or search term changes.
  // When returning to `/public-feed` after an earlier visit in this session,
  // deal a fresh page (with unseen + newer posts promoted) rather than
  // repeating the stale top list from before the user navigated away.
  useEffect(() => {
    if (!ready || isConversation) return;
    let cancelled = false;

    queueMicrotask(() => {
      if (cancelled) return;
      setLoading(true);
      setFeedLoadError(false);
      const memory = readFeedVisitMemory();
      const revisitRefresh =
        memory.visitCount > 0 && !query.topic && !query.search.trim()
          ? {
              previousTop: memory.lastTopIds,
              newer: memory.newestSeenAt
                ? fetchNewerPosts(query, memory.newestSeenAt).catch(() => [])
                : Promise.resolve([] as FeedPost[]),
            }
          : undefined;
      void loadPage(0, true, revisitRefresh).then(() => {
        if (!cancelled) {
          setPendingNew([]);
        }
      }).catch(() => {
        if (!cancelled) setFeedLoadError(true);
      }).finally(() => {
        if (!cancelled) setLoading(false);
      });
    });

    return () => { cancelled = true; };
  }, [ready, loadPage, isConversation, feedRetry, query]);

  const scrollToPost = useCallback((postId: string) => {
    window.requestAnimationFrame(() => {
      document
        .querySelector(`[data-post-id="${postId}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }, []);

  // The permalink is a *single* conversation, never a copy of the timeline.
  // Walk up from a shared reply, then ask the recursive reader for all
  // descendants. Expanding each branch here (not when a reply is tapped)
  // keeps nested replies readable on first arrival, including for guests.
  useEffect(() => {
    if (!ready || !focusId) return;
    let cancelled = false;
    void (async () => {
      setLoading(true);
      const page = await fetchConversationPage(focusId);
      if (cancelled) return;
      let root: FeedPost | null = page?.root ?? null;
      let descendants: FeedPost[] | null = page?.rows ?? null;
      let rows: FeedPost[] = page?.rows ?? [];
      if (!page) {
        const target = await fetchPostById(focusId);
        if (!target) { setLoading(false); return; }
        const chain: FeedPost[] = [sanitize(target)];
        const ancestors = new Set([target.id]);
        while (chain[0].parent_post_id && chain.length < 12) {
          const parent = await fetchPostById(chain[0].parent_post_id);
          if (!parent || ancestors.has(parent.id)) break;
          ancestors.add(parent.id); chain.unshift(sanitize(parent));
        }
        // A hidden or unresolved parent cannot turn its child into a root post.
        root = chain[0].parent_post_id ? null : chain[0];
        if (root) {
          descendants = await fetchThread(root.id);
          rows = [root, ...chain.slice(1), ...(descendants ?? [])];
        }
      }
      if (cancelled) return;
      if (!root) { setPosts([]); setRootOrder([]); setThreadUnavailable(true); setLoading(false); return; }
      threadCursors.current.set(root.id, page?.cursor ?? null);
      setThreadHasMore({ [root.id]: page?.hasMore ?? false });
      const visible = Array.from(new Map(rows.map(row => [row.id, sanitize(row)])).values());
      /* Direct root/ancestor lookups have neither viewer_liked nor like_count.
         Batch-fill those fields before the cards become tappable. */
      const unique = await hydrateMissingFeedLikes(visible, myIdRef.current || null);
      if (cancelled) return;
      setThreadUnavailable(descendants === null);
      setPosts(unique);
      setRootOrder([root.id]);
      if (myIdRef.current && root.author_id !== myIdRef.current) {
        queueFeedInterestEvents(myIdRef.current, [{ post_id: root.id, kind: "open" }]);
      }
      setHasMore(false);
      setMode("rpc");
      seedLikes(unique);
      void seedRepostsAndQuotes(unique);
      void seedReactions(unique);
      void refreshFriendStates(unique);
      if (descendants) threadsLoaded.current.add(root.id);
      const expanded = Object.fromEntries(unique.map((row) => [row.id, true]));
      expandedRef.current = expanded;
      setExpandedThreads(expanded);
      setHighlight(focusId === root.id ? null : focusId);

      setLoading(false);
      if (focusId !== root.id) setTimeout(() => scrollToPost(focusId), 90);
    })().catch(() => {
      if (!cancelled) { setThreadUnavailable(true); setLoading(false); }
    });
    return () => { cancelled = true; };
  // The URL's id is the identity of this conversation. Other feed handlers
  // must not re-fetch it when a local counter or tab changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, focusId]);

  // Whisper of the Day, once per mount.
  useEffect(() => {
    if (!ready || isConversation) return;
    let cancelled = false;
    (async () => {
      const row = await fetchSpotlight();
      if (!cancelled && row) setSpotlight(sanitize(row));
    })();
    return () => { cancelled = true; };
  }, [ready, isConversation]);

  /**
   * Posts expire a week after they're written, and the row carrying that
   * deadline is only re-read on load. Without a sweep, a tab left open overnight
   * keeps rendering posts the server would already refuse to return.
   */
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setPosts((current) => {
        const live = current.filter((post) => new Date(post.expires_at).getTime() > now);
        return live.length === current.length ? current : live;
      });
    }, 60_000);

    return () => clearInterval(timer);
  }, []);

  // The highlight pulse is a one-shot, not a state a post stays in.
  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), 2600);
    return () => clearTimeout(timer);
  }, [highlight]);

  /* ---------------------------------------------------------------------
     Deriving what renders
     --------------------------------------------------------------------- */

  /**
   * The analytics sheet renders the live row, not the snapshot it opened with.
   * Views and replies change while the sheet is up — that is the whole point of
   * live analytics — and a frozen copy would show yesterday's number next to
   * today's likes.
   */
  const analyticsPost = useMemo(
    () =>
      analyticsTarget
        ? posts.find((post) => post.id === analyticsTarget.id) ?? analyticsTarget
        : null,
    [analyticsTarget, posts]
  );

  const likesByPost = useMemo(
    () =>
      likeRows.reduce<Record<string, FeedLike[]>>((result, like) => {
        (result[like.post_id] ||= []).push(like);
        return result;
      }, {}),
    [likeRows]
  );

  const tree = useMemo(() => buildPostTree(posts), [posts]);

  const { roots, moreAvailable } = useMemo<{
    roots: FeedPostNode[];
    moreAvailable: boolean;
  }>(() => {
    /* Device-local hides apply on both paths — a dismissed post is gone the
       moment it's dismissed, not on the next load. `localVersion` re-runs
       this when the mirror changes. */
    void localVersion;
    if (mode === "rpc") {
      const byId = new Map(tree.map((node) => [node.id, node]));
      const ordered = rootOrder
        .map((id) => byId.get(id))
        .filter((node): node is FeedPostNode => Boolean(node))
        .filter((node) => !isPostHidden(node.id));
      return { roots: ordered, moreAvailable: hasMore };
    }

    /* Fallback: everything the window holds, filtered and ranked here because
       there is no server-side reader to do it. */
    const term = search.trim().toLowerCase();
    let list = tree.filter((node) => !isPostHidden(node.id));
    if (topic) list = list.filter((node) => node.topic === topic);
    if (term) list = list.filter((node) => node.body.toLowerCase().includes(term));

    /* The fallback ranks the window itself; the mix runs over that whole
       ranked window before it is sliced, so growing `visibleCount` reveals
       more of the same order instead of reshuffling the top. */
    const ranked = diversifyFeedPage(rankFeedPosts(list, sort, { likesByPost, myId }), sort, myId || "guest");
    return {
      roots: ranked.slice(0, visibleCount),
      moreAvailable: ranked.length > visibleCount,
    };
  }, [mode, tree, rootOrder, hasMore, search, topic, sort, likesByPost, myId, visibleCount, localVersion]);

  /*
   * Which of the visible posts are already saved.
   *
   * Keyed on the rendered root ids rather than on every loaded post: the bookmark
   * only appears in the overflow sheet of a post you can see, and asking about
   * replies would multiply the id list for nothing.
   *
   * Ids already known — saved or confirmed-unsaved — are not re-asked, so scrolling
   * a long feed costs one call per new page rather than one per render. `savesOn`
   * going false stops it permanently on a database without the migration.
   */
  const savesProbed = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!myId || savesOn === false) return;

    const unknown = roots
      .map((post) => post.id)
      .filter((id) => !savesProbed.current.has(id));
    if (unknown.length === 0) return;

    for (const id of unknown) savesProbed.current.add(id);

    let cancelled = false;
    void (async () => {
      const found = await fetchSavedIds(unknown);
      if (cancelled) return;
      /* An empty result is normal — most posts are not saved — so this cannot be
         used to infer that the feature is missing. `toggleSave` is what settles
         that, and it reports through `savesOn`. */
      if (found.size > 0) {
        setSavedIds((current) => {
          const next = new Set(current);
          for (const id of found) next.add(id);
          return next;
        });
      }
    })();

    return () => { cancelled = true; };
  }, [roots, myId, savesOn]);

  const filtering = Boolean(topic) || Boolean(search.trim());

  /* ---------------------------------------------------------------------
     Infinite scroll
     --------------------------------------------------------------------- */

  const loadMore = useCallback(async () => {
    if (refreshingRef.current || loadingMoreRef.current || !moreAvailable) return;

    if (modeRef.current === "fallback") {
      setVisibleCount((current) => current + FEED_PAGE_SIZE);
      return;
    }

   loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      await loadPage(pageOffset.current, false);
    } catch {
      showToast("Couldn't load more posts. Please retry.");
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [moreAvailable, loadPage, rootOrder.length]);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const loadMoreRef = useRef(loadMore);
  useEffect(() => { loadMoreRef.current = loadMore; }, [loadMore]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;

    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void loadMoreRef.current();
      },
      /* Fires well before the sentinel is visible, so the next page is usually
         already in place by the time the reader reaches the bottom. */
      { rootMargin: "600px 0px" }
    );

    io.observe(node);
    return () => io.disconnect();
  }, [moreAvailable, loading]);

  /* ---------------------------------------------------------------------
     Writing
     --------------------------------------------------------------------- */

  /* ---------------------------------------------------------------------
     Posting, optimistically.
     --------------------------------------------------------------------- */

  /**
   * The draft behind each in-flight post, keyed by its temporary id.
   *
   * A retry has to re-run the whole request — upload included — and the composer
   * has long since been cleared by then, so the draft is what makes Retry possible
   * at all. Entries are removed on success and on give-up, never left behind.
   */
  const pendingDraftsRef = useRef<Map<string, ComposerDraft>>(new Map());

  /**
   * Uploads the photo (if any) and posts, then reconciles the optimistic row.
   *
   * The server stays authoritative throughout: /api/coins/feed-post authenticates
   * the caller, checks the ban, debits the coins atomically, inserts, and refunds
   * if the insert fails. Nothing here charges anything, and a failure means the
   * author was not charged — the route says so explicitly in its error strings.
   */
  const publishPost = useCallback(
    async (temp: FeedPost, draft: ComposerDraft) => {
      let imageUrls: string[] = [];
      let accessToken: string | null = null;
      invalidateThreadReads();
      const draftImages = draft.images?.length ? draft.images : draft.image ? [draft.image] : [];
      const discardUploaded = async () => {
        await Promise.all(imageUrls.map((url) => discardCloudinaryUpload(url, accessToken)));
      };

      const fail = (message: string) => {
        setPosts((current) =>
          current.map((post) =>
            post.id === temp.id ? { ...post, send_state: "failed" as const } : post
          )
        );
        showToast(message, { variant: "error" });
      };

      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) {
          fail("Login required");
          return;
        }
        accessToken = session.access_token;
        if (feedPostCost(draftImages.length) > 0) {
          const { data: wallet, error } = await supabase.from("coins").select("balance").eq("user_id", session.user.id).maybeSingle();
          if (!error && wallet && Number(wallet.balance ?? 0) < FEED_PHOTO_POST_COST) {
            fail(`Photos cost ${FEED_PHOTO_POST_COST} coins a post. Top up or remove the photos.`); return;
          }
        }

        if (draftImages.length) {
          /* Every asset is kept under the caller's Cloudinary folder; the API
             verifies each URL against this owner before charging or inserting.
             `uploadManyToCloudinary` caps how many run at once and retries a
             dropped socket — four parallel multi-megabyte bodies over one phone
             connection is what produced "couldn't reach the image server" on
             gallery posts while single photos uploaded fine. */
          try {
            const uploads = await uploadManyToCloudinary(
              draftImages.map((image) => ({
                file: image.upload,
                filename: `photo.${image.extension}`,
              })),
              `${CLOUDINARY_FOLDERS.feedPhotos}/${myId}`
            );
            imageUrls = uploads.map((upload) => upload.url);
          } catch (error) {
            await discardUploaded();
            fail(
              error instanceof CloudinaryUploadError
                ? error.message
                : "Couldn't upload those photos. Check your connection and try again."
            );
            return;
          }
        }

        const res = await fetch("/api/coins/feed-post", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            message: draft.body,
            topic: draft.topic,
            imagePath: imageUrls[0] ?? null,
            imagePreview: draftImages[0]?.preview ?? null,
            imagePaths: imageUrls,
            imagePreviews: draftImages.map((image) => image.preview),
            /* Multiple photos are always an ordinary gallery; single-photo
               posts preserve the author's explicit mode choice. */
            ...(draftImages.length > 1
              ? { isViewOnce: false }
              : draft.isViewOnce === undefined ? {} : { isViewOnce: draft.isViewOnce }),
            pollOptions: draft.poll,
            /* Verified-only flag; the route re-checks the badge server-side. */
            featured: draft.featured === true,
            isAnonymous: draft.isAnonymous,
            /* The quoted post's id travels with the draft. Without this the
               route stores `quote_post_id = null` and the quote lands as an
               ordinary post — the embed, and the link back to the original,
               are lost even though the composer showed the quote card. */
            quotePostId: draft.quotePostId ?? null,
          }),
        });
        const json = await res.json();

        if (!res.ok) {
          /* The route unwinds its own failures, but a rejection that never got as
             far as charging leaves the asset behind. Discarding it here costs one
             request and keeps the Cloudinary account clean. */
          await discardUploaded();

          /* Tripped the posting cooldown: mirror the server's deadline so the
             composer counts down, and drop the optimistic row (nothing was
             charged and nothing landed). */
          if (res.status === 429) {
            const retryAfter =
              typeof json.retry_after_seconds === "number" && json.retry_after_seconds > 0
                ? json.retry_after_seconds
                : 120;
            setCooldownRemaining(retryAfter);
            setPosts((current) => current.filter((post) => post.id !== temp.id));
            setRootOrder((current) => current.filter((id) => id !== temp.id));
            pendingDraftsRef.current.delete(temp.id);
            showToast("Slow down! You're posting too quickly. Try again shortly.", {
              variant: "error",
            });
            return;
          }

          fail(json.error || "Couldn't post that.");
          return;
        }

        invalidateThreadReads();
        const row = sanitize(json.post as FeedPost);

        /* Reconcile: drop the temporary row and put the real one where it was.
           Swapping the id inside `rootOrder` rather than re-prepending it keeps
           the post at the position the author saw it appear at, so a fast network
           does not produce a visible jump. */
        setPosts((current) =>
          mergeRows(
            current.map((post) => (post.id === temp.id ? row : post)),
            [row]
          ).filter((post) => post.id !== temp.id)
        );
        setRootOrder((current) => current.map((id) => (id === temp.id ? row.id : id)));
        setLikeCount((current) => {
          const next = { ...current };
          delete next[temp.id];
          next[row.id] = 0;
          return next;
        });
        /* The quote embed follows the post to its real id. */
        setQuotes((current) => {
          if (current[temp.id] === undefined) return current;
          const next = { ...current };
          next[row.id] = next[temp.id];
          delete next[temp.id];
          return next;
        });
        pendingDraftsRef.current.delete(temp.id);
        const urls = localPhotos.current.get(temp.id);
        localPhotos.current.delete(temp.id);
        // Wait for the real row's image to commit before releasing its local one.
        if (urls) window.setTimeout(() => urls.forEach(URL.revokeObjectURL), 1000);

        vibrate(HAPTIC.success);
        /* No coin figure, and `subtle`. The charge is real, atomic and recorded in
           the ledger by /api/coins/feed-post; announcing it after every post turns
           a normal action into a receipt. The post appearing in the feed is the
           confirmation — this line only confirms it is live. */
        showToast(typeof json.warning === "string" ? json.warning : "Post live", {
          variant: typeof json.warning === "string" ? "warning" : "subtle",
        });
      } catch (error) {
        console.error(error);
        await discardUploaded();
        fail("Network error — your post didn't go through.");
      }
    },
    [myId, showToast]
  );

  /* ---------------------------------------------------------------------
     Replying, optimistically.
     --------------------------------------------------------------------- */

  /**
   * The text and parent behind each in-flight reply, keyed by temporary id.
   *
   * Separate from `pendingDraftsRef` because a reply is not a `ComposerDraft` —
   * it has no photo, no topic and no poll, and it costs nothing, so it shares
   * none of the upload path. What the two do share is the need to survive the
   * composer being cleared, which is what makes Retry possible.
   */
  const pendingRepliesRef = useRef<Map<string, { parentId: string; text: string; isAnonymous: boolean; counted?: boolean }>>(new Map());

  /**
   * Sends one reply and reconciles the optimistic row.
   *
   * Replies are free, so unlike a post there is no charge to unwind on failure —
   * the only thing at stake is the row on screen, which becomes `failed` with a
   * Retry rather than vanishing.
   */
  const deliverReply = useCallback(
    async (temp: FeedPost, parentId: string, text: string, isAnonymous: boolean) => {
      const fail = (message: string) => {
        const pending = pendingRepliesRef.current.get(temp.id);
        const rollback = Boolean(pending?.counted);
        if (pending) pending.counted = false;
        setPosts(current => current.map(post => post.id === temp.id ? { ...post, send_state: "failed" as const }
          : rollback && post.id === parentId ? { ...post, reply_count: Math.max(0, (post.reply_count ?? 1) - 1) } : post));
        showToast(message, { variant: "error" });
      };

      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) {
          fail("Login required");
          return;
        }

        const res = await fetch("/api/coins/feed-post", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ message: text, parentPostId: parentId, isAnonymous }),
        });
        const json = await res.json();

        if (!res.ok) {
          fail(json.error || "Couldn't send that reply.");
          return;
        }

        if (json.post) {
          const row = { ...sanitize(json.post as FeedPost), parent_post_id: parentId };
          /* Swap in place rather than append: the temporary row is already
             attached to its parent in the tree, and replacing it keeps the reply
             exactly where the author saw it appear. */
          setPosts((current) =>
            mergeRows(
              current.map((post) => (post.id === temp.id ? row : post)),
              [row]
            ).filter((post) => post.id !== temp.id)
          );
          /* Nothing else on screen knows this reply exists yet, so the parent's
             own count moves with it — the tree is the source once open. */
          threadsLoaded.current.add(parentId);
        }
        pendingRepliesRef.current.delete(temp.id);

        vibrate(HAPTIC.success);
        showToast("Reply posted", { variant: "subtle" });
      } catch (error) {
        console.error(error);
        fail("Network error — your reply didn't go through.");
      }
    },
    [showToast]
  );

  /**
   * Retry for a post the server refused.
   *
   * Re-runs the whole request from the stored draft rather than resending a row,
   * because the photo still has to be uploaded and the coins still have to be
   * checked. The row keeps its temporary id and its position, so a successful
   * retry looks like the post going through rather than a new one appearing.
   */
  const retryPost = useCallback(
    (postId: string) => {
      /* A reply first: it is the cheaper of the two to resend, and checking it
         first keeps the draft branch from having to know replies exist. */
      const pendingReply = pendingRepliesRef.current.get(postId);
      if (pendingReply) {
        setPosts((current) =>
          current.map((post) =>
            post.id === postId ? { ...post, send_state: "sending" as const } : post
          )
        );
        if (!pendingReply.counted) {
          pendingReply.counted = true;
          setPosts(current => current.map(post => post.id === pendingReply.parentId ? { ...post, reply_count: (post.reply_count ?? 0) + 1 } : post));
        }
        void deliverReply({ id: postId } as FeedPost, pendingReply.parentId, pendingReply.text, pendingReply.isAnonymous);
        return;
      }

      const draft = pendingDraftsRef.current.get(postId);
      if (!draft) {
        /* No draft means nothing to resend — the row is a leftover. Removing it
           is the honest response; leaving a permanent "Couldn't post" with a
           Retry that does nothing would be worse. */
        setPosts((current) => current.filter((post) => post.id !== postId));
        setRootOrder((current) => current.filter((id) => id !== postId));
        localPhotos.current.get(postId)?.forEach(URL.revokeObjectURL);
        localPhotos.current.delete(postId);
        return;
      }

      setPosts((current) =>
        current.map((post) =>
          post.id === postId ? { ...post, send_state: "sending" as const } : post
        )
      );
      void publishPost({ id: postId } as FeedPost, draft);
    },
    [publishPost, deliverReply]
  );

  const createPost = useCallback(
    async (draft: ComposerDraft): Promise<boolean> => {
      if (!myId || !ownLink) {
        showToast("Set a username before posting.");
        return false;
      }
      const draftImages = draft.images?.length ? draft.images : draft.image ? [draft.image] : [];

      /* Checked before the upload rather than after: the API route refuses a
         photo with no preview, and finding that out afterwards would leave an
         orphan object in the bucket. */
      if (draftImages.some((image) => !image.preview)) {
        showToast("Couldn't build a preview for one of those photos. Try them again.");
        return false;
      }
      if (draftImages.length > 1 && draft.isViewOnce === true) {
        showToast("Multiple photos can only be shared on a normal public post.", { variant: "warning" });
        return false;
      }

      /* Refused rather than queued. Posting spends coins, so a write that lands
         later — against a balance that has since changed, into a feed window that
         has since rolled over — is worse than one that plainly didn't happen. */
      if (!requireOnline(showToast, "Posting")) return false;

      /* ------------------------------------------------------------------
         The optimistic row.

         On screen before a single byte has been uploaded, because the upload is
         the slow part and the author has no reason to stare at a spinner while
         their own post is invisible. The temporary id is prefixed so it can never
         collide with a real uuid, which is what makes "is this row still
         optimistic" a safe test everywhere else in this file.

         `send_state: "sending"` is the honest part: this row is not a claim that
         the post is live. It says the post is on its way, and if the server
         refuses — no coins, bad photo, banned account — the row becomes `failed`
         with a Retry, and the coins were never taken.
         ------------------------------------------------------------------ */
      const tempIdValue = tempId();
      const now = new Date().toISOString();

      const urls = draftImages.map((image) => URL.createObjectURL(image.upload));
      if (urls.length) localPhotos.current.set(tempIdValue, urls);
      const optimistic: FeedPost = {
        id: tempIdValue,
        local_photo_urls: urls.length ? urls : undefined,
        author_id: myId,
        body: draft.body,
        whisper_link: ownLink,
        created_at: now,
        /* The real value comes back from the insert. One week is what the server
           sets (202610300001), so showing it now is a prediction that turns out
           to be right rather than a guess the reconciliation has to correct. */
        expires_at: new Date(Date.now() + PUBLIC_FEED_TTL_MS).toISOString(),
        topic: draft.topic,
        has_image: draftImages.length > 0,
        image_preview: draftImages[0]?.preview ?? null,
        ...(draftImages.length > 1
          ? {
              /* The guard above already refused any draft whose preview failed to
                 encode, so the filter only makes the `string | null` preview type
                 line up with `additional_image_previews: string[]`. */
              additional_image_previews: draftImages
                .slice(1)
                .map((image) => image.preview)
                .filter((preview): preview is string => typeof preview === "string"),
            }
          : {}),
        /* What the server is about to store, so the row the author sees is the
           row that lands: an ordinary photo draws its public picture right away
           instead of a locked chip that would only correct itself later. The
           address is derived from the post id (`ordinaryPhotoUrl`), never
           carried — see lib/feedPhotoMode.ts. */
        ...(draftImages.length > 1
          ? { photo_view_once: false }
          : draft.isViewOnce === undefined ? {} : { photo_view_once: draft.isViewOnce }),
        poll_options: draft.poll,
        is_anonymous: draft.isAnonymous,
        quote_post_id: draft.quotePostId ?? null,
        like_count: 0,
        reply_count: 0,
        view_count: 0,
        send_state: "sending",
      };

      setPosts((current) => [optimistic, ...current]);
      setRootOrder((current) => [tempIdValue, ...current]);
      setLikeCount((current) => ({ ...current, [tempIdValue]: 0 }));
      /* The quoted row is on screen already (it's what was quoted), so the
         embed renders instantly rather than waiting for a refetch. */
      if (draft.quotePostId) {
        const quoted = postsRef.current.find((post) => post.id === draft.quotePostId) ?? null;
        setQuotes((current) => ({ ...current, [tempIdValue]: quoted }));
      }
      pendingDraftsRef.current.set(tempIdValue, draft);
      /* Consumed: the next compose starts unquoted. The draft already carries
         the id, so clearing here loses nothing in flight. */
      setQuoteTarget(null);

      /* Not awaited. Returning true is what closes the composer, and the composer
         closing is most of what "instant" means here. */
      void publishPost(optimistic, draft);
      return true;
    },
    [myId, ownLink, showToast, publishPost]
  );

  const sendReply = useCallback(
    async (postId: string) => {
      const text = (replyTextMap[postId] || "").trim();
      if (!text) { showToast("Write a reply first"); return; }
      if (!requireOnline(showToast, "Replying")) return;

      const isAnonymous = replyAnonymousMap[postId] ?? true;
      const tempReplyId = tempId();

      /* The optimistic row. `buildPostTree` attaches by `parent_post_id`, so a
         row carrying the parent's id and a `pending-` id of its own lands in the
         thread without the tree needing to know anything about in-flight state.
         Sorting is by `created_at` and replies render oldest-first, so `now`
         puts it at the bottom of the thread — where the author just typed it. */
      const optimistic: FeedPost = {
        id: tempReplyId,
        author_id: myId ?? "",
        body: text,
        whisper_link: ownLink,
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + PUBLIC_FEED_TTL_MS).toISOString(),
        parent_post_id: postId,
        is_anonymous: isAnonymous,
        like_count: 0,
        reply_count: 0,
        send_state: "sending",
      };

      /* Composer cleared and the reply on screen in the same commit. This is the
         whole point: the author's next action is not blocked on the network. */
      setPosts(current => [optimistic, ...current.map(post => post.id === postId ? { ...post, reply_count: (post.reply_count ?? 0) + 1 } : post)]);
      setReplyTextMap((map) => ({ ...map, [postId]: "" }));
      setReplyOpen((map) => ({ ...map, [postId]: false }));
      setExpandedThreads((map) => ({ ...map, [postId]: true }));
      setReplySendingMap((map) => ({ ...map, [postId]: false }));
      pendingRepliesRef.current.set(tempReplyId, { parentId: postId, text, isAnonymous, counted: true });

      void deliverReply(optimistic, postId, text, isAnonymous);
    },
    [replyTextMap, replyAnonymousMap, showToast, myId, ownLink, deliverReply]
  );

  /* Held in a ref so `requestSend` keeps a stable identity: `sendReply` is a
     fresh closure whenever the draft changes, and putting it in the controller's
     dependency list would re-render every post in the feed on every keystroke. */
  const sendReplyRef = useRef(sendReply);
  useEffect(() => { sendReplyRef.current = sendReply; }, [sendReply]);

  const requestSend = useCallback((postId: string) => {
    if (!requireAccount("reply")) return;
    void sendReplyRef.current(postId);
  }, [requireAccount]);

  const toggleReplyIdentity = useCallback((postId: string) => {
    setReplyAnonymousMap((current) => ({ ...current, [postId]: !(current[postId] ?? true) }));
  }, []);

  const deletingPosts = useRef(new Set<string>());

  async function deletePost(postId: string) {
    if (deletingPosts.current.has(postId) || !removals.begin(postId, postsRef.current, subtreeIds(postsRef.current, postId))) return;
    deletingPosts.current.add(postId);
    setDeleteTarget(null);
    postsRef.current = removals.filter(postsRef.current);
    setPosts(current => removals.filter(current));
    try {
      const { data, error } = await withOperationDeadline(signal => supabase.rpc("delete_own_feed_post", { p_post_id: postId }).abortSignal(signal));
      if (error || (data?.success !== true && data?.error !== "not_found")) throw new Error("Delete failed");
      removals.confirm(postId);
      if (currentRemovalScope.current !== removals) return;
      setRootOrder(current => current.filter(id => id !== postId));
    } catch {
      if (currentRemovalScope.current !== removals) return;
      postsRef.current = removals.rollback(postId, postsRef.current);
      setPosts(postsRef.current);
      showToast("Couldn't delete that post. It has been restored.", { variant: "error" });
    } finally { deletingPosts.current.delete(postId); }
  }

  /* ---------------------------------------------------------------------
     Engagement
     --------------------------------------------------------------------- */

  const toggleLike = useCallback(
    async (postId: string) => {
      if (!requireAccount("like this")) return;
      if (likesInFlight.current.has(postId)) return;
      likesInFlight.current.add(postId);

      const wasLiked = Boolean(likedRef.current[postId]);
      const beforeCount = likeCountRef.current[postId] ??
        postsRef.current.find((post) => post.id === postId)?.like_count ?? 0;
      const desired = !wasLiked;
      const optimisticCount = Math.max(0, beforeCount + (desired ? 1 : -1));
      likedRef.current = { ...likedRef.current, [postId]: desired };
      likeCountRef.current = { ...likeCountRef.current, [postId]: optimisticCount };
      /* The heart and the reaction are one row: un-liking through the tap must
         clear the emoji, and liking must not leave a stale kind behind. */
      reactionRef.current = { ...reactionRef.current, [postId]: desired ? "like" : null };
      setReaction(reactionRef.current);
      setLiked(likedRef.current);
      setLikeCount((current) => ({ ...current, [postId]: optimisticCount }));
      setLikeRows((current) => [
        ...current.filter((row) => !(row.post_id === postId && row.user_id === myId)),
        ...(desired ? [{ post_id: postId, user_id: myId }] : []),
      ]);
      vibrate(HAPTIC.tap);

      const reconcile = (snapshot: { count: number; liked: boolean }) => {
        likedRef.current = { ...likedRef.current, [postId]: snapshot.liked };
        likeCountRef.current = { ...likeCountRef.current, [postId]: snapshot.count };
        reactionRef.current = { ...reactionRef.current, [postId]: snapshot.liked ? "like" : null };
        setReaction(reactionRef.current);
        setLiked(likedRef.current);
        setLikeCount((current) => ({ ...current, [postId]: snapshot.count }));
        setLikeRows((current) => [
          ...current.filter((row) => !(row.post_id === postId && row.user_id === myId)),
          ...(snapshot.liked ? [{ post_id: postId, user_id: myId }] : []),
        ]);
      };

      try {
        const { changed } = await writeFeedLike(postId, myId, desired);
        if (!changed) {
          /* A duplicate insert or empty delete is success for the *desired*
             state, but the optimistic +1/-1 was not a real row change. */
          const snapshot = await readPostLikeSnapshot(postId, myId);
          if (snapshot) reconcile(snapshot);
          else {
            likeCountRef.current = { ...likeCountRef.current, [postId]: beforeCount };
            setLikeCount((current) => ({ ...current, [postId]: beforeCount }));
          }
        }
      } catch (error) {
        /* An older gateway can still race before ON CONFLICT is applied. Only
           treat 23505 as success when a fresh read proves our row exists. */
        if (!wasLiked && (error as { code?: string })?.code === "23505") {
          const snapshot = await readPostLikeSnapshot(postId, myId);
          if (snapshot?.liked) { reconcile(snapshot); return; }
        }
        showToast(safeErrorMessage(error));
        likedRef.current = { ...likedRef.current, [postId]: wasLiked };
        likeCountRef.current = { ...likeCountRef.current, [postId]: beforeCount };
        reactionRef.current = { ...reactionRef.current, [postId]: wasLiked ? "like" : null };
        setReaction(reactionRef.current);
        setLiked(likedRef.current);
        setLikeCount((current) => ({ ...current, [postId]: beforeCount }));
        setLikeRows((current) => [
          ...current.filter((row) => !(row.post_id === postId && row.user_id === myId)),
          ...(wasLiked ? [{ post_id: postId, user_id: myId }] : []),
        ]);
      } finally {
        likesInFlight.current.delete(postId);
      }
    },
    [myId, requireAccount, showToast]
  );

  /**
   * Change the viewer's reaction — the desired-state write behind the tray.
   *
   * Three things move together and must move in one frame, or the row lies:
   * the viewer's kind, the public tally bucket, and the total the heart shows.
   * The write is idempotent (`upsert … on conflict update`), so pressing the
   * reaction you already gave a second time is the *remove*, which is what
   * `nextReaction` returns.
   *
   * Failure restores all three from the snapshot taken before the press. A
   * refused write never leaves a reaction on screen that the server does not
   * have, and it never silently reverts to a heart the reader did not choose.
   */
  const reactTo = useCallback(
    async (postId: string, pressed: FeedReaction | null) => {
      if (!myId) {
        requireAccount("react to this");
        return;
      }
      if (likesInFlight.current.has(postId)) return;

      const beforeKind = reactionRef.current[postId] ?? (likedRef.current[postId] ? "like" : null);
      const desired = pressed === null ? null : nextReaction(beforeKind, pressed);
      if (desired === beforeKind) return;

      likesInFlight.current.add(postId);
      const beforeLiked = Boolean(likedRef.current[postId]);
      const beforeCount = likeCountRef.current[postId] ??
        postsRef.current.find((post) => post.id === postId)?.like_count ?? 0;

      const total = Math.max(0, beforeCount + (desired ? (beforeKind ? 0 : 1) : -1));

      reactionRef.current = { ...reactionRef.current, [postId]: desired };
      setReaction(reactionRef.current);
      likedRef.current = { ...likedRef.current, [postId]: Boolean(desired) };
      likeCountRef.current = { ...likeCountRef.current, [postId]: total };
      setLiked(likedRef.current);
      setLikeCount((current) => ({ ...current, [postId]: total }));
      setLikeRows((current) => [
        ...current.filter((row) => !(row.post_id === postId && row.user_id === myId)),
        ...(desired ? [{ post_id: postId, user_id: myId }] : []),
      ]);
      vibrate(HAPTIC.tap);

      try {
        await writeFeedReaction(postId, myId, desired);
        if (areReactionsAvailable() === false) {
          /* The column was missing after all: the write landed as a plain
             heart, so the row must show a heart rather than an emoji the
             database cannot store. */
          reactionRef.current = { ...reactionRef.current, [postId]: desired ? "like" : null };
          setReaction(reactionRef.current);
        }
      } catch (error) {
        reactionRef.current = { ...reactionRef.current, [postId]: beforeKind };
        setReaction(reactionRef.current);
        likedRef.current = { ...likedRef.current, [postId]: beforeLiked };
        likeCountRef.current = { ...likeCountRef.current, [postId]: beforeCount };
        setLiked(likedRef.current);
        setLikeCount((current) => ({ ...current, [postId]: beforeCount }));
        showToast(safeErrorMessage(error));
      } finally {
        likesInFlight.current.delete(postId);
      }
    },
    [myId, requireAccount, showToast]
  );

  const toggleReplyBox = useCallback((postId: string) => {
    if (!requireAccount("reply")) return;
    setReplyOpen((map) => ({ ...map, [postId]: !map[postId] }));
  }, [requireAccount]);

  const setReplyText = useCallback((postId: string, value: string) => {
    setReplyTextMap((map) => ({ ...map, [postId]: value }));
  }, []);

  const loadConversationPage = useCallback(async (postId: string, more = false) => {
    if (threadRequests.current.has(postId)) return;
    threadRequests.current.add(postId); setThreadLoading(map => ({ ...map, [postId]: true }));
    try {
      const page = await fetchConversationPage(postId, more ? threadCursors.current.get(postId) ?? null : null);
      const rows = page ? page.rows : more ? [] : await fetchThread(postId);
      if (rows) {
        const clean = await hydrateMissingFeedLikes(rows.map(sanitize), myIdRef.current || null);
        threadsLoaded.current.add(postId); setPosts(current => mergeRows(current, clean)); seedLikes(clean); void seedReactions(clean);
      }
      threadCursors.current.set(postId, page?.cursor ?? null);
      setThreadHasMore(map => ({ ...map, [postId]: page?.hasMore ?? false }));
    } catch { showToast("Couldn't load replies. Try again."); }
    finally { threadRequests.current.delete(postId); setThreadLoading(map => ({ ...map, [postId]: false })); }
  }, [seedLikes, showToast]);
  const toggleThread = useCallback(async (postId: string) => {
    const willOpen = !expandedRef.current[postId];
    expandedRef.current = { ...expandedRef.current, [postId]: willOpen }; setExpandedThreads(expandedRef.current);
    if (willOpen && !threadsLoaded.current.has(postId)) await loadConversationPage(postId);
  }, [loadConversationPage]);

  /**
   * Opens the reply card for a whisper.
   *
   * Readable signed out (a guest may look at a public conversation); sending
   * still goes through `requestSend`, which is where the account gate lives.
   * The thread is loaded once — `threadsLoaded` is the same flag the inline
   * thread uses, so opening the sheet and then the inline thread costs one
   * request, not two.
   */
  const openReplies = useCallback((postId: string) => {
    setReplySheetId(postId);
    expandedRef.current = { ...expandedRef.current, [postId]: true };
    setExpandedThreads(expandedRef.current);
    if (!threadsLoaded.current.has(postId)) void loadConversationPage(postId);
  }, [loadConversationPage]);

  const closeReplies = useCallback(() => setReplySheetId(null), []);

  /* The whisper behind the sheet, with its children attached — the same node
     the card received, so a reply that just arrived is already in it. */
  const replySheetPost = useMemo(() => {
    if (!replySheetId) return null;
    const found = posts.find((post) => post.id === replySheetId);
    /* A row that lost its children (a thread that has not loaded yet) still
       renders the post: an empty conversation is a state the sheet shows, not a
       reason to refuse to open it. */
    return found ? ({ ...found, children: (found as FeedPostNode).children ?? [] } as FeedPostNode) : null;
  }, [posts, replySheetId]);

  /* "Open full conversation" keeps the old destination one tap away. */
  const openPostPage = useCallback((postId: string) => {
    if (myIdRef.current) queueFeedInterestEvents(myIdRef.current, [{ post_id: postId, kind: "open" }]);
    router.push(`/post/${encodeURIComponent(postId)}`);
  }, []);

  /**
   * Casts or changes a poll vote, optimistically.
   *
   * The viewer's own step is the one part of the tally that is knowable
   * locally: the option they just left loses one, the option they tapped
   * gains one, and the bars appear on the tap instead of after the round
   * trip — the same arithmetic the native feed already ships. The RPC's
   * authoritative tallies replace the estimate when they land, and a refusal
   * restores the exact choice and counts captured here, so no number the
   * server never wrote survives longer than the request that failed. The
   * pending spinner on the card stays where it was: it marks the write in
   * flight, it no longer gates what the reader sees.
   */
  const vote = useCallback(
    async (postId: string, optionIndex: number) => {
      if (!requireAccount("vote in this poll")) return;
      if (pollPendingRef.current[postId]) return;

      /* The maps are seeded lazily (the card falls back to the post's own
         `poll_counts`/`viewer_vote`), so the optimistic step starts from
         whichever the tap actually found — map entry first, post row second.
         Rollback below restores the MAP entries, which hands the card back
         to that same fallback. */
      const post = postsRef.current.find((row) => row.id === postId);
      const previousChoice = pollChoiceRef.current[postId] ?? null;
      const previousCounts = pollCountsRef.current[postId] ?? null;
      const baseChoice = previousChoice ?? post?.viewer_vote ?? null;
      const baseCounts = previousCounts ?? post?.poll_counts ?? null;
      const optimisticCounts = optimisticVote(baseCounts, baseChoice, optionIndex);

      pollPendingRef.current = { ...pollPendingRef.current, [postId]: true };
      setPollPending({ ...pollPendingRef.current });
      pollChoiceRef.current = { ...pollChoiceRef.current, [postId]: optionIndex };
      pollCountsRef.current = { ...pollCountsRef.current, [postId]: optimisticCounts };
      setPollChoice({ ...pollChoiceRef.current });
      setPollCounts({ ...pollCountsRef.current });
      vibrate(HAPTIC.tap);

      try {
        const result = await votePoll(postId, optionIndex);

        if ("error" in result) {
          /* Roll the bars and the choice back to exactly what the tap found. */
          const restoredChoice = { ...pollChoiceRef.current };
          if (previousChoice === null) delete restoredChoice[postId];
          else restoredChoice[postId] = previousChoice;
          const restoredCounts = { ...pollCountsRef.current };
          if (previousCounts === null) delete restoredCounts[postId];
          else restoredCounts[postId] = previousCounts;
          pollChoiceRef.current = restoredChoice;
          pollCountsRef.current = restoredCounts;
          setPollChoice(restoredChoice);
          setPollCounts(restoredCounts);
          showToast(result.error);
        } else {
          pollChoiceRef.current = { ...pollChoiceRef.current, [postId]: optionIndex };
          pollCountsRef.current = { ...pollCountsRef.current, [postId]: result.counts };
          setPollChoice({ ...pollChoiceRef.current });
          setPollCounts({ ...pollCountsRef.current });
        }
      } finally {
        pollPendingRef.current = { ...pollPendingRef.current, [postId]: false };
        setPollPending({ ...pollPendingRef.current });
      }
    },
    [requireAccount, showToast]
  );

  /**
   * Spends this viewer's one look at a photo whisper.
   *
   * The state only ever moves forward — a failed request drops back to locked so
   * the tap can be retried, but a served photo is marked spent immediately,
   * because the receipt on the server has already been written by then.
   */
  const openImage = useCallback(
    async (postId: string) => {
      if (imageStateRef.current[postId] === "loading") return;

      const post = postsRef.current.find((item) => item.id === postId);
      const isAuthor = Boolean(post && post.author_id === myIdRef.current);
      const current = imageStateRef.current[postId] ?? (post?.viewer_image_viewed ? "spent" : "locked");
      if (!isAuthor && (current === "spent" || current === "unavailable")) return;

      const set = (state: FeedImageState) => {
        imageStateRef.current = { ...imageStateRef.current, [postId]: state };
        setImageState(imageStateRef.current);
      };

      set("loading");
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) { showToast("Login required"); set("locked"); return; }

        const res = await fetch("/api/feed/photo", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ postId }),
        });

        if (!res.ok) {
          const json = await res.json().catch(() => ({} as { error?: string }));
          showToast(json.error || "Couldn't open that photo.");
          set(res.status === 410 ? "spent" : res.status === 404 ? "unavailable" : "locked");
          return;
        }

        const blob = await res.blob();
        setPhotoGallery(null);
        setPhotoViewOnce(true);
        setPhotoUrl(URL.createObjectURL(blob));
        /* Authors are exempt from the receipt server-side, so their plate goes
           back to openable rather than spent. */
        set(isAuthor ? "locked" : "spent");
        vibrate(HAPTIC.tap);
      } catch (error) {
        console.error(error);
        showToast("Network error");
        set("locked");
      }
    },
    [showToast]
  );

  /**
   * Opens an ORDINARY photo.
   *
   * Deliberately not a branch of `openImage`: that one spends the viewer's
   * single look, and an ordinary photo has none to spend. This hands the
   * fullscreen viewer the photo's public address and writes nothing anywhere, so
   * the same picture can be opened as often as the viewer likes.
   */
  const openOrdinaryPhoto = useCallback((postId: string, requestedIndex = 0) => {
    const post = postsRef.current.find((item) => item.id === postId);
    if (!post || post.photo_view_once !== false) return;
    const count = Math.max(1, Math.min(4, 1 + (post.additional_image_previews?.length ?? 0)));
    const index = Math.max(0, Math.min(count - 1, requestedIndex));
    vibrate(HAPTIC.tap);
    setPhotoGallery({ postId, index, count });
    setPhotoViewOnce(false);
    setPhotoUrl(ordinaryPhotoUrl(postId, index));
  }, []);

  const navigatePhotoGallery = useCallback((direction: -1 | 1) => {
    if (!photoGallery || photoGallery.count < 2) return;
    const index = (photoGallery.index + photoGallery.count + direction) % photoGallery.count;
    setPhotoGallery({ ...photoGallery, index });
    setPhotoUrl(ordinaryPhotoUrl(photoGallery.postId, index));
  }, [photoGallery]);

  const closePhoto = useCallback(() => {
    setPhotoUrl((current) => {
      if (current?.startsWith("blob:")) URL.revokeObjectURL(current);
      return null;
    });
    setPhotoGallery(null);
  }, []);

  // A blob URL held across a navigation is a leaked decoded bitmap. Public
  // ordinary-photo addresses are stable URLs and must not be revoked.
  useEffect(() => {
    return () => { if (photoUrl?.startsWith("blob:")) URL.revokeObjectURL(photoUrl); };
  }, [photoUrl]);

  /* ---------------------------------------------------------------------
     Discovery
     --------------------------------------------------------------------- */

  /**
   * Brings one post into the timeline and puts the reader on it.
   *
   * Shared by the `?post=` deep link, Whisper of the Day and Surprise Me. A
   * shared link can point at a reply, so this walks up to the root — a reply
   * rendered as a root is exactly the orphaned, contextless card `buildPostTree`
   * exists to prevent — then loads that root's thread so the target has its
   * siblings around it.
   */
  const focusPost = useCallback(
    async (postId: string, preloaded?: FeedPost) => {
      const first = preloaded ? sanitize(preloaded) : await fetchPostById(postId);
      if (!first) {
        showToast("That whisper is no longer available.");
        return;
      }

      if (first.parent_post_id) {
        router.push(`/post/${encodeURIComponent(postId)}`);
        return;
      }
      const chain: FeedPost[] = [sanitize(first)];
      const hydratedChain = await hydrateMissingFeedLikes(chain, myIdRef.current || null);
      const root = hydratedChain[0];
      setPosts((current) => mergeRows(current, hydratedChain));
      setRootOrder((current) => (current.includes(root.id) ? current : [root.id, ...current]));
      seedLikes(hydratedChain); void seedReactions(hydratedChain);

      if (root.id !== postId) {
        const thread = await fetchThread(root.id);
        if (thread) {
          const clean = await hydrateMissingFeedLikes(thread.map(sanitize), myIdRef.current || null);
          threadsLoaded.current.add(root.id);
          setPosts((current) => mergeRows(current, clean));
          seedLikes(clean); void seedReactions(clean);
        }
        // Reveal only the ancestor path to a shared reply, not every branch.
        const ancestors = Object.fromEntries(chain.slice(0, -1).map((post) => [post.id, true]));
        expandedRef.current = { ...expandedRef.current, ...ancestors };
        setExpandedThreads(expandedRef.current);
      }

      setHighlight(postId);
      scrollToPost(postId);
    },
    [router, scrollToPost, seedLikes, showToast]
  );

  // A shared link. Read from `location` rather than `useSearchParams` so this
  // page needs no Suspense boundary to prerender.
  const deepLinkHandled = useRef(false);
  useEffect(() => {
    if (!ready || deepLinkHandled.current) return;
    deepLinkHandled.current = true;

    const target = new URLSearchParams(window.location.search).get("post");
    if (target && /^[0-9a-f-]{36}$/i.test(target)) router.replace(`/post/${encodeURIComponent(target)}`);
  }, [ready, router]);

  const surprise = useCallback(async () => {
    setSurprising(true);
    try {
      let row = await fetchRandomPost(seenRandom.current);
      /* Seen everything. Clearing the exclusion list is the difference between
         "Surprise Me" going dead and it starting a second lap. */
      if (!row && seenRandom.current.length) {
        seenRandom.current = [];
        row = await fetchRandomPost([]);
      }

      if (!row) {
        showToast("Nothing new to surprise you with yet.");
        return;
      }

      seenRandom.current = [...seenRandom.current, row.id];
      await focusPost(row.id, row);
    } finally {
      setSurprising(false);
    }
  }, [focusPost, showToast]);

  /*
   * The three ways into the composer.
   *
   * All of them open the same sheet and differ only in what it opens *with*, which
   * is why they all bump one nonce rather than each owning a flag: the composer
   * reads the prefill triplet at the moment the nonce changes, so setting the three
   * values and then bumping is the whole protocol.
   */
  const answerDailyQuestion = useCallback(() => {
    if (!requireAccount("answer today's question")) return;
    setPrefillBody(`${dailyQuestion}\n\n`);
    setPrefillTopic("question");
    setPrefillPoll(false);
    setPrefillNonce((nonce) => nonce + 1);
    setComposerOpen(true);
  }, [dailyQuestion, requireAccount]);

  const focusComposer = useCallback(() => {
    if (!requireAccount("post")) return;
    setPrefillBody("");
    setPrefillTopic(null);
    setPrefillPoll(false);
    setPrefillNonce((nonce) => nonce + 1);
    setComposerOpen(true);
  }, [requireAccount]);

  const startPoll = useCallback(() => {
    if (!requireAccount("start a poll")) return;
    setPrefillBody("");
    setPrefillTopic(null);
    setPrefillPoll(true);
    setPrefillNonce((nonce) => nonce + 1);
    setComposerOpen(true);
  }, [requireAccount]);

  /* ---------------------------------------------------------------------
     Sheets
     --------------------------------------------------------------------- */

  const copyLink = useCallback(
    async (post: FeedPost) => {
      try {
        await navigator.clipboard.writeText(feedPostUrl(post.id));
        showToast("Link copied", { variant: "subtle" });
      } catch {
        showToast("Couldn't copy that link.");
      }
    },
    [showToast]
  );

  const submitReport = useCallback(
    async (post: FeedPost, reason: ReportReason, details: string) => {
      setReporting(true);
      const result = await reportPost(post.id, myId, reason, details);
      setReporting(false);

      if (!result.ok) {
        showToast(result.error);
        return;
      }
      setReportTarget(null);
      showToast("Thanks — Whisper Officials will take a look at this.");
    },
    [myId, showToast]
  );

  const block = useCallback(
    async (post: FeedPost) => {
      const result = await blockAuthor(post.author_id, myId);
      if (!result.ok) {
        showToast(result.error);
        return;
      }
      /* Their posts come out of the timeline immediately. The server filter will
         agree on the next load; waiting for it would leave the person you just
         blocked on screen. */
      const authorId = post.author_id;
      setPosts((current) => current.filter((item) => item.author_id !== authorId));
      setRootOrder((current) => {
        const gone = new Set(
          postsRef.current.filter((item) => item.author_id === authorId).map((item) => item.id)
        );
        return current.filter((id) => !gone.has(id));
      });
      showToast("Blocked. You won't see their whispers again.");
    },
    [myId, showToast]
  );

  /*
   * Save or unsave a post.
   *
   * Optimistic, because a save is the viewer's own fact and moves by exactly one —
   * the same reasoning that makes likes optimistic. The Set is flipped before the
   * round trip and rolled back only if the server disagrees, so the bookmark fills
   * the instant it is tapped. A `null` result means the feature is not installed;
   * the menu already hides the control in that case, so this just no-ops.
   */
  const toggleSavePost = useCallback(
    async (post: FeedPost) => {
      if (!requireAccount("save this")) return;
      const id = post.id;
      const wasSaved = savedIds.has(id);

      setSavedIds((current) => {
        const next = new Set(current);
        if (wasSaved) next.delete(id);
        else next.add(id);
        return next;
      });

      try {
        const nowSaved = await toggleSave(id);
        if (nowSaved === null) {
          /* No migration — undo the optimistic flip and remember it is off, so the
             menu stops offering the row. */
          setSavedIds((current) => {
            const next = new Set(current);
            if (wasSaved) next.add(id);
            else next.delete(id);
            return next;
          });
          setSavesOn(false);
          return;
        }

        setSavesOn(true);
        /* Reconcile with the server's answer in case it disagrees with the guess —
           e.g. the same post was saved on another device between load and tap. */
        setSavedIds((current) => {
          const next = new Set(current);
          if (nowSaved) next.add(id);
          else next.delete(id);
          return next;
        });
        showToast(nowSaved ? "Saved." : "Removed from saved.");
      } catch (error) {
        console.error(error);
        setSavedIds((current) => {
          const next = new Set(current);
          if (wasSaved) next.add(id);
          else next.delete(id);
          return next;
        });
        showToast("Couldn't save that. Try again.");
      }
    },
    [requireAccount, savedIds, showToast]
  );

  /**
   * Instant repost / undo, optimistic with a server write-through. The device
   * mirror flips for a responsive control, but a missing migration is a failed
   * write, not a successful repost: any server refusal restores the previous
   * state and tells the author what happened.
   */
  const toggleRepost = useCallback(
    async (postId: string) => {
      if (!requireAccount("repost this")) return;
      const wasReposted = Boolean(repostedRef.current[postId]);

      repostedRef.current = { ...repostedRef.current, [postId]: !wasReposted };
      setReposted(repostedRef.current);
      setRepostCount((current) => ({
        ...current,
        [postId]: Math.max(0, (current[postId] ?? 0) + (wasReposted ? -1 : 1)),
      }));
      flipLocalRepost(postId);
      vibrate(HAPTIC.tap);
      repostsInFlight.current.add(postId);

      try {
        const serverState = await writeRepost(postId, myId, wasReposted);
        if (serverState === null) throw new Error("Reposts aren't available on this server yet.");
        confirmServerRepost(postId, serverState);
        repostedRef.current = { ...repostedRef.current, [postId]: serverState };
        setReposted(repostedRef.current);
        if (!wasReposted && serverState) showToast("Reposted.", { variant: "subtle" });
      } catch (error) {
        console.error(error);
        showToast("Couldn't repost that. Try again.");
        flipLocalRepost(postId);
        repostedRef.current = { ...repostedRef.current, [postId]: wasReposted };
        setReposted(repostedRef.current);
        setRepostCount((current) => ({
          ...current,
          [postId]: Math.max(0, (current[postId] ?? 0) + (wasReposted ? 1 : -1)),
        }));
      } finally {
        repostsInFlight.current.delete(postId);
      }
    },
    [myId, requireAccount, showToast]
  );

  const openRepost = useCallback((post: FeedPost) => setRepostTarget(post), []);
  const openAnalytics = useCallback((post: FeedPost) => setAnalyticsTarget(post), []);

  /* The fourth way into the composer: with a quote attached and a cleared
     draft, following the same nonce protocol as the other three. */
  const startQuote = useCallback((post: FeedPost) => {
    if (!requireAccount("quote this")) return;
    setQuoteTarget({ id: post.id, authorId: post.author_id, body: post.body });
    setPrefillBody("");
    setPrefillTopic(null);
    setPrefillPoll(false);
    setPrefillNonce((nonce) => nonce + 1);
    setComposerOpen(true);
  }, [requireAccount]);

  const requestTranslate = useCallback((post: FeedPost) => {
    setTranslateNonce((current) => ({ ...current, [post.id]: (current[post.id] ?? 0) + 1 }));
  }, []);

  const copyText = useCallback(
    async (post: FeedPost) => {
      try {
        await navigator.clipboard.writeText(post.body);
        showToast("Post text copied", { variant: "subtle" });
      } catch {
        showToast("Couldn't copy that text.");
      }
    },
    [showToast]
  );

  /* Optimistic local hide + server negative-interest signal when signed in. */
  const hidePost = useCallback(
    (post: FeedPost) => {
      hidePostLocal(post.id);
      if (myIdRef.current && post.author_id !== myIdRef.current) {
        queueFeedInterestEvents(
          myIdRef.current,
          [{ post_id: post.id, kind: "not_interested" }],
          true
        );
      }
      showToast("Got it — you'll see fewer posts like this.");
    },
    [showToast]
  );

  const dismissRepost = useCallback(
    (post: FeedPost) => {
      dismissRepostLocal(post.id);
      showToast("Got it — that repost is hidden.");
    },
    [showToast]
  );

  /* A tapped hashtag becomes the feed's search term — the body stays honest
     because the filter is visible in the search bar it opens. */
  const filterHashtag = useCallback((tag: string) => {
    setSearch(`#${tag}`);
    setSearchOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const requestDelete = useCallback((postId: string) => setDeleteTarget(postId), []);
  const openMenu = useCallback((post: FeedPost) => setMenuPost(post), []);
  const openShare = useCallback((post: FeedPost) => setSharePost(post), []);

  /**
   * Pull to refresh.
   *
   * THE CURSOR IS THE WHOLE FIX. Reloading page 0 replaces the list with the
   * top of the ranking, and on every sort except `new` a whisper posted since
   * the reader last looked has not earned a rank yet — it is below the fold of
   * a page it is not on. Refresh therefore also asks for everything created
   * after the newest instant already on screen, sorted by time, and puts those
   * rows on top. The reload still happens: it refreshes counts and the ranking
   * beneath them, which is what the reader is also asking for.
   *
   * `pendingNew` is folded in by the same query — the ids it holds arrived over
   * the socket and are all newer than the cursor — so nothing announced is
   * lost by clearing it.
   */
  const refreshFeed = useCallback(async () => {
    if (refreshingRef.current || isConversation) return;
    refreshingRef.current = true;
    setRefreshing(true);
    vibrate(HAPTIC.tap);
    setPendingNew([]);
    window.scrollTo({ top: 0, behavior: "instant" });

    try {
      // A fresh server recommendation session + session-seen deal guarantees fresh posts.
      const memory = readFeedVisitMemory();
      const onScreenTop = postsRef.current.filter(post => !post.parent_post_id).slice(0, 8).map(post => post.id);
      const previousTop = onScreenTop.length > 0 ? onScreenTop : memory.lastTopIds;
      const cursor = postsRef.current.reduce<string | null>((newest, post) => !newest || Date.parse(post.created_at) > Date.parse(newest) ? post.created_at : newest, memory.newestSeenAt);
      await loadPage(0, true, { previousTop, newer: cursor ? fetchNewerPosts(query, cursor).catch(() => []) : Promise.resolve([]) });
      window.scrollTo({ top: 0, behavior: "instant" });
    } catch {
      showToast("Couldn't refresh. Please try again.", { variant: "error" });
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }, [loadPage, query, showToast, isConversation]);

  const composerOpenRef = useRef(composerOpen);
  useLayoutEffect(() => { composerOpenRef.current = composerOpen; }, [composerOpen]);

  useEffect(() => {
    if (!ready || isConversation) return;
    let hidden = document.visibilityState === "hidden";
    const onVisibility = () => {
      if (document.visibilityState === "hidden") { hidden = true; return; }
      if (hidden) {
        hidden = false;
        /* Don't reload underneath an open composer (e.g. returning from an OS photo picker). */
        if (!composerOpenRef.current) void refreshFeed();
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && !composerOpenRef.current) {
        void refreshFeed();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [ready, isConversation, refreshFeed]);

  /** A downward gesture at the very top refreshes the feed on touchscreens and
   * desktop. Ignore fields and buttons so composing and tapping never pull the
   * timeline; use scrollY because the document (not the column) is the scroller. */
  const startPull = useCallback((y: number, target: EventTarget | null) => {
    if (isConversation || refreshingRef.current || window.scrollY > 3) return;
    const element = target instanceof Element ? target : null;
    if (element?.closest("button, a, input, textarea, select, [role='dialog']")) return;
    pullStart.current = y;
    pullDistanceRef.current = 0;
  }, [isConversation]);
  const movePull = useCallback((y: number) => {
    if (pullStart.current === null) return;
    if (window.scrollY > 3) { pullStart.current = null; pullDistanceRef.current = 0; setPullDistance(0); return; }
    const delta = Math.max(0, y - pullStart.current);
    pullDistanceRef.current = Math.min(110, delta <= 0 ? 0 : Math.pow(delta, 0.86) * 1.05);
    setPullDistance(pullDistanceRef.current);
  }, []);
  const cancelPull = useCallback(() => {
    pullStart.current = null; pullDistanceRef.current = 0; setPullDistance(0);
  }, []);
  useEffect(() => {
    const prior = document.documentElement.style.overscrollBehaviorY;
    document.documentElement.style.overscrollBehaviorY = "contain";
    return () => { document.documentElement.style.overscrollBehaviorY = prior; };
  }, []);
  const endPull = useCallback(() => {
    if (pullStart.current === null) return;
    const readyToRefresh = pullDistanceRef.current >= 65;
    pullStart.current = null;
    pullDistanceRef.current = 0;
    setPullDistance(0);
    if (readyToRefresh) void refreshFeed();
  }, [refreshFeed]);

  useEffect(() => {
    const handleWindowMouseMove = (event: MouseEvent) => {
      if (pullStart.current !== null && (event.buttons & 1) === 1) {
        movePull(event.clientY);
      }
    };
    const handleWindowMouseUp = () => {
      if (pullStart.current !== null) endPull();
    };
    window.addEventListener("mousemove", handleWindowMouseMove, { passive: true });
    window.addEventListener("mouseup", handleWindowMouseUp, { passive: true });
    return () => {
      window.removeEventListener("mousemove", handleWindowMouseMove);
      window.removeEventListener("mouseup", handleWindowMouseUp);
    };
  }, [movePull, endPull]);

  /* ---------------------------------------------------------------------
     The controller
     --------------------------------------------------------------------- */

  const controller: FeedController = useMemo(
    () => ({
      myId,
      replyCost: FEED_REPLY_COST,
      reducedMotion,
      likeCount,
      liked,
      repostCount,
      reposted,
      savedIds: savesOn === false ? null : savedIds,
      quotes,
      translateNonce,
      replyOpen,
      replyText: replyTextMap,
      replyAnonymous: replyAnonymousMap,
      replySending: replySendingMap,
      expanded: expandedThreads,
      threadLoading,
      pollCounts,
      pollChoice,
      pollPending,
      imageState,
      onToggleLike: toggleLike,
      onOpenReplies: openReplies,
      reaction,
      onReact: (postId, next) => void reactTo(postId, next),
      onToggleRepost: toggleRepost,
      onOpenRepost: openRepost,
      onOpenAnalytics: openAnalytics,
      onQuote: startQuote,
      onToggleSave: (post) => void toggleSavePost(post),
      onToggleReplyBox: toggleReplyBox,
      onReplyTextChange: setReplyText,
      onToggleReplyIdentity: toggleReplyIdentity,
      onRequestSend: requestSend,
      onToggleThread: toggleThread,
      threadHasMore,
      onLoadMoreThread: (postId: string) => { void loadConversationPage(postId, true); },
      onRequestDelete: requestDelete,
      onShare: openShare,
      onVote: vote,
      onOpenImage: openImage,
      onOpenOrdinaryPhoto: openOrdinaryPhoto,
      onOpenMenu: openMenu,
      onRetryPost: retryPost,
      friendStates,
      onFriendAction,
      onHashtag: filterHashtag,
      onOpenPost: (postId) => {
        if (myIdRef.current) {
          queueFeedInterestEvents(myIdRef.current, [{ post_id: postId, kind: "open" }]);
        }
        router.push(`/post/${encodeURIComponent(postId)}`);
      },
      conversationMode: isConversation,
    }),
    [
      myId, reducedMotion, likeCount, liked, reaction, reactTo,
      repostCount, reposted, savedIds, savesOn,
      quotes, translateNonce, replyOpen, replyTextMap, replyAnonymousMap, replySendingMap,
      expandedThreads, threadLoading, pollCounts, pollChoice, pollPending, imageState,
      toggleLike, toggleRepost, openRepost, openAnalytics, startQuote, toggleSavePost,
      toggleReplyBox, setReplyText, requestSend, toggleReplyIdentity, openReplies, toggleThread, threadHasMore, loadConversationPage, requestDelete,
      openShare, vote, openImage, openOrdinaryPhoto, openMenu, retryPost, friendStates, onFriendAction,
      filterHashtag, router, isConversation,
    ]
  );

  return (
    <main
      onTouchStart={(event) => startPull(event.touches[0]?.clientY ?? 0, event.target)}
      onTouchMove={(event) => movePull(event.touches[0]?.clientY ?? 0)}
      onTouchEnd={endPull}
      onTouchCancel={cancelPull}
      onPointerDown={(event) => { if (event.pointerType === "mouse" && event.button === 0) startPull(event.clientY, event.target); }}
      onPointerMove={(event) => { if (event.pointerType === "mouse") movePull(event.clientY); }}
      onPointerUp={(event) => { if (event.pointerType === "mouse") endPull(); }}
      onPointerCancel={cancelPull}
      className={`feed-page min-h-screen theme-bg-gradient pb-28 ${
        chromeHidden ? "is-chrome-hidden" : ""
      }`}
    >
      {/* `body` pads by the safe-area inset, so the timeline scrolls up into the
          strip under the notch with nothing behind it. Every other screen is
          inset and never reaches that strip; this is the one whose column runs to
          the edge. Zero height, and therefore free, without an inset. */}
      <div className="feed-statusbar" aria-hidden />

      {/* The bar and the tabs pin as one object and retract as one object.
          Mounted as a sibling of `.feed-shell`, not inside it: the shell's
          max-width is the timeline column, and a sticky header trapped in that
          column is what made the chrome look cut short on anything wider than
          a phone. Two separately sticky elements used to mean two stacked
          blurs and a tab row whose sticky `top` had to be animated to keep up. */}
      {isConversation || searchPage ? (
        <header className="feed-chrome feed-conversation-header">
          <div className="feed-conversation-header-inner">
            <Link href="/public-feed" aria-label="Back to public feed" className="feed-conversation-back"><ArrowLeft size={20} /></Link>
            <div><strong>{isConversation ? "Conversation" : "Search whispers"}</strong><span>{isConversation ? "Post and all replies" : "Find posts and topics"}</span></div>
          </div>
        </header>
      ) : <div className="feed-chrome">
        <FeedTopBar
          authorId={myId}
          guest={isGuest}
          onGuestCta={() => setGateAction("join the conversation")}
          onOpenDrawer={() => setDrawerOpen(true)}
          onOpenSearch={() => router.push("/feed-search") }
          searchOpen={searchPage}
          hasDiscovery={Boolean(spotlight) || !answeredToday}
        />

        {!searchPage && <FeedTabs
          sort={sort}
          topic={topic}
          onSortChange={setSort}
          onTopicChange={setTopic}
          reducedMotion={reducedMotion}
          showTopics={mode !== "fallback"}
        />}
      </div>}

      {!isConversation && (pullDistance > 3 || refreshing) && (
        <div
          className={`feed-pull-indicator ${pullDistance >= 65 ? "is-armed" : ""} ${refreshing ? "is-refreshing" : ""}`}
          role="status"
          aria-live="polite"
          style={{
            height: refreshing ? "3rem" : `${Math.max(36, Math.min(68, Math.round(pullDistance * 0.68)))}px`,
            opacity: refreshing ? 1 : Math.min(1, pullDistance / 36),
          }}
        >
          <span className="feed-pull-disc" aria-hidden>
            {refreshing ? (
              <Loader2 size={15} className="animate-spin" />
            ) : (
              <ArrowDown
                size={15}
                style={{
                  transform: `rotate(${pullDistance >= 65 ? 180 : Math.round((pullDistance / 65) * 140)}deg)`,
                  transition: "transform 140ms cubic-bezier(0.22, 1, 0.36, 1)",
                }}
              />
            )}
          </span>
          <span>
            {refreshing ? "Refreshing whispers…" : pullDistance >= 65 ? "Release to refresh" : "Pull down to refresh"}
          </span>
        </div>
      )}
      <div className="feed-shell">
        <AnimatePresence initial={false}>
          {!isConversation && (searchPage || searchOpen || Boolean(search)) && (
            <motion.div
              key="feed-search"
              className="feed-search-collapse"
              initial={reducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
              animate={reducedMotion ? { opacity: 1 } : { height: "auto", opacity: 1 }}
              exit={reducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
              transition={reducedMotion ? { duration: 0 } : tween.base}
            >
              <FeedSearchBar value={search} onSearch={setSearch} autoFocus={searchPage} />
              <FeedSearchFilters value={search} onChange={setSearch} />
              {searchPage && <FeedSearchExplore query={search} viewerId={myId} sort={sort} onSort={setSort} onSearch={setSearch} onTopic={setTopic} />}
            </motion.div>
          )}
        </AnimatePresence>

        {/* A guest is told once, calmly, what needs an account — so the prompt on
            the first like is a reminder rather than a surprise. It scrolls away
            with the column instead of taking a permanent row of the chrome. */}
        {isGuest && (
          <div className="feed-guest-strip">
            <span>
              You&apos;re reading as a guest. <strong>Sign up</strong> to like, reply or post.
            </span>
            <button type="button" onClick={() => setGateAction("join the conversation")}>
              Sign up
            </button>
          </div>
        )}

        {/* No panel around this. The timeline is one column of hairline-separated
            rows running edge to edge — a post inside its own rounded rectangle, inside another rounded rectangle, on a gradient, is three frames around
            one paragraph, and it is what made the page read as boxes rather than
            as a feed. */}
        <FeedEntranceScope><section
          className="feed-timeline"
          aria-label={isConversation ? "Post conversation and replies" : "Public feed timeline"}
          aria-busy={loading || refreshing}
        >
          {(loading || refreshing) && roots.length === 0 ? (
            <FeedSkeleton />
          ) : feedLoadError && roots.length === 0 ? (
            <EmptyState icon={<MessageSquareDashed size={26} />} title="Couldn't load the feed"
              description="Please check your connection and try again."
              action={{ label: "Retry", onClick: () => setFeedRetry(value => value + 1) }} />
          ) : roots.length === 0 ? (
            isConversation ? (
              <EmptyState icon={<MessageSquareDashed size={26} />} title="Post unavailable" description="This whisper has expired or was removed." />
            ) : filtering ? (
              <EmptyState
                icon={<SearchX size={26} />}
                title="Nothing matches"
                description="No live whisper fits that filter. The feed only holds the last week, so there is less here than you might expect."
                action={{
                  label: "Clear filters",
                  onClick: () => {
                    setTopic(null);
                    setSearch("");
                  },
                }}
              />
            ) : (
              <EmptyState
                icon={<MessageSquareDashed size={26} />}
                title="The feed is quiet"
                description="Posts here disappear after a week, so there is nothing to catch up on yet. Say the first thing."
                action={{ label: "Write a post", onClick: focusComposer }}
              />
            )
          ) : (
            <>
              {roots.map((post) => (
                /* Only a permalink dates a post in full — the timeline is
                   scanned, so it keeps the compact "5h". */
                <FeedPostCard
                  key={post.id}
                  node={post}
                  firstEntranceIds={roots.slice(0, 8).map(post => post.id)}
                  controller={controller}
                  depth={0}
                  highlightId={highlight}
                  focalId={isConversation ? focusId : null}
                />
              ))}

              {threadUnavailable && <p className="feed-end" role="status">Replies are temporarily unavailable on this server.</p>}
              {!isConversation && moreAvailable ? (
                <div ref={sentinelRef} className="feed-sentinel">
                  {/* Shimmer only while a page is actually in flight. A
                      permanent skeleton at the foot of the list claims a
                      request that isn't running. */}
                  {loadingMore && <FeedSkeleton rows={1} />}
                </div>
              ) : !isConversation ? (
                <p className="feed-end">You&apos;re all caught up.</p>
              ) : null}
            </>
          )}
        </section></FeedEntranceScope>
      </div>

      {!isGuest && (
      <FeedDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        authorId={myId}
        displayName={anonName(myId)}
        handle={username || null}
        question={dailyQuestion}
        spotlight={spotlight}
        surprising={surprising}
        onAnswerQuestion={answerDailyQuestion}
        onOpenSpotlight={(post) => router.push(`/post/${encodeURIComponent(post.id)}`)}
        onSurprise={() => void surprise()}
        onStartPoll={startPoll}
        reducedMotion={reducedMotion}
        isCreator={isCreator === true}
      />
      )}

      <FeedComposerSheet
        open={composerOpen}
        /* A dismissed quote compose drops the attachment — the next open
           starts clean rather than quoting something abandoned. */
        onClose={() => {
          setComposerOpen(false);
          setQuoteTarget(null);
        }}
        authorId={myId}
        ownLink={ownLink}
        postCost={FEED_POST_COST}
        /* Text is free and photos cost 20 once, so the sheet's own button has to
           know both numbers to quote the draft it is holding. */
        photoCost={FEED_PHOTO_POST_COST}
        prefillNonce={prefillNonce}
        prefillBody={prefillBody}
        prefillTopic={prefillTopic}
        prefillPoll={prefillPoll}
        maxChars={maxFeedChars}
        canFeature={myVerified}
        verified={myVerified}
        maxPhotos={maxFeedPhotos}
        cooldownSeconds={cooldownSeconds}
        quote={quoteTarget}
        onRemoveQuote={() => setQuoteTarget(null)}
        onSubmit={createPost}
      />

      {/* Hidden while a full-screen surface is up, so it cannot float over a
          sheet it has no relationship with. */}
      <FeedFab
        onClick={focusComposer}
        hidden={isConversation || drawerOpen || composerOpen || Boolean(photoUrl)}
        reducedMotion={reducedMotion}
      />

      {/* Announced rather than injected: a post that jumped into a ranked feed
          would reorder the list under the reader's thumb. */}
      <AnimatePresence>
        {pendingNew.length > 0 && !loading && (
          <motion.button
            type="button"
            onClick={() => void refreshFeed()}
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -12 }}
            animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -12 }}
            /* A tween with no overshoot: the pill slides in and stops. */
            transition={reducedMotion ? { duration: 0 } : tween.fast}
            className="feed-new-pill"
          >
            <ArrowUp size={14} aria-hidden />
            {pendingNew.length === 1 ? "1 new whisper" : `${pendingNew.length} new whispers`}
          </motion.button>
        )}
      </AnimatePresence>

      <FeedPostMenu
        post={menuPost}
        isMine={Boolean(menuPost && menuPost.author_id === myId)}
        saved={savesOn === false ? null : Boolean(menuPost && savedIds.has(menuPost.id))}
        onClose={() => setMenuPost(null)}
        onCopyLink={(post) => void copyLink(post)}
        onCopyText={(post) => void copyText(post)}
        onShare={openShare}
        onToggleSave={(post) => void toggleSavePost(post)}
        onQuote={startQuote}
        onTranslate={requestTranslate}
        onOpenAnalytics={openAnalytics}
        onHide={hidePost}
        onReport={setReportTarget}
        onBlock={(post) => void block(post)}
        onDelete={(post) => requestDelete(post.id)}
      />

      <FeedShareSheet
        post={sharePost}
        onClose={() => setSharePost(null)}
        onCopy={(post) => void copyLink(post)}
        onQuote={startQuote}
        onCopyText={(post) => void copyText(post)}
      />

      <FeedRepostSheet
        post={repostTarget}
        reposted={Boolean(repostTarget && reposted[repostTarget.id])}
        onClose={() => setRepostTarget(null)}
        onToggleRepost={(post) => void toggleRepost(post.id)}
        onQuote={startQuote}
        onDismiss={dismissRepost}
      />

      <FeedAnalyticsSheet
        post={analyticsPost}
        likes={analyticsPost ? (likeCount[analyticsPost.id] ?? analyticsPost.like_count ?? 0) : 0}
        replies={analyticsPost ? (analyticsPost.reply_count ?? 0) : 0}
        reposts={analyticsPost ? (repostCount[analyticsPost.id] ?? 0) : 0}
        saved={savesOn === false ? null : Boolean(analyticsPost && savedIds.has(analyticsPost.id))}
        onClose={() => setAnalyticsTarget(null)}
      />

      <FeedReportSheet
        post={reportTarget}
        submitting={reporting}
        onClose={() => setReportTarget(null)}
        onSubmit={(post, reason, details) => void submitReport(post, reason, details)}
      />

      {/* The line between reading and writing. A guest can open a shared link and
          read it exactly as a member does; the first attempt to like, reply,
          repost, vote, save or post lands here instead of failing silently. */}
      <SignUpGate
        open={Boolean(gateAction)}
        action={gateAction}
        onClose={() => setGateAction(null)}
      />

      {/* Rendered unconditionally: the viewer owns its own `AnimatePresence` and
          reads `src === null` as closed. Unmounting it here instead would delete
          the exiting element before its exit could play. */}
      <FeedPhotoViewer
        src={photoUrl}
        viewOnce={photoViewOnce}
        onClose={closePhoto}
        photoIndex={photoGallery?.index ?? 0}
        photoCount={photoGallery?.count ?? 1}
        onNavigate={navigatePhotoGallery}
      />

      {/* No reply confirmation: a dialog earns its place when an action spends
          money or destroys something, and a free reply does neither. Delete keeps
          one, because that is irreversible. */}
      {deleteTarget && (
        <ConfirmDialog
          title="Delete this post?"
          description="It will disappear from the public feed along with every reply under it."
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => { void deletePost(deleteTarget); }}
        />
      )}

      <BottomNavigation />
      {/* The reply card lives at the page root, not inside a row: a dialog
          nested in a virtualised list would be unmounted the moment the row
          scrolled out, and it must survive the feed moving underneath it. */}
      <FeedReplySheet
        post={replySheetPost}
        loading={Boolean(replySheetId && threadLoading[replySheetId])}
        hasMore={Boolean(replySheetId && threadHasMore[replySheetId])}
        onLoadMore={() => { if (replySheetId) void loadConversationPage(replySheetId, true); }}
        composer={{
          value: (replySheetId && replyTextMap[replySheetId]) || "",
          sending: Boolean(replySheetId && replySendingMap[replySheetId]),
          isAnonymous: replySheetId ? replyAnonymousMap[replySheetId] ?? true : true,
          cost: FEED_REPLY_COST,
          onChange: setReplyText,
          onToggleIdentity: () => { if (replySheetId) toggleReplyIdentity(replySheetId); },
          onSend: (postId) => requestSend(postId),
        }}
        reducedMotion={reducedMotion}
        onClose={closeReplies}
        onOpenPost={(postId) => { closeReplies(); openPostPage(postId); }}
      />
    </main>
  );
}
