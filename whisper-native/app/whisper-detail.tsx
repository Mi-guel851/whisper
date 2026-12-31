import { useAccount } from "@/lib/account";
import { optimisticFeedIdentity } from "@/lib/feedIdentity";
import { borderlessPopupStyle } from "@/lib/popupChrome";
import { useFeedImpressionTracker } from "@/lib/useFeedImpressions";
import { FlashList } from "@shopify/flash-list";
import { scheduleIdleTask } from "@/lib/idleTask";
import { safeErrorMessage } from "@/lib/errors";
import { SparkTextInput } from "@/components/ui/SparkTextInput";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router, useLocalSearchParams } from "expo-router";
import { BlurView } from "@/lib/safeBlur";
import { BLUR_METHOD } from "@/lib/blur";
import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, Text, View, ScrollView, type TextInput } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import * as Clipboard from "expo-clipboard";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardShift } from "@/components/KeyboardShift";

import { CoinTipSheet } from "@/components/CoinTipSheet";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { FeedAnalyticsSheet } from "@/components/feed/FeedAnalyticsSheet";
import { FeedShareSheet } from "@/components/feed/FeedShareSheet";
import { useSignInGate } from "@/components/SignInPrompt";
import { BackButton } from "@/components/ui/BackButton";
import { IconButton } from "@/components/GradientButton";
import { EmptyState, LoadingScreen, Screen } from "@/components/Screen";
import { WhisperDetailSkeleton } from "@/components/skeleton/presets";
import { Sheet, SheetRow } from "@/components/Sheet";
import { FeedCard } from "@/components/feed/FeedCard";
import { useMorphTarget } from "@/lib/morphOverlay";
import { postMorphTarget } from "@/lib/sharedMorph";
import { FEED_REPLY_COST, fetchWallet } from "@/lib/coins";
import { PUBLIC_FEED_TTL_MS, apiBase, blockAuthor, claimFeedPhoto, createFeedPost, fetchPost, fetchPostsByIds, fetchQuoteRefs, fetchThread, fetchConversationPage, type ConversationCursor, reportPost, sanitizePost, toggleLike } from "@/lib/feed";
import { clearPostRetry, emitOwnPostEvent, pendingPostId, registerPostRetry } from "@/lib/ownPosts";
import { cacheKey, useCacheHydrate, writeCache } from "@/lib/offlineCache";
import { buildFocalConversation, flattenThread, type FlattenedThreadEntry } from "@/lib/threadTree";
import { optimisticLike, optimisticVote } from "@/lib/feedState";
import { formatCoins, timeAgo } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { useAnonName } from "@/lib/identity";
import { loadProfilePin, pinPost, unpinPost, type ProfilePin } from "@/lib/profilePins";
import { canPinPost, nextPinAfterDelete, pinMenuLabel, pinRefusal, pinRefusalMessage } from "@/lib/pinCore";
import { useSession } from "@/lib/session";
import { useVerified } from "@/lib/verified";
import { isOnline, subscribeNetwork } from "@/lib/net";
import { useToast } from "@/lib/toast";
import { useFeedEngagement } from "@/lib/useFeedEngagement";
import { EngagementCell, useEngagementSlice } from "@/components/EngagementCell";
import { recordFeedInterest } from "@/lib/feedRecommendations";
import { hydrateMissingFeedLikes, readPostLikeSnapshot } from "@/lib/feedLikes";
import { COLORS, GLASS, GRADIENT_COLORS, RADIUS, useStyles } from "@/lib/theme";
import { supabase } from "@/lib/supabase";
import { NetworkChip } from "@/components/NetworkChip";
import type { FeedPost } from "@/lib/types";

/**
 * One post and its thread.
 *
 * THE RECURSION QUESTION, AGAIN, AND WHY THIS SCREEN EXISTS
 *
 * The web app renders replies inline under their parent, four levels deep,
 * because a page can afford to. A `FlatList` cannot: nested virtualised lists
 * inside a virtualised list is the classic way to make a phone drop frames, and
 * a thread of unknown depth makes the item height unknowable in advance.
 *
 * So this screen shows the root post as a card, then flattens the entire
 * recursive reply tree into a single FlatList. Replies stay grouped under
 * their parent with bounded indentation, and each card remains interactive.
 * No nested virtualized lists or tap-to-load step hide deeper replies.
 *
 * THE COMPOSER
 *
 * At the bottom, always visible, and free: a reply costs nothing
 * (`FEED_REPLY_COST` is 0, and the database only charges for roots). The
 * composer posts through the same `/api/coins/feed-post` route as a new post,
 * with `parentPostId` set.
 */
export default function WhisperDetail() {
  const styles = useStyles(makeStyles);
  const params = useLocalSearchParams() as { postId?: string };
  const postId = typeof params.postId === "string" ? params.postId : "";

  const insets = useSafeAreaInsets();
  const { userId, session } = useSession();
  const ownProfile = useAccount(userId).profile;
  /* Pinning is a verified-badge privilege: the menu hides the pin row for
     everyone else, and the database refuses them either way. */
  const myVerified = useVerified(userId);
  const { gate, prompt: signInPrompt } = useSignInGate();
  const { showToast } = useToast();
  const {
    store: engagementStore,
    savesAvailable,
    markReposts,
    markSaved,
    toggleRepost,
    toggleSaved,
  } = useFeedEngagement(userId);

  const [root, setRoot] = useState<FeedPost | null>(null);
  const [replies, setReplies] = useState<FeedPost[]>([]);
  const pageCursor = useRef<ConversationCursor | null>(null);
  const [moreReplies, setMoreReplies] = useState(false);
  const [pagingReplies, setPagingReplies] = useState(false);
  const pagingBusy = useRef(false);
  const [quotedPosts, setQuotedPosts] = useState<Record<string, FeedPost | null>>({});
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState("");
  const [replyParent, setReplyParent] = useState(postId);
  const replyInputRef = useRef<TextInput>(null);
  useEffect(() => { setReplyParent(postId); }, [postId]);
  const [isAnonymous, setIsAnonymous] = useState(true);
  const [sending, setSending] = useState(false);
  const submissionBusy = useRef(false);
  const [liked, setLiked] = useState<Record<string, boolean>>({});
  const [likeCounts, setLikeCounts] = useState<Record<string, number>>({});
  /* Keep the next tap's baseline in sync even if the previous request resolves
     before React commits its update. The in-flight guard prevents overlapping
     writes; the refs prevent a fast unlike from reading a stale closure. */
  const likedRef = useRef<Record<string, boolean>>({});
  const likeCountsRef = useRef<Record<string, number>>({});
  useEffect(() => { likedRef.current = liked; }, [liked]);
  useEffect(() => { likeCountsRef.current = likeCounts; }, [likeCounts]);
  const likesInFlight = useRef<Set<string>>(new Set());
  const [replyCounts, setReplyCounts] = useState<Record<string, number>>({});
  const photoRequests = useRef(new Set<string>());
  const photoScope = useRef(""); photoScope.current = JSON.stringify([userId, postId]);
  const [claimedPhoto, setClaimedPhoto] = useState<Record<string, string>>({});
  const [imageState, setImageState] = useState<Record<string, "locked" | "loading" | "spent" | "unavailable">>({});
  const [balance, setBalance] = useState<number | null>(null);
  const [menuPost, setMenuPost] = useState<FeedPost | null>(null);
  /* Which whisper opens this viewer profile — the same server row the profile
     and the feed menu edit. */
  const [pin, setPin] = useState<ProfilePin>({ postId: null, available: true });
  const [analyticsPost, setAnalyticsPost] = useState<FeedPost | null>(null);
  const analyticsSlice = useEngagementSlice(engagementStore, analyticsPost?.id ?? "");
  const [shareTarget, setShareTarget] = useState<FeedPost | null>(null);
  const [tipping, setTipping] = useState(false);
  const [pollChoices, setPollChoices] = useState<Record<string, number>>({});
  const [pollCounts, setPollCounts] = useState<Record<string, number[]>>({});
  const [online, setOnline] = useState(isOnline());
  useEffect(() => subscribeNetwork(() => setOnline(isOnline())), []);
  const rootRef = useRef<FeedPost | null>(null);
  rootRef.current = root;
  const repliesRef = useRef<FeedPost[]>([]);
  repliesRef.current = replies;

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void loadProfilePin(userId).then((result) => {
      if (alive) setPin(result);
    });
    return () => {
      alive = false;
    };
  }, [userId]);

  /** Pin / unpin from the thread post-options sheet. */
  const togglePin = async (post: FeedPost) => {
    if (!userId) return;
    const isPinned = pin.postId === post.id;

    if (!isPinned) {
      const refusal = pinRefusal(post, userId, myVerified);
      if (refusal) {
        showToast(pinRefusalMessage(refusal), { variant: "warning" });
        return;
      }
    }

    const ok = isPinned ? await unpinPost(userId, post.id) : await pinPost(userId, post.id);
    if (!ok) {
      showToast("Couldn't change your pinned whisper.", { variant: "error" });
      void loadProfilePin(userId).then(setPin);
      return;
    }

    setPin((current) => ({ ...current, postId: isPinned ? null : post.id }));
    /* Re-read once: if the pin moved on another device, or this delete matched
       nothing because it had, the label follows the server rather than memory. */
    void loadProfilePin(userId).then(setPin);
    showToast(isPinned ? "Unpinned from your profile." : "Pinned to your profile.", {
      variant: "subtle",
    });
  };

  const rootAuthorName = useAnonName(root?.author_id);
  const rootAuthor = root?.is_anonymous === false
    ? root.author_display_name?.trim() || root.author_username || rootAuthorName
    : rootAuthorName;

  /* OFFLINE: the thread paints from disk while the network is asked. Only on a
     first paint — a refresh must never rewind a thread someone is reading. */
  const hydrated = useRef(false);
  const loadAliveRef = useRef(true);
  useCacheHydrate<{ root: FeedPost | null; replies: FeedPost[] }>(
    postId ? cacheKey("thread", userId ?? "guest", postId) : null,
    (saved: { root: FeedPost | null; replies: FeedPost[] }) => {
      if (hydrated.current) return;
      hydrated.current = true;
      // Public posts can be hidden, blocked or reported between visits. Never
      // paint an unverified disk snapshot while an online direct read is pending.
      if (isOnline()) return;
      if (saved.root) setRoot(saved.root);
      if (saved.replies?.length) setReplies(saved.replies);
      setLoading(false);
    }
  );

  const load = useCallback(async (isAlive?: () => boolean) => {
    if (!isOnline()) {
      setLoading(false);
      return;
    }
    let alive = true;
    const canUpdate = () => alive && (!isAlive || isAlive()) && loadAliveRef.current;
    const page = await fetchConversationPage(postId);
    if (!canUpdate()) return;
    let post: FeedPost | null = page?.root ?? null;
    let replies: FeedPost[] = page?.rows ?? [];
    pageCursor.current = page?.cursor ?? null; setMoreReplies(page?.hasMore ?? false);
    if (!page) {
      const target = await fetchPost(postId);
      const ancestors: FeedPost[] = target ? [target] : [];
      const visited = new Set(ancestors.map(row => row.id));
      while (ancestors[0]?.parent_post_id && ancestors.length < 12) {
        const parent = await fetchPost(ancestors[0].parent_post_id!);
        if (!parent || visited.has(parent.id)) break;
        visited.add(parent.id); ancestors.unshift(parent);
      }
      const first = ancestors[0] ?? null;
      post = first && !first.parent_post_id ? first : null;
      const thread = post ? await fetchThread(post.id) : [];
      replies = [...new Map([...ancestors.slice(1), ...thread].map(row => [row.id,row])).values()];
    }
    // A null direct read also means the post was hidden, blocked or reported.
    // Preserve an offline snapshot only while actually offline; otherwise clear
    // the old thread so a restricted row never remains visible after a refresh.
    if (!post) {
      if (hydrated.current && !isOnline()) return;
      if (!canUpdate()) return;
      setRoot(null);
      if (!canUpdate()) return;
      setReplies([]);
      if (!canUpdate()) return;
      setLoading(false);
      return;
    }

    /* Direct root and ancestor reads lack viewer_liked / like_count; the
       recursive RPC fills only descendants. Do one side query for the missing
       fields before making any heart tappable, also for legacy thread reads. */
    const all = await hydrateMissingFeedLikes([post, ...replies], userId);
    const [hydratedRoot, ...hydratedReplies] = all;
    if (!canUpdate()) return;
    setRoot(hydratedRoot);
    if (userId && hydratedRoot.author_id !== userId) {
      void recordFeedInterest(userId, [{ post_id: hydratedRoot.id, kind: "open" }]).catch(() => {});
    }
    if (!canUpdate()) return;
    setReplies(hydratedReplies);
    void writeCache(cacheKey("thread", userId ?? "guest", postId), { root: hydratedRoot, replies: hydratedReplies });

    void markReposts(all);
    void markSaved(all);
    void (async () => {
      const refs = await fetchQuoteRefs(all.map((row) => row.id));
      const uniqueIds = [...new Set(Object.values(refs))];
      const targets = new Map((await fetchPostsByIds(uniqueIds)).map(row => [row.id, row]));
      if (!canUpdate()) return;
      setQuotedPosts(Object.fromEntries(Object.entries(refs).map(([id, quotedId]) => [id, targets.get(quotedId) ?? null])));
    })().catch(() => {});
    if (!canUpdate()) return;

    setLiked((current) => {
      const next = { ...current };
      for (const row of all) {
        if (!likesInFlight.current.has(row.id) && typeof row.viewer_liked === "boolean") next[row.id] = row.viewer_liked;
      }
      return next;
    });
    if (!canUpdate()) return;
    setLikeCounts((current) => {
      const next = { ...current };
      for (const row of all) {
        if (!likesInFlight.current.has(row.id) && typeof row.like_count === "number") next[row.id] = row.like_count;
      }
      return next;
    });
    if (!canUpdate()) return;
    setReplyCounts((current) => {
      const next = { ...current };
      for (const row of all) next[row.id] = Number(row.reply_count ?? 0);
      return next;
    });
    if (!canUpdate()) return;
    setImageState((current) => {
      const next = { ...current };
      for (const row of all) {
        if (row.has_image && !next[row.id]) {
          next[row.id] = row.author_id !== userId && row.viewer_image_viewed ? "spent" : "locked";
        }
      }
      return next;
    });
    if (!canUpdate()) return;
    setPollChoices((current) => {
      const next = { ...current };
      for (const row of all) if (typeof row.viewer_vote === "number") next[row.id] = row.viewer_vote;
      return next;
    });
    if (!canUpdate()) return;
    setPollCounts((current) => {
      const next = { ...current };
      for (const row of all) if (row.poll_counts) next[row.id] = row.poll_counts;
      return next;
    });

    if (!canUpdate()) return;

    setLoading(false);
  }, [markReposts, markSaved, postId, userId]);

  useEffect(() => {
    let alive = true;
    loadAliveRef.current = alive;
    const task = scheduleIdleTask(() => {
      void load(() => alive).catch(() => {
        if (alive) { setLoading(false); showToast("Couldn't load the conversation. Try again.", { variant: "error" }); }
      });
    });
    return () => {
      task.cancel();
      alive = false;
      loadAliveRef.current = alive;
    };
  }, [load]);

  useEffect(() => {
    if (!userId) return;
    void fetchWallet(userId).then((wallet) => setBalance(wallet?.balance ?? 0));
  }, [userId]);

  const toggle = useCallback(
    async (post: FeedPost) => {
      if (!userId || likesInFlight.current.has(post.id)) return;
      likesInFlight.current.add(post.id);
      const wasLiked = likedRef.current[post.id] ?? Boolean(post.viewer_liked);
      const beforeCount = likeCountsRef.current[post.id] ?? post.like_count ?? 0;
      const optimistic = optimisticLike(beforeCount, wasLiked);
      likedRef.current = { ...likedRef.current, [post.id]: optimistic.liked };
      likeCountsRef.current = { ...likeCountsRef.current, [post.id]: optimistic.count };
      setLiked((current) => ({ ...current, [post.id]: optimistic.liked }));
      setLikeCounts((current) => ({ ...current, [post.id]: optimistic.count }));
      vibrate("select");

      const reconcile = (snapshot: { count: number; liked: boolean }) => {
        likedRef.current = { ...likedRef.current, [post.id]: snapshot.liked };
        likeCountsRef.current = { ...likeCountsRef.current, [post.id]: snapshot.count };
        setLiked((current) => ({ ...current, [post.id]: snapshot.liked }));
        setLikeCounts((current) => ({ ...current, [post.id]: snapshot.count }));
      };
      try {
        const result = await toggleLike(post.id, userId, wasLiked);
        if (!result.changed) {
          const snapshot = await readPostLikeSnapshot(post.id, userId);
          if (snapshot) reconcile(snapshot);
          else {
            likeCountsRef.current = { ...likeCountsRef.current, [post.id]: beforeCount };
            setLikeCounts((current) => ({ ...current, [post.id]: beforeCount }));
          }
        }
        showToast(optimistic.liked ? "Liked" : "Like removed", { variant: "subtle" });
      } catch (error) {
        if (!wasLiked && (error as { code?: string })?.code === "23505") {
          const snapshot = await readPostLikeSnapshot(post.id, userId);
          if (snapshot?.liked) { reconcile(snapshot); return; }
        }
        likedRef.current = { ...likedRef.current, [post.id]: wasLiked };
        likeCountsRef.current = { ...likeCountsRef.current, [post.id]: beforeCount };
        setLiked((current) => ({ ...current, [post.id]: wasLiked }));
        setLikeCounts((current) => ({ ...current, [post.id]: beforeCount }));
        showToast("Couldn't save that like.", { variant: "error" });
      } finally {
        likesInFlight.current.delete(post.id);
      }
    },
    [showToast, userId]
  );

  const vote = useCallback(
    async (post: FeedPost, index: number) => {
      if (!userId) return;

      const previous = pollChoices[post.id] ?? null;
      setPollChoices((current) => ({ ...current, [post.id]: index }));
      setPollCounts((current) => ({
        ...current,
        [post.id]: optimisticVote(current[post.id] ?? post.poll_counts ?? [], previous, index),
      }));

      const { error } = await supabase.rpc("vote_public_feed_poll", {
        p_post_id: post.id,
        p_option_index: index,
      });

      if (error) {
        setPollChoices((current) => {
          const next = { ...current };
          if (previous === null) delete next[post.id];
          else next[post.id] = previous;
          return next;
        });
        showToast("Couldn't record that vote.", { variant: "error" });
      } else {
        showToast("Vote recorded", { variant: "subtle" });
      }
    },
    [pollChoices, showToast, userId]
  );

  const openPhoto = useCallback(
    async (post: FeedPost) => {
      if (!session?.access_token) return;
      if (!isOnline()) { showToast("Connect to open a view-once photo.", { variant: "subtle" }); return; }
      const scope = JSON.stringify([userId, postId]);
      const key = `${scope}:${post.id}`;
      if (post.send_state || photoRequests.current.has(key)) return;
      photoRequests.current.add(key);

      setImageState((current) => ({ ...current, [post.id]: "loading" }));
      const result = await claimFeedPhoto(post.id, session.access_token).finally(() => photoRequests.current.delete(key));
      if (!loadAliveRef.current || photoScope.current !== scope) return;

      if ("error" in result) {
        setImageState((current) => ({ ...current, [post.id]: "unavailable" }));
        showToast(safeErrorMessage(result.error), { variant: "error" });
        return;
      }

      setClaimedPhoto((current) => ({ ...current, [post.id]: result.uri }));
      setImageState((current) => ({ ...current, [post.id]: "spent" }));
    },
    [session?.access_token, showToast, userId, postId]
  );

  const reply = useCallback(async () => {
    const body = draft.trim();
    if (!body || !userId || sending || submissionBusy.current) return;

    if (!session?.access_token) {
      showToast("Your session expired. Sign in again.", { variant: "error" });
      return;
    }

    /* ------------------------------------------------------------------
       INSTANT, LIKE THE WEB'S REPLY BOX.
       The draft clears and the reply lands at the bottom of the thread in the
       same commit, marked `sending`; the request runs behind it. A refusal
       flips the row to `failed` with a Retry and puts the text back in the
       composer, so nothing the author typed is ever lost.
       -------------------------------------------------------------- */
    submissionBusy.current = true; setSending(true);
    const tempId = pendingPostId();
    /* Same shape the server returns, so the swap on confirmation is a rename
       and nothing on screen moves. */
    const optimistic: FeedPost = {
      id: tempId,
      author_id: userId,
      body,
      whisper_link: root?.whisper_link ?? "",
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + PUBLIC_FEED_TTL_MS).toISOString(),
      parent_post_id: replyParent,
      is_anonymous: isAnonymous,
      ...optimisticFeedIdentity(isAnonymous, ownProfile),
      like_count: 0,
      reply_count: 0,
      send_state: "sending" as const,
    };

    setDraft("");
    setReplies((current) => [...current, optimistic]);
    emitOwnPostEvent({ kind: "optimistic", post: optimistic });
    setReplyCounts((current) => ({ ...current, [replyParent]: (current[replyParent] ?? 0) + 1 }));
    vibrate("select");

    const deliver = async (id: string) => {
      const result = await createFeedPost({ body, parentPostId: replyParent, isAnonymous }, session.access_token).catch(() => ({ error: "Your reply could not be sent. Tap Retry." }));

      if ("error" in result) {
        setReplies((current) =>
          current.map((reply) => (reply.id === id ? { ...reply, send_state: "failed" as const } : reply))
        );
        setReplyCounts((current) => ({ ...current, [replyParent]: Math.max(0, (current[replyParent] ?? 1) - 1) }));
        emitOwnPostEvent({ kind: "failed", tempId: id, post: { ...optimistic, id, send_state: "failed" } });
        setDraft((current) => current || body);
        registerPostRetry(id, retry);
        showToast(safeErrorMessage(result.error), { variant: "error" });
        return;
      }

      clearPostRetry(id);
      const confirmed = { ...sanitizePost(result.post), parent_post_id: replyParent };
      setReplies((current) => current.map((reply) => (reply.id === id ? confirmed : reply)));
      emitOwnPostEvent({ kind: "confirmed", tempId: id, post: confirmed });
      vibrate("success");
    };

    /* Registered before the first attempt so a failed row can be retried from
       the thread even if the screen has been left and returned to. */
    const retry = () => {
      setReplies(current => current.map(row => row.id === tempId ? { ...row, send_state: "sending" } : row));
      setReplyCounts(current => ({ ...current, [replyParent]: (current[replyParent] ?? 0) + 1 }));
      emitOwnPostEvent({ kind: "optimistic", post: optimistic });
      void deliver(tempId);
    };
    registerPostRetry(tempId, retry);
    void deliver(tempId).finally(() => { submissionBusy.current = false; if (loadAliveRef.current) setSending(false); });
  }, [draft, isAnonymous, replyParent, root?.whisper_link, sending, session?.access_token, showToast, userId]);

  const openAuthor = useCallback((post: FeedPost) => {
    /* Every author is an ordinary account: the tap opens their normal
       profile, the official account included. */
    router.push(
      post.author_id === userId
        ? "/profile"
        : { pathname: "/u", params: { userId: post.author_id } }
    );
  }, [userId]);

  const sharePost = useCallback((post: FeedPost) => {
    vibrate("tap");
    setShareTarget(post);
  }, []);

  const copyPostLink = useCallback(async (post: FeedPost) => {
    try {
      await Clipboard.setStringAsync(`${apiBase()}/post/${encodeURIComponent(post.id)}`);
      showToast("Link copied", { variant: "subtle" });
    } catch {
      showToast("Couldn't copy that link.", { variant: "error" });
    }
  }, [showToast]);

  const openAnalytics = useCallback((post: FeedPost) => {
    setAnalyticsPost(post);
  }, []);

  const loadMoreReplies = useCallback(async () => {
    if (pagingBusy.current || !moreReplies || !pageCursor.current || !isOnline()) return;
    pagingBusy.current = true; setPagingReplies(true);
    try {
      const page = await fetchConversationPage(postId, pageCursor.current);
      if (!loadAliveRef.current || !page) return;
      pageCursor.current = page.cursor; setMoreReplies(page.hasMore);
      const rows = page.rows;
      const nextReplies = [...new Map([...repliesRef.current, ...rows].map(row => [row.id, row])).values()];
      repliesRef.current = nextReplies;
      setReplies(nextReplies);
      void writeCache(cacheKey("thread", userId ?? "guest", postId), { root: rootRef.current, replies: nextReplies });
      setLiked(current => {
        const next = { ...current };
        for (const row of rows) if (!likesInFlight.current.has(row.id) && typeof row.viewer_liked === "boolean") next[row.id] = row.viewer_liked;
        return next;
      });
      setLikeCounts(current => {
        const next = { ...current };
        for (const row of rows) if (!likesInFlight.current.has(row.id) && typeof row.like_count === "number") next[row.id] = row.like_count;
        return next;
      });
      setReplyCounts(current => {
        const next = { ...current };
        for (const row of rows) next[row.id] = Math.max(next[row.id] ?? 0, Number(row.reply_count ?? 0));
        return next;
      });
      setImageState(current => {
        const next = { ...current };
        for (const row of rows) if (row.has_image && !next[row.id]) next[row.id] = row.author_id !== userId && row.viewer_image_viewed ? "spent" : "locked";
        return next;
      });
      setPollChoices(current => ({ ...current, ...Object.fromEntries(rows.filter(row => typeof row.viewer_vote === "number").map(row => [row.id, row.viewer_vote!])) }));
      setPollCounts(current => ({ ...current, ...Object.fromEntries(rows.filter(row => row.poll_counts).map(row => [row.id, row.poll_counts!])) }));
      void markReposts(rows); void markSaved(rows);
      void (async () => {
        const refs = await fetchQuoteRefs(rows.map(row => row.id));
        const targets = new Map((await fetchPostsByIds(Object.values(refs))).map(row => [row.id, row]));
        if (loadAliveRef.current) setQuotedPosts(current => ({ ...current, ...Object.fromEntries(Object.entries(refs).map(([id, quote]) => [id, targets.get(quote) ?? null])) }));
      })().catch(() => {});
    } catch { showToast("Couldn't load more replies. Try again.", { variant: "error" }); }
    finally { pagingBusy.current = false; if (loadAliveRef.current) setPagingReplies(false); }
  }, [markReposts, markSaved, moreReplies, postId, showToast, userId]);

  const trackVisible = useFeedImpressionTracker((item) => item?.post?.id ?? null);
  const viewabilityConfig = useRef({ viewAreaCoveragePercentThreshold: 5, minimumViewTime: 0 }).current;
  const focalConversation = useMemo(
    () => buildFocalConversation(postId, root, replies),
    [postId, root, replies]
  );
  const focalPost = focalConversation.focal ?? root;
  /* Shared-element destination (Phase B): the focal card's rect, so a feed
     row tap morphs into it. Keyed by the route's post id — the identity
     the source row asked for. */
  const focalMorphTarget = useMorphTarget(postId ? postMorphTarget(postId) : null);
  const ancestors = focalConversation.ancestors;
  const nestedReplies = focalConversation.replies;

  const focalAuthorAnon = useAnonName(focalPost?.author_id);
  const focalAuthor = focalPost?.is_anonymous === false
    ? focalPost.author_display_name?.trim() || focalPost.author_username || focalAuthorAnon
    : focalAuthorAnon;

  const replyTargetPost = useMemo(() => {
    const all = [...(root ? [root] : []), ...replies];
    return all.find((row) => row.id === replyParent) ?? focalPost ?? root;
  }, [focalPost, replies, replyParent, root]);
  const replyTargetAnon = useAnonName(replyTargetPost?.author_id);
  const replyTargetHandle = replyTargetPost
    ? replyTargetPost.is_anonymous === false && replyTargetPost.author_username
      ? `@${replyTargetPost.author_username.replace(/^@/, "")}`
      : `@${replyTargetAnon}`
    : null;

  const conversationRows = useMemo(
    () =>
      focalPost
        ? [
            {
              post: focalPost,
              depth: 0,
              parentPost: ancestors.length > 0 ? ancestors[ancestors.length - 1] : null,
              rootPost: root,
              railTop: ancestors.length > 0,
              railBottom: false,
            } as FlattenedThreadEntry,
            ...nestedReplies,
          ]
        : nestedReplies,
    [ancestors, focalPost, nestedReplies, root]
  );

  const header = useMemo(
    () => (
      <View>
        {ancestors.map((ancestor, idx) => (
          <EngagementCell key={ancestor.id} store={engagementStore} id={ancestor.id}>
            {(slice) => (
          <FeedCard
            post={ancestor}
            myId={userId ?? ""}
            isRoot={idx === 0}
            railTop={idx > 0}
            railBottom
            parentPost={idx > 0 ? ancestors[idx - 1] : null}
            rootPost={root}
            onPressParent={
              idx > 0
                ? () => router.push({ pathname: "/whisper-detail", params: { postId: ancestors[idx - 1].id } })
                : undefined
            }
            onPressRoot={
              root ? () => router.push({ pathname: "/whisper-detail", params: { postId: root.id } }) : undefined
            }
            liked={Boolean(liked[ancestor.id])}
            likeCount={likeCounts[ancestor.id] ?? ancestor.like_count ?? 0}
            replyCount={replyCounts[ancestor.id] ?? ancestor.reply_count ?? 0}
            reposted={Boolean(slice.reposted)}
            repostCount={slice.repostCount ?? 0}
            quotedPost={quotedPosts[ancestor.id] ?? null}
            onQuote={() => router.push({ pathname: "/create-whisper", params: { quotePostId: ancestor.id, quoteBody: ancestor.body.slice(0, 120) } })}
            onOpenQuote={() => {
              const quoted = quotedPosts[ancestor.id];
              if (quoted) router.push({ pathname: "/whisper-detail", params: { postId: quoted.id } });
            }}
            imageState={imageState[ancestor.id] ?? "locked"}
            openImageUri={claimedPhoto[ancestor.id] ?? null}
            pollCounts={pollCounts[ancestor.id]}
            pollChoice={pollChoices[ancestor.id] ?? null}
            onToggleLike={() => gate("To like this whisper", () => void toggle(ancestor))}
            onToggleRepost={() => void toggleRepost(ancestor)}
            onVote={(index: number) => void vote(ancestor, index)}
            onOpenGallery={() => void openPhoto(ancestor)}
            onOpenThread={() => {
              setReplyParent(ancestor.id);
              replyInputRef.current?.focus();
            }}
            onOpenThreadScreen={() => router.push({ pathname: "/whisper-detail", params: { postId: ancestor.id } })}
            onOpenAuthor={() => openAuthor(ancestor)}
            onOpenAnalytics={openAnalytics}
            onShare={() => void sharePost(ancestor)}
            onOpenMenu={() => setMenuPost(ancestor)}
            saved={savesAvailable ? Boolean(slice.saved) : null}
            onToggleSave={() => void toggleSaved(ancestor)}
            onTip={() => setTipping(true)}
          />
            )}
          </EngagementCell>
        ))}

        {root && focalPost ? (
          <View ref={focalMorphTarget.ref} onLayout={focalMorphTarget.onLayout} collapsable={false}>
          <EngagementCell store={engagementStore} id={focalPost.id}>
            {(slice) => (
          <FeedCard
            post={focalPost}
            myId={userId ?? ""}
            isRoot={ancestors.length === 0}
            isFocal
            railTop={ancestors.length > 0}
            parentPost={ancestors.length > 0 ? ancestors[ancestors.length - 1] : null}
            rootPost={root}
            onPressParent={
              ancestors.length > 0
                ? () => router.push({ pathname: "/whisper-detail", params: { postId: ancestors[ancestors.length - 1].id } })
                : undefined
            }
            onPressRoot={() => router.push({ pathname: "/whisper-detail", params: { postId: root.id } })}
            liked={Boolean(liked[focalPost.id])}
            likeCount={likeCounts[focalPost.id] ?? 0}
            replyCount={replyCounts[focalPost.id] ?? 0}
            reposted={Boolean(slice.reposted)}
            repostCount={slice.repostCount ?? 0}
            quotedPost={focalPost.id === root.id ? (quotedPosts[root.id] ?? null) : (quotedPosts[focalPost.id] ?? null)}
            onQuote={() => router.push({ pathname: "/create-whisper", params: { quotePostId: focalPost.id, quoteBody: focalPost.body.slice(0, 120) } })}
            onOpenQuote={() => {
              const quoted = quotedPosts[focalPost.id];
              if (quoted) router.push({ pathname: "/whisper-detail", params: { postId: quoted.id } });
            }}
            imageState={imageState[focalPost.id] ?? "locked"}
            openImageUri={claimedPhoto[focalPost.id] ?? null}
            pollCounts={pollCounts[focalPost.id]}
            pollChoice={pollChoices[focalPost.id] ?? null}
            onToggleLike={() => gate("To like this whisper", () => void toggle(focalPost))}
            onToggleRepost={() => void toggleRepost(focalPost)}
            onVote={(index: number) => void vote(focalPost, index)}
            onOpenGallery={() => void openPhoto(focalPost)}
            onOpenThread={() => {
              setReplyParent(focalPost.id);
              replyInputRef.current?.focus();
            }}
            onOpenThreadScreen={
              focalPost.id !== root.id
                ? () => router.push({ pathname: "/whisper-detail", params: { postId: root.id } })
                : undefined
            }
            onOpenAuthor={() => openAuthor(focalPost)}
            onOpenAnalytics={openAnalytics}
            onShare={() => void sharePost(focalPost)}
            onOpenMenu={() => setMenuPost(focalPost)}
            saved={savesAvailable ? Boolean(slice.saved) : null}
            onToggleSave={() => void toggleSaved(focalPost)}
            onTip={() => setTipping(true)}
          />
            )}
          </EngagementCell>
          </View>
        ) : null}

        <View style={styles.threadHeading}>
          <Ionicons name="chatbubbles-outline" size={14} color={COLORS.muted} />
          <Text style={styles.threadTitle}>
            {nestedReplies.length === 0
              ? "No replies yet"
              : `${nestedReplies.length} ${nestedReplies.length === 1 ? "reply" : "replies"}`}
          </Text>
          <Text style={styles.threadHint}>Replies are free</Text>
        </View>
      </View>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ancestors, focalPost, root, nestedReplies.length, liked, likeCounts, replyCounts, quotedPosts, imageState, claimedPhoto, pollChoices, pollCounts, savesAvailable, userId, engagementStore, focalMorphTarget]
  );

  /* The spinner is for an empty screen only. A thread hydrated from the cache
     paints immediately, and a loader over readable content is a bug. */
  if ((loading && !root) || !postId) {
    return (
      <Screen>
        <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false}>
          <WhisperDetailSkeleton />
        </ScrollView>
      </Screen>
    );
  }

  return (
    <Screen padded={false}>
      <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
        <BackButton onPress={() => router.back()} />
        <View style={styles.headerText}>
          <Text style={styles.headerTitle}>Post</Text>
          <View style={styles.headerSubRow}>
            <Text style={styles.headerSub} numberOfLines={1}>
              {focalPost ? `${focalAuthor} · ${timeAgo(focalPost.created_at)}` : "This post is gone"}
            </Text>
            {focalPost && focalPost.author_verified === true ? <VerifiedBadge size={14} userId={focalPost.author_id} /> : null}
          </View>
        </View>
        <NetworkChip />
        <IconButton
          icon="ellipsis-horizontal"
          size={40}
          onPress={() => (focalPost ?? root) && setMenuPost(focalPost ?? root)}
          accessibilityLabel="Post options"
        />
      </View>

      {/* ANDROID HAS ALREADY RESIZED THE WINDOW.
          `app.json` sets `softwareKeyboardLayoutMode: "resize"`, so the OS
          shrinks this screen when the keyboard opens. `behavior="height"` then
          shrinks the same content a second time by the same amount, which took
          the composer — the last child, and the only thing on screen that needs
          the space — down to nothing. `overflow: "hidden"` on the composer frame
          finished the job: the field and its caret were clipped out while still
          focused and still receiving characters. That is the "I can type but
          can't see it" report. iOS keeps `padding`, where nothing resizes. */}
      {/* iOS keeps its `padding` window behaviour through KeyboardShift's own
          iOS branch; Android gets the measured lift it never had. */}
      <KeyboardShift style={styles.flex}>
        <FlashList

          drawDistance={600}
          data={conversationRows}
          onEndReached={() => void loadMoreReplies()}
          onEndReachedThreshold={0.5}
          ListFooterComponent={moreReplies ? <Pressable onPress={() => void loadMoreReplies()} disabled={pagingReplies}><Text style={{ color: COLORS.cyan, padding: 16, textAlign: "center" }}>{pagingReplies ? "Loading replies…" : "Load more replies"}</Text></Pressable> : null}
          onViewableItemsChanged={trackVisible}
          viewabilityConfig={viewabilityConfig}
          keyExtractor={(item) => item.post.id}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item: branch }) => {
            const item = branch.post;
            if (item.id === (focalPost ?? root)?.id) return header;
            return (
              <EngagementCell store={engagementStore} id={item.id}>
                {(slice) => (
              <FeedCard
                post={item}
                myId={userId ?? ""}
                railTop={branch.railTop}
                railBottom={branch.railBottom}
                parentPost={branch.parentPost}
                rootPost={branch.rootPost ?? root}
                onPressParent={
                  branch.parentPost
                    ? () => router.push({ pathname: "/whisper-detail", params: { postId: branch.parentPost!.id } })
                    : undefined
                }
                onPressRoot={
                  root ? () => router.push({ pathname: "/whisper-detail", params: { postId: root.id } }) : undefined
                }
                liked={Boolean(liked[item.id])}
                likeCount={likeCounts[item.id] ?? 0}
                replyCount={replyCounts[item.id] ?? 0}
                reposted={Boolean(slice.reposted)}
                repostCount={slice.repostCount ?? 0}
                quotedPost={quotedPosts[item.id] ?? null}
                onQuote={() => router.push({ pathname: "/create-whisper", params: { quotePostId: item.id, quoteBody: item.body.slice(0, 120) } })}
                onOpenQuote={() => { const quoted = quotedPosts[item.id]; if (quoted) router.push({ pathname: "/whisper-detail", params: { postId: quoted.id } }); }}
                imageState={imageState[item.id] ?? "locked"}
                openImageUri={claimedPhoto[item.id] ?? null}
                pollCounts={pollCounts[item.id]}
                pollChoice={pollChoices[item.id] ?? null}
                onToggleLike={() => gate("To like this whisper", () => void toggle(item))}
                onToggleRepost={() => void toggleRepost(item)}
                onVote={(index: number) => void vote(item, index)}
                onOpenGallery={() => void openPhoto(item)}
                onOpenThread={() => {
                  setReplyParent(item.id);
                  replyInputRef.current?.focus();
                }}
                onOpenThreadScreen={() => router.push({ pathname: "/whisper-detail", params: { postId: item.id } })}
                onOpenAuthor={() => openAuthor(item)}
                onOpenAnalytics={openAnalytics}
                onShare={() => void sharePost(item)}
                onOpenMenu={() => setMenuPost(item)}
                saved={savesAvailable ? Boolean(slice.saved) : null}
                onToggleSave={() => void toggleSaved(item)}
                onTip={() => setTipping(true)}
              />
                )}
              </EngagementCell>
            );
          }}
          ListEmptyComponent={
            !online && !root && replies.length === 0 ? (
              <EmptyState icon="cloud-offline-outline" title="You're offline" body="Connect to the internet to load this content." />
            ) : (
              <View style={styles.emptyThread}>
                <Text style={styles.emptyThreadText}>
                  Nobody has replied yet. Yours would be the first.
                </Text>
              </View>
            )
          }
        />

        <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, 10) }]}>
          {replyTargetHandle ? (
            <View style={styles.composerTargetRow}>
              <Text style={styles.composerTargetText} numberOfLines={1}>
                Replying to <Text style={styles.composerTargetHandle}>{replyTargetHandle}</Text>
              </Text>
              {focalPost && replyParent !== focalPost.id ? (
                <Pressable
                  onPress={() => setReplyParent(focalPost.id)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Reset reply target"
                >
                  <Ionicons name="close" size={15} color={COLORS.muted} />
                </Pressable>
              ) : null}
            </View>
          ) : null}
          <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} blurMethod={BLUR_METHOD} style={styles.composerInner}>
            <View style={{ flex: 1 }}>
              <Pressable
                accessibilityRole="switch"
                accessibilityLabel="Show my public @username on this reply"
                accessibilityState={{ checked: !isAnonymous }}
                onPress={() => setIsAnonymous((current) => !current)}
                style={styles.replyIdentityToggle}
              >
                <Ionicons name={isAnonymous ? "eye-off-outline" : "person-circle-outline"} size={13} color={isAnonymous ? COLORS.cyan : COLORS.purple} />
                <Text style={styles.replyIdentityText}>{isAnonymous ? "Anonymous" : "@Username"}</Text>
              </Pressable>
              <SparkTextInput
                ref={replyInputRef}
                value={draft}
                onChangeText={setDraft}
                placeholder="Write a reply…"
                placeholderTextColor={COLORS.subtle}
                multiline
                keyboardAppearance={"dark"}
                style={styles.input}
              />
            </View>

            <Pressable onPress={() => void reply()} disabled={sending || !draft.trim()} accessibilityLabel="Post reply">
              <LinearGradient
                colors={GRADIENT_COLORS}
                start={{ x: 0, y: 0.5 }}
                end={{ x: 1, y: 0.5 }}
                style={[styles.sendButton, (!draft.trim() || sending) && styles.disabled]}
              >
                <Ionicons name="arrow-up" size={19} color={COLORS.contrast} />
              </LinearGradient>
            </Pressable>
          </BlurView>

          <Text style={styles.composerHint}>
            {FEED_REPLY_COST === 0 ? "Replies are free · " : ""}
            {formatCoins(balance ?? 0)} coins in your wallet
          </Text>
        </View>
      </KeyboardShift>

      <FeedShareSheet
        post={shareTarget}
        onClose={() => setShareTarget(null)}
        onQuote={(post) => gate("To quote this whisper", () => router.push({ pathname: "/create-whisper", params: { quotePostId: post.id, quoteBody: post.body.slice(0, 120) } }))}
      />

      <FeedAnalyticsSheet
        post={analyticsPost}
        likes={analyticsPost ? likeCounts[analyticsPost.id] ?? analyticsPost.like_count ?? 0 : 0}
        replies={analyticsPost ? replyCounts[analyticsPost.id] ?? analyticsPost.reply_count ?? 0 : 0}
        reposts={analyticsPost ? analyticsSlice.repostCount ?? 0 : 0}
        saved={analyticsPost ? Boolean(analyticsSlice.saved) : null}
        onClose={() => setAnalyticsPost(null)}
      />

      <CoinTipSheet
        visible={tipping}
        onClose={() => setTipping(false)}
        balance={balance}
        onDone={(next) => {
          if (typeof next === "number") setBalance(next);
        }}
      />

      <Sheet visible={Boolean(menuPost)} onClose={() => setMenuPost(null)} title="Post options">
        {menuPost && (
          <View style={borderlessPopupStyle({ paddingBottom: 10 })}>
            <SheetRow
              icon="person-outline"
              label="View author"
              detail="See their profile and their link"
              onPress={() => {
                setMenuPost(null);
                router.push({ pathname: "/u", params: { userId: menuPost.author_id } });
              }}
            />
            <SheetRow
              icon="flag-outline"
              label="Report"
              onPress={() => {
                const target = menuPost;
                setMenuPost(null);
                if (!target || !userId) return;
                void reportPost(target.id, userId, "Reported from a thread")
                  .then(() => showToast("Thanks — we'll take a look.", { variant: "success" }))
                  .catch(() => showToast("Couldn't send that report.", { variant: "error" }));
              }}
            />
            <SheetRow
              icon="ban-outline"
              label="Block author"
              onPress={() => {
                const target = menuPost;
                setMenuPost(null);
                if (!target || !userId) return;
                void blockAuthor(userId, target.author_id)
                  .then(() => {
                    showToast("Blocked", { variant: "subtle" });
                    router.back();
                  })
                  .catch(() => showToast("Couldn't block that account.", { variant: "error" }));
              }}
            />
            {menuPost.author_id === userId && pin.available && canPinPost(menuPost, userId, myVerified) && (
              <SheetRow
                icon={pin.postId === menuPost.id ? "pin" : "pin-outline"}
                label={pinMenuLabel(pin.postId === menuPost.id)}
                detail="First on your profile, for as long as the whisper lasts"
                onPress={() => {
                  const target = menuPost;
                  setMenuPost(null);
                  if (target) void togglePin(target);
                }}
              />
            )}
            {menuPost.author_id === userId && (
              <SheetRow
                icon="trash-outline"
                label="Delete post"
                danger
                onPress={() => {
                  const target = menuPost;
                  setMenuPost(null);
                  if (!target) return;
                  void supabase
                    .from("public_feed_posts")
                    .delete()
                    .eq("id", target.id)
                    .eq("author_id", userId)
                    .then(({ error }) => {
                      if (error) {
                        showToast(safeErrorMessage(error), { variant: "error" });
                        return;
                      }
                      /* The pin cascades away with the whisper in the database;
                         this keeps the copy in this screen honest about it. */
                      setPin((current) => ({
                        ...current,
                        postId: nextPinAfterDelete(current.postId, target.id),
                      }));
                      showToast("Deleted", { variant: "subtle" });
                      router.back();
                    });
                }}
              />
            )}
            <SheetRow
              icon="link-outline"
              label="Copy link"
              detail={`${apiBase()}/post/${encodeURIComponent(menuPost.id)}`}
              onPress={() => {
                const target = menuPost;
                setMenuPost(null);
                void copyPostLink(target);
              }}
            />
          </View>
        )}
      </Sheet>
      {signInPrompt}
    </Screen>
  );
}

const makeStyles = () => StyleSheet.create({
  flex: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: GLASS.border,
  },
  headerText: { flex: 1 },
  headerTitle: { color: COLORS.text, fontSize: 16, fontWeight: "800" },
  headerSubRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 1 },
  headerSub: { color: COLORS.muted, fontSize: 11.5, fontWeight: "600" },

  list: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 20 },
  threadHeading: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: COLORS.surfaceSolid,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
  },
  threadTitle: { color: COLORS.text, fontSize: 13.5, fontWeight: "700" },
  threadHint: { color: COLORS.subtle, fontSize: 11.5, fontWeight: "600", marginLeft: "auto" },

  emptyThread: { paddingVertical: 30, paddingHorizontal: 16, alignItems: "center" },
  emptyThreadText: { color: COLORS.muted, fontSize: 13.5, textAlign: "center" },

  composer: {
    paddingHorizontal: 12,
    paddingTop: 8,
    backgroundColor: COLORS.surfaceSolid,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
  },
  composerTargetRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 6,
    paddingBottom: 6,
  },
  composerTargetText: { color: COLORS.muted, fontSize: 12, fontWeight: "500", flex: 1 },
  composerTargetHandle: { color: COLORS.purple, fontWeight: "700" },
  composerInner: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: GLASS.input.bg,
    padding: 8,
    overflow: "hidden",
  },
  replyIdentityToggle: { flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start", paddingHorizontal: 7, paddingVertical: 4, borderRadius: 999, backgroundColor: GLASS.buttonSecondary.bg },
  replyIdentityText: { color: COLORS.text, fontSize: 10, fontWeight: "700" },
  /* No `flex: 1`. In a column sized by its content, that basis is 0 and a
     multiline TextInput on Android lays out at zero height — focusable, typeable
     and invisible. `flexBasis: "auto"` measures the text instead, and the
     minimum keeps the field's box stable from the first frame. */
  input: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: "auto",
    minHeight: 40,
    color: COLORS.text,
    fontSize: 15.5,
    lineHeight: 21,
    maxHeight: 110,
    paddingHorizontal: 6,
    paddingTop: 10,
    paddingBottom: 10,
    textAlignVertical: "top",
  },
  sendButton: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  disabled: { opacity: 0.45 },
  composerHint: { color: COLORS.subtle, fontSize: 10.5, textAlign: "center", marginTop: 6 },
});
