import { canApplyFeedReset, confirmPublishedPost } from "@/lib/feedPublishCore";
import { isOrdinaryFeedPhoto } from "@/lib/feedRules";
import { publicFeedPhotoUrl } from "@/lib/feed";
import { useAccount } from "@/lib/account";
import { optimisticFeedIdentity } from "@/lib/feedIdentity";
import { FEED_BUDGET } from "@/lib/feedPerformance";
import { reuseArray } from "@/lib/stableCollections";
import { useLocalePreferences } from "@/lib/localePreferences";
import { borderlessPopupStyle } from "@/lib/popupChrome";
import { cancelAnimation } from "react-native-reanimated";
import { STAGGER_LIMIT, useFirstFeedEntrance, type FeedEntranceScope } from "@/components/FirstFeedEntrance";
import { SPRINGS } from "@/lib/springs";
import { nextHeaderOffset } from "@/lib/feedHeaderMotion";
import { withOperationDeadline } from "../../../shared/operationDeadline";
import { createRemovalLedger, subtreeIds } from "../../../shared/optimisticRemoval";
import { useOpenedActivity } from "@/lib/useOpenedActivity";
import { supportsLiveChrome, CHROME_BLUR_METHOD, CHROME_BLUR_INTENSITY, CHROME_BLUR_REDUCTION } from "@/lib/liveChrome";
import { BlurTargetView } from "@/lib/safeBlur";
import { GlassSurface } from "@/components/glass/GlassSurface";
import { safeErrorMessage } from "@/lib/errors";
import { readFeedVisitMemory, refreshedFeedRows } from "../../../shared/feedRefresh";
import { CONTENT_MAX_WIDTH } from "@/lib/layout";
import { flattenThread } from "@/lib/threadTree";
import { appendRootWindow } from "../../../shared/feedWindow";
import { shouldOfferTranslation } from "../../../shared/language";
import { requestFeedTranslation } from "@/lib/feedTranslationReveal";
import { useFeedImpressionTracker } from "@/lib/useFeedImpressions";
import { createFeedScrollWork } from "@/lib/feedScrollWork";
import { createFeedInterestTracker } from "@/lib/feedInterest";
import { fetchRecommendedFeedPage, recordFeedInterest, newFeedInterestId, type RecommendationCursor } from "@/lib/feedRecommendations";
import { isUiWorkPaused, scheduleUiWork } from "@/lib/uiWork";
import { useScreenActive } from "@/lib/useScreenActive";
import { SparkTextInput } from "@/components/ui/SparkTextInput";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Image as ExpoImage } from "expo-image";
import { router, useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, AccessibilityInfo, Platform, RefreshControl, ScrollView, StyleSheet, type ViewToken, Text, TextInput, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BlurView } from "@/lib/safeBlur";
import { BLUR_METHOD } from "@/lib/blur";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import Animated, {
  Easing,
  FadeInDown,
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useAnimatedScrollHandler,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import * as Clipboard from "expo-clipboard";

import { FeedAnalyticsSheet } from "@/components/feed/FeedAnalyticsSheet";
import { FeedShareSheet } from "@/components/feed/FeedShareSheet";
import { useSignInGate } from "@/components/SignInPrompt";
import { FeedCard } from "@/components/feed/FeedCard";
import { FeedReplySheet } from "@/components/feed/FeedReplySheet";
import type { FeedReaction } from "../../../shared/feedReactions";
import type { FeedImageState } from "@/lib/feedState";
import { WhoToFollowModule } from "@/components/feed/WhoToFollowModule";
import { FeedDrawerButton } from "@/components/feed/FeedDrawerButton";
import { closeFeedDrawer, openFeedDrawer, updateFeedDrawerPayload, useFeedDrawer } from "@/lib/feedDrawerStore";
import { HIGHLIGHT_MS } from "@/components/feed/PostHighlight";
import {
  clearPostRetry,
  emitOwnPostEvent,
  pendingPostId,
  hasRecentOwnPost,
  registerPostRetry,
  retryOwnPost,
  subscribeOwnPosts,
} from "@/lib/ownPosts";
import { cacheKey, dropCachePrefix, peekCacheSync, readCache, writeCache } from "@/lib/offlineCache";
import { trimImageMemory } from "@/lib/imageMemory";
import { scheduleIdleTask } from "@/lib/idleTask";
import { OFFLINE_FEED_LIMIT, sameFeedHistoryRows, OFFLINE_FEED_MAX_AGE_MS, offlineFeedRows, readFeedHistoryPage, removeFeedHistory, writeFeedHistory } from "@/lib/feedOfflineStore";
import { isOnline, isTransportError, reportReachable, reportUnreachable, subscribeNetwork, useReconnect } from "@/lib/net";
import { HomeWindow } from "@/components/feed/HomeWindow";
import { FeedPostMenuSheet } from "@/components/feed/FeedPostMenuSheet";
import { loadProfilePin, pinPost, unpinPost, type ProfilePin } from "@/lib/profilePins";
import { canPinPost, nextPinAfterDelete, pinMenuLabel, pinRefusal, pinRefusalMessage } from "@/lib/pinCore";
import { SearchField } from "@/components/Input";
import { BrandMark } from "@/components/Logo";
import { EmptyState, Screen } from "@/components/Screen";
import { Shimmer } from "@/components/ui/Shimmer";
import { CoinTipSheet } from "@/components/CoinTipSheet";
import { Sheet } from "@/components/Sheet";
import {
  canEditPost,
  editFeedPost,
  editSecondsLeft,
  EDIT_MAX_LENGTH,
} from "@/lib/feedCapabilities";
import { refreshBadges, watchBadges } from "@/lib/badges";
import { fetchWallet } from "@/lib/coins";
import { useFeedEngagement } from "@/lib/useFeedEngagement";
import { fetchRelatedUserIds } from "@/lib/friends";
import { MODULE_SLOT_INDEX, shouldShowModule } from "@/lib/whoToFollowCore";
import {
  FEED_PAGE_SIZE,
  FEED_SORTS,
  FEED_TOPICS,
  apiBase,
  blockAuthor,
  createFeedPost,
  fetchFeedPage,
  fetchNewerPosts,
  fetchPost,
  fetchQuoteRefs,
  fetchPostsByIds,
  fetchSpotlight,
  fetchThread,
  reportPost,
  sanitizePost,
  sliceFallback,
  type FeedSort,
  isCreatorPost,
} from "@/lib/feed";
import { renderableFeedRows } from "@/lib/feedRows";
import { hydrateMissingFeedLikes } from "@/lib/feedLikes";
import { dailyQuestionFor } from "@/lib/games";
import { likeOnDoubleTap } from "@/lib/doubleTapCore";
import { fetchProfile, whisperLink } from "@/lib/profile";
import type { FeedPost } from "@/lib/types";
const AnimatedFeedList = Animated.createAnimatedComponent(FlashList<FeedPost>);
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { beginObserveTiming, recordObserveEvent } from "@/lib/observeBridge";
import { useObserveScreenReady } from "@/lib/useObserveScreenReady";
import { useVerified } from "@/lib/verified";
import { useToast } from "@/lib/toast";
import {
  COLORS,
  GLASS,
  GRADIENT_COLORS,
  RADIUS,
  TAB_BAR_SPACE,
  useStyles,
  GRADIENT_START,
  GRADIENT_END,
  FILLS,
} from "@/lib/theme";
import { subscriptionTopic } from "@/lib/realtime";
import { supabase } from "@/lib/supabase";
import { useTheme } from "@/lib/ThemeProvider";
import { Spinner } from "@/components/Spinner";
import { FeedPageSkeleton, PublicFeedSkeleton } from "@/components/skeleton/presets";
import { useReducedMotion } from "@/components/ui/useReducedMotion";

/**
 * WHISPER NATIVE 3.0 — Feed Screen Premium Rebuild
 * Matches website layout with frosted glass aesthetic.
 */

/** FlashList recycles native views while the lightweight post metadata supports
 * deep browsing. Network pages are 30 rows; cache and engagement state have
 * separate budgets. The safety ceiling is explicit rather than silently
 * stopping after 150 posts. Device soak profiling remains required. */
const MAX_FEED_POSTS = FEED_BUDGET.rows;

const PAGE_FRAME = CONTENT_MAX_WIDTH;

function FeedEmptyPanel({
  filtering,
  friendsOnly,
  onWrite,
  onClear,
}: {
  filtering: boolean;
  /** The Friends column, which is empty for a different reason than a filter. */
  friendsOnly: boolean;
  onWrite: () => void;
  onClear: () => void;
}) {
  const styles = useStyles(makeStyles);
  const drift = useSharedValue(0);

  useEffect(() => {
    drift.value = withRepeat(
      withTiming(1, { duration: 2250, easing: Easing.inOut(Easing.sin) }),
      -1,
      true,
    );
  
return () => { cancelAnimation(drift); };
}, [drift]);

  const medallionStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -3 + drift.value * 6 }],
  }));

  return (
    <View style={[styles.body, styles.emptyState]}>
      <Animated.View style={[styles.emptyMedallion, medallionStyle]}>
        <Ionicons
          name={filtering ? "search-outline" : friendsOnly ? "people-outline" : "chatbox-ellipses-outline"}
          size={26}
          color={COLORS.purple}
        />
      </Animated.View>
      <Text style={styles.emptyTitle}>
        {filtering ? "Nothing matches" : friendsOnly ? "Nothing from friends yet" : "The feed is quiet"}
      </Text>
      <Text style={styles.emptyBody}>
        {filtering
          ? "No live whisper fits that filter. The feed only holds the last week, so there is less here than you might expect."
          : friendsOnly
            ? "Nothing your friends posted in the last week. The Friends column only holds their whispers — switch back to For you, or find more people in Discover."
            : "Posts here disappear after a week, so there is nothing to catch up on yet. Say the first thing."}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={filtering || friendsOnly ? "Clear filters" : "Write a post"}
        onPress={() => {
          vibrate("tap");
          if (filtering || friendsOnly) onClear();
          else onWrite();
        }}
        style={({ pressed }) => [styles.emptyCta, pressed && styles.emptyCtaPressed]}
      >
        <LinearGradient pointerEvents="none" colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} />
        <Text style={styles.emptyCtaText}>{filtering || friendsOnly ? "Clear filters" : "Write a post"}</Text>
      </Pressable>
    </View>
  );
}

/** "9m 40s" / "40s" — the edit window, in the copy. */
function formatEditWindow(seconds: number): string {
  if (seconds <= 0) return "no time left";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest === 0 ? `${minutes} minutes` : `${minutes}m ${rest}s`;
}

/** Remount viewer-specific feed state on an account change. In-flight reads,
 * likes and protected-photo state from one viewer must not enter another's UI. */
export default function Feed({ showBack = false }: { showBack?: boolean } = {}) {
  const { userId } = useSession();
  return <ScopedFeed key={userId ?? "guest"} showBack={showBack} />;
}

function ScopedFeed({ showBack }: { showBack: boolean }) {
  const isScreenActive = useScreenActive();
  const entranceScope = useRef<FeedEntranceScope>({ first: null, played: new Set() });
  const scrollWork = useMemo(() => createFeedScrollWork(subscriptionTopic("feed-scroll")), []);
  useFocusEffect(useCallback(() => () => scrollWork.release(), [scrollWork]));
  useEffect(() => {
    const sub = AppState.addEventListener("change", state => { if (state !== "active") scrollWork.release(); });
    return () => { sub.remove(); scrollWork.release(); };
  }, [scrollWork]);
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const feedBlurTarget = useRef<View>(null);
  const [feedHeaderHeight, setFeedHeaderHeight] = useState(insets.top + 102);
  const { userId, session } = useSession();
  const ownProfile = useAccount(userId).profile;
  useOpenedActivity(userId, undefined, true);
  const recommendationCursor = useRef<RecommendationCursor | null>(null);
  const feedback = useRef(new Map<string, { kind: string; dwell_ms?: number; event_id?: string }>());
  const interestTracker = useMemo(
    () =>
      createFeedInterestTracker((events) => {
        for (const event of events) {
          const prev = feedback.current.get(event.post_id);
          if (prev?.kind !== "open") {
            feedback.current.set(event.post_id, {
              kind: event.kind,
              dwell_ms: Math.max(prev?.dwell_ms ?? 0, event.dwell_ms ?? 0) || undefined,
            });
          }
        }
        while (feedback.current.size > 200) feedback.current.delete(feedback.current.keys().next().value!);
      }),
    [userId]
  );
  useFocusEffect(useCallback(() => () => interestTracker.reset(), [interestTracker]));
  useEffect(() => {
    const app = AppState.addEventListener("change", (state) => {
      if (state !== "active") interestTracker.reset();
    });
    let disposed = false;
    let flushing = false;
    const timer = setInterval(() => {
      if (flushing || !isScreenActive() || !userId || !isOnline() || isUiWorkPaused() || !feedback.current.size) return;
      const events = [...feedback.current].slice(0, 40).map(([post_id, entry]) => ({
        post_id,
        kind: entry.kind,
        event_id: entry.event_id ?? newFeedInterestId(),
        ...(entry.dwell_ms ? { dwell_ms: entry.dwell_ms } : {}),
      }));
      events.forEach((event) => feedback.current.delete(event.post_id));
      flushing = true;
      void recordFeedInterest(userId, events).catch(() => {
        if (disposed) return;
        for (const { post_id, ...entry } of events) {
          // A newer interaction wins over the retried observation.
          if (!feedback.current.has(post_id) && feedback.current.size < 200) feedback.current.set(post_id, entry);
        }
      }).finally(() => { flushing = false; });
    }, 4000);
    return () => {
      app.remove();
      clearInterval(timer);
      disposed = true;
      feedback.current.clear();
      interestTracker.reset();
    };
  }, [userId, interestTracker, isScreenActive]);
  // The ranked page contains viewer-specific likes and block/report filtering;
  // never seed it from a cache written by a different account or a guest.
  const {feedKey:localeFeedKey, locale:viewerLocale, languages:viewerLanguages} = useLocalePreferences();
  const publicFeedCacheKey = cacheKey("public-feed:v4", userId ?? "guest", "for_you", "all",localeFeedKey);
  const historyOwner = userId ?? "guest";
  const [initialHistory] = useState(() => readFeedHistoryPage(
    cacheKey("feed:v2", historyOwner, "sort=for_you", "topic=all", "search=",localeFeedKey), historyOwner
  ));
  const [historyAt, setHistoryAt] = useState<number | null>(() => initialHistory?.at ?? peekCacheSync<FeedPost[]>(publicFeedCacheKey)?.at ?? null);
  /* Pinning is a verified-badge privilege: the menu hides the pin row for
     everyone else, and the database refuses them either way. */
  const myVerified = useVerified(userId);
  const { gate, prompt: signInPrompt } = useSignInGate();
  const { resolvedTheme, toggleTheme } = useTheme();
  const { showToast } = useToast();

  /* FRAME-ONE CONTENT: the last fetched page lives in MMKV, so opening the
     feed paints real posts with real like counts immediately; the refresh
     then updates rows in place - nothing in between shows zeros. */
  const [seeded] = useState<FeedPost[] | null>(() => {
    if (initialHistory?.rows.length) return initialHistory.rows;
    const cachedSeed = peekCacheSync<FeedPost[]>(publicFeedCacheKey);
    const rows = cachedSeed && cachedSeed.age <= OFFLINE_FEED_MAX_AGE_MS ? offlineFeedRows(cachedSeed.data) : [];
    return rows.length ? rows : null;
  });
  const removals = useMemo(() => createRemovalLedger<FeedPost>(), [userId]);
  const [posts, setRawRows] = useState<FeedPost[]>(seeded ?? []);
  const setPosts = useCallback((action: FeedPost[] | ((rows: FeedPost[]) => FeedPost[])) => {
    setRawRows(current => removals.filter(typeof action === "function" ? action(current) : action));
  }, [removals]);
  const [firstPaint, setFirstPaint] = useState(!seeded?.length);
  const [sort, setSort] = useState<FeedSort>("for_you");
  const [topic, setTopic] = useState<string | null>(null);
  /* THE FOLLOWING COLUMN, AS X HAS IT.
     X's feed opens with two columns: "For you" (the ranker) and "Following"
     (only the accounts you chose). Whisper's relationship is a friendship, so
     this is the same column under this app's name — the posts of people the
     viewer is friends with, in the same ranked order, filtered here rather than
     by a second query: the feed only ever holds the last week, and asking
     the server for a second listing would double the egress to answer a
     question about rows the client already has. */
  const [friendsOnly, setFriendsOnly] = useState(false);
  const [friendIds, setFriendIds] = useState<Set<string>>(() => {
    const cached = peekCacheSync<string[]>(cacheKey("feed-friends:v1", historyOwner));
    return new Set(cached && cached.age <= OFFLINE_FEED_MAX_AGE_MS && Array.isArray(cached.data)
      ? cached.data.filter(id => typeof id === "string").slice(0, 10000) : []);
  });
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  // Each account and each complete query has a distinct snapshot. Prefix the
  // optional pieces so an empty topic cannot collide with search text.
  const feedCacheKey = useMemo(
    () => cacheKey("feed:v2", userId ?? "guest", `sort=${sort}`, `topic=${topic ?? "all"}`, `search=${encodeURIComponent(search.trim().toLowerCase())}`,localeFeedKey),
    [search, sort, topic, userId,localeFeedKey]
  );
  const defaultFeedCacheKey = useMemo(
    () => cacheKey("feed:v2", userId ?? "guest", "sort=for_you", "topic=all", "search=",localeFeedKey),
    [userId,localeFeedKey]
  );
  const feedCacheKeyRef = useRef(feedCacheKey);
  feedCacheKeyRef.current = feedCacheKey;
  const publicFeedCacheKeyRef = useRef(publicFeedCacheKey);
  publicFeedCacheKeyRef.current = publicFeedCacheKey;
  const defaultFeedCacheKeyRef = useRef(defaultFeedCacheKey);
  defaultFeedCacheKeyRef.current = defaultFeedCacheKey;
  const [postsQueryKey, setPostsQueryKey] = useState(feedCacheKey);
  const postsQueryRef = useRef(postsQueryKey);
  postsQueryRef.current = postsQueryKey;
  const [loading, setLoading] = useState(!seeded);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const pendingRefreshScroll = useRef(false);
  const [resetRefreshPosition, setResetRefreshPosition] = useState(false);
  // An empty view gets a skeleton; cached content stays readable during refresh.
  // Explicit refresh can re-deal ranking once the new data arrives.
  const [skeletonScreen, setSkeletonScreen] = useState(!seeded?.length);
  const [feedLoadFailed, setFeedLoadFailed] = useState(false);
  useEffect(() => {
    if (!skeletonScreen && !loading) return;
    const timer = setTimeout(() => {
      setFeedLoadFailed(true);
      setSkeletonScreen(false);
      setLoading(false);
    }, 8_000);
    return () => clearTimeout(timer);
  }, [skeletonScreen, loading]);
  useObserveScreenReady(!loading && !skeletonScreen);
  // Cached posts remain readable; only writes with an idempotent executor queue.
  const [online, setOnline] = useState(() => isOnline());
  useEffect(() => subscribeNetwork(() => setOnline(isOnline())), []);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pageError, setPageError] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  /* The ref, not just the state: onEndReached can fire twice before React
     commits `loadingMore`, and two calls would fetch the same offset twice. */
  const loadingMoreRef = useRef(false);
  const [offset, setOffset] = useState(0);

  const {
    liked,
    likeCounts,
    reaction,
    react,
    replyCounts,
    reposted,
    repostCounts,
    imageStates,
    imageUris,
    pollCounts,
    pollChoices,
    pollPending,
    savedIds,
    savesAvailable,
    seed,
    markSaved,
    markReposts,
    noteReply,
    toggleLike,
    toggleRepost,
    vote,
    openPhoto,
    toggleSaved,
  } = useFeedEngagement(userId);

  useEffect(() => { if (seeded?.length) seed(seeded, userId ?? ""); }, [seed, seeded, userId]);

  const [quotes, setQuotes] = useState<Record<string, FeedPost | null>>({});
  const [menuPost, setMenuPost] = useState<FeedPost | null>(null);
  /* Which whisper opens the viewer profile — read once per session so the menu
     can say "Pin" or "Unpin" without a request per tap. `available` goes false
     when the deployment has no `profile_pins`, and the option disappears rather
     than failing in front of the user. */
  const [pin, setPin] = useState<ProfilePin>({ postId: null, available: true });
  const [analyticsPost, setAnalyticsPost] = useState<FeedPost | null>(null);
  const [sharePost, setSharePost] = useState<FeedPost | null>(null);
  const [threads, setThreads] = useState<Record<string, FeedPost[]>>({});
  const [loadingThread, setLoadingThread] = useState<Record<string, boolean>>({});
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [replyIsAnonymous, setReplyIsAnonymous] = useState(true);
  const replyInputRef = useRef<TextInput>(null);
  const [tipPost, setTipPost] = useState<FeedPost | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  /* The viewer's own anonymous-message link, so an optimistic row can carry it
     and the reply looks exactly like the one the server will confirm. */
  const [ownLink, setOwnLink] = useState<string | null>(null);

  const [spotlight, setSpotlight] = useState<FeedPost | null>(null);
  /* The post being edited, and the draft. Editing is offered only inside the
     ten-minute window and only to the author; the write goes through the
     server's own function, which enforces both. */
  const [editPost, setEditPost] = useState<FeedPost | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editBusy, setEditBusy] = useState(false);
  /* The question rolls at 00:00 UTC, so it is keyed to a day stamp rather
     than computed once on mount: a feed left open overnight (and the
     drawer it feeds) must not show yesterday's question all day. The
     stamp refreshes on focus and at drawer-open, below. */
  const [questionDay, setQuestionDay] = useState(() => Math.floor(Date.now() / 86_400_000));
  const dailyQuestion = useMemo(
    () => dailyQuestionFor(new Date(questionDay * 86_400_000)),
    [questionDay]
  );
  const refreshQuestionDay = useCallback(() => {
    setQuestionDay((current) => {
      const next = Math.floor(Date.now() / 86_400_000);
      return current === next ? current : next;
    });
  }, []);
  /* The drawer the avatar opens lives at the top of the app (the web's
     `document.body` portal), and the feed's own question + spotlight are handed
     to it, so nothing refetches on open. */
  const { visible: drawerVisible } = useFeedDrawer();
  useEffect(() => {
    // A drawer can interrupt native momentum without a final scroll event.
    // Release the hold so queued drawer navigation can run when it closes.
    if (drawerVisible) scrollWork.release();
  }, [drawerVisible, scrollWork]);
  const [homeOpen, setHomeOpen] = useState(false);
  /* The web's `answeredToday`: whether this user has already answered today's
     question, so the drawer button only carries a dot while there is genuinely
     something new behind it. Derived from what is already loaded — no extra
     query — by looking for one of their own posts on today's question topic
     since the question rolled over at 00:00 UTC. An answer is in `posts` as
     soon as it is published (`subscribeOwnPosts`). */
  const answeredToday = useMemo(() => {
    if (!userId) return false;
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const cutoff = dayStart.getTime();
    return posts.some(
      (post) =>
        post.author_id === userId &&
        post.topic === "question" &&
        new Date(post.created_at).getTime() >= cutoff
    );
  }, [posts, userId]);
  const discoveryDot = Boolean(spotlight) || !answeredToday;

  const [screenReader, setScreenReader] = useState(false);
  useEffect(() => {
    let current = true;
    void AccessibilityInfo.isScreenReaderEnabled().then(enabled => { if (current) setScreenReader(enabled); }).catch(() => {});
    const sub = AccessibilityInfo.addEventListener("screenReaderChanged", setScreenReader);
    return () => { current = false; sub.remove(); };
  }, []);
  const reducedMotion = useReducedMotion();
  const headerHidden = useSharedValue(0);
  const headerPreviousY = useSharedValue(0);
  const headerExtent = useSharedValue(feedHeaderHeight);
  const headerLocked = useSharedValue(false);
  useEffect(() => {
    headerExtent.value = feedHeaderHeight;
    headerHidden.value = Math.min(headerHidden.value, feedHeaderHeight);
    headerLocked.value = screenReader || reducedMotion || drawerVisible || searchOpen || refreshing;
    if (headerLocked.value) headerHidden.value = 0;
  }, [feedHeaderHeight, screenReader, reducedMotion, drawerVisible, searchOpen, refreshing, headerExtent, headerLocked, headerHidden]);
  useFocusEffect(useCallback(() => {
    headerHidden.value = 0;
    return () => { headerHidden.value = 0; };
  }, [headerHidden]));
  const onFeedScroll = useAnimatedScrollHandler({ onScroll: event => {
    const next = nextHeaderOffset(headerPreviousY.value, event.contentOffset.y, headerHidden.value, headerExtent.value, event.contentSize.height - event.layoutMeasurement.height, headerLocked.value);
    headerPreviousY.value = next.y;
    headerHidden.value = next.hidden;
  } });
  const collapsingHeaderStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -headerHidden.value }] }));

  // The web's `FeedFab hidden={drawerOpen}`: the compose button steps out of
  // the way (fade, 0.85 scale, `spring.snappy`) while the drawer is up, rather
  // than sitting dimmed under the scrim.
  const fabHidden = useSharedValue(0);
  useEffect(() => {
    const target = drawerVisible ? 1 : 0;
    fabHidden.value = reducedMotion
      ? withTiming(target, { duration: 120, easing: Easing.bezier(0.42, 0, 0.58, 1) })
      : withSpring(target, SPRINGS.snappy);
  
return () => { cancelAnimation(fabHidden); };
}, [drawerVisible, reducedMotion, fabHidden]);
  const fabStyle = useAnimatedStyle(() => ({
    opacity: 1 - fabHidden.value,
    transform: [{ scale: 1 - 0.15 * fabHidden.value }],
  }));

  const query = useMemo(() => ({ sort, topic, search: search.trim() }), [sort, topic, search]);
  const filtering = Boolean(topic || search.trim());

  /* One read of `friends` per viewer, from the same source the inbox, the
     Friends tab and Discover use — so "friend" means one thing across the app.
     A failed read leaves the set empty and the column says so instead of
     silently showing a ranked feed under a heading that promises friends. */
  useEffect(() => {
    if (!userId) {
      setFriendIds(new Set());
      return;
    }
    let alive = true;
    if (!isOnline()) return () => { alive = false; };
    void fetchRelatedUserIds(userId)
      .then((related) => {
        if (alive) {
          setFriendIds(related.friendIds);
          void writeCache(cacheKey("feed-friends:v1", userId), [...related.friendIds].slice(0, 10000));
        }
      })
      .catch(() => {
        // A failed read must not erase the last known Friends filter offline.
      });
    return () => {
      alive = false;
    };
  }, [userId]);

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

  /**
   * Pin / unpin from the feed sheet — the same rules and the same server row the
   * profile edits (`lib/pinCore.ts`, `lib/profilePins.ts`). One variable keeps
   * the label honest about the post in front of it.
   */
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

  /* What the list renders. The filter is applied after the ranker, so the
     Friends column keeps the same order as For you and pagination is untouched
     (the rows still exist; only their display is narrowed). */
  const visiblePosts = useMemo(() => {
    if (postsQueryKey !== feedCacheKey) return [];
    return posts.filter(post => !post.parent_post_id && (!friendsOnly || friendIds.has(post.author_id)));
  }, [feedCacheKey, friendIds, friendsOnly, posts, postsQueryKey]);

  /* The algorithmic deal: stable within one seed (pagination never reshuffles
     under the thumb), re-dealt on every refresh. */
  // Ranking belongs to the server snapshot. Paging/counter updates preserve
  // the order already shown; no per-render client shuffle or global sort.
  const rankedPosts = visiblePosts;
  const entranceIdsRef = useRef<string[]>([]);
  const firstEntranceIds = entranceIdsRef.current = reuseArray(entranceIdsRef.current, rankedPosts.slice(0, STAGGER_LIMIT).map(post => post.id));
  const postIndex = useMemo(() => new Map(posts.map(post => [post.id, post])), [posts]);
  const postIndexRef = useRef(postIndex); postIndexRef.current = postIndex;

  /* SCROLL-SMOOTHNESS (2026-10-27): the row's thread payload used to be built
     inline in renderItem — a fresh array per reply per render, which handed
     every mounted FeedRow new props on every screen render (impression
     batches, like taps, badge watches) and re-rendered the whole visible
     window mid-fling. Built once per dependency change instead, so a row
     re-renders only when ITS data moves. */
  const threadDataById = useMemo(() => {
    const map: Record<string, ThreadReplyData[]> = {};
    for (const [id, thread] of Object.entries(threads)) {
      const rootRow = postIndexRef.current.get(id) ?? null;
      map[id] = flattenThread(id, thread, rootRow).slice(0, 4).map(({ post: reply, depth, parentPost, rootPost, railTop, railBottom }) => ({
        reply,
        depth,
        parentPost,
        rootPost,
        railTop,
        railBottom,
        liked: Boolean(liked[reply.id]),
        likeCount: likeCounts[reply.id] ?? 0,
        reaction: reaction[reply.id] ?? null,
        replyCount: replyCounts[reply.id] ?? 0,
        reposted: Boolean(reposted[reply.id]),
        repostCount: repostCounts[reply.id] ?? 0,
        imageState: imageStates[reply.id] ?? "locked",
        openImageUri: imageUris[reply.id] ?? null,
        pollCounts: pollCounts[reply.id],
        pollChoice: pollChoices[reply.id] ?? null,
        pollPending: Boolean(pollPending[reply.id]),
        saved: savesAvailable ? Boolean(savedIds[reply.id]) : null,
      }));
    }
    return map;
  }, [
    threads, liked, likeCounts, reaction, replyCounts, reposted, repostCounts,
    imageStates, imageUris, pollCounts, pollChoices, pollPending,
    savesAvailable, savedIds,
  ]);

  /* The module needs a timeline to sit in. Computed from the rows the reader is
     actually looking at — a filtered or Friends column that has shrunk below the
     slot must not sprout a suggestion box — and only when signed in. */
  const okToShowModule = shouldShowModule(visiblePosts.length, {
    signedIn: Boolean(userId),
    dismissed: false,
  });
  const postsRef = useRef<FeedPost[]>(seeded ?? []);
  const publishRevision = useRef(0);
  const pendingViewUpdates = useRef<Map<string, number>>(new Map());
  const viewFlushTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const recordVisibleImpressions = useFeedImpressionTracker();
  const viewabilityConfig = useRef({ viewAreaCoveragePercentThreshold: 5, minimumViewTime: 0 }).current;
  const trackVisible = useCallback((event: { viewableItems: ViewToken[] }) => {
    recordVisibleImpressions(event);
    interestTracker.update(event.viewableItems.filter(token => token.isViewable && token.item?.id).map(token => token.item.id));
  }, [recordVisibleImpressions, interestTracker]);

  /* Live view counts. `view_count` is the one analytics number that moves while
     a sheet is open — another reader arriving, or the author watching their own
     post — and the phone never subscribed to it, so the figure only ever changed
     on a manual refresh. Only the counter is applied: the UPDATE payload does
     not carry the ranked fields the feed needs. */
  useFocusEffect(useCallback(() => {
    if (!userId) return;

    const channel = supabase
      .channel(subscriptionTopic("feed-views"))
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "public_feed_posts" },
        (payload) => {
          if (!isScreenActive()) return;
          const row = payload.new as { id?: string; view_count?: number };
          if (!row?.id || typeof row.view_count !== "number") return;
          const current = postIndexRef.current.get(row.id);
          /* Counters only climb; an out-of-order payload cannot roll one back. */
          if (!current || row.view_count <= (current.view_count ?? 0)) return;
          const pending = pendingViewUpdates.current.get(row.id);
          if (pending !== undefined && row.view_count <= pending) return;
          pendingViewUpdates.current.set(row.id, row.view_count);
        }
      )
      .subscribe();

    viewFlushTimer.current = setInterval(() => {
      if (!isScreenActive() || isUiWorkPaused() || pendingViewUpdates.current.size === 0) return;
      const updates = new Map(pendingViewUpdates.current);
      pendingViewUpdates.current.clear();
      const next = postsRef.current.map((post) => {
        const count = updates.get(post.id);
        return count !== undefined && count > (post.view_count ?? 0)
          ? { ...post, view_count: count }
          : post;
      });
      postsRef.current = next;
      setPosts(next);
      setAnalyticsPost((post) => {
        if (!post) return post;
        const count = updates.get(post.id);
        return count !== undefined && count > (post.view_count ?? 0)
          ? { ...post, view_count: count }
          : post;
      });
    }, 2000);

    return () => {
      void Promise.resolve(supabase.removeChannel(channel)).catch(() => {});
      if (viewFlushTimer.current) {
        clearInterval(viewFlushTimer.current);
        viewFlushTimer.current = null;
      }
      pendingViewUpdates.current.clear();
    };
  }, [userId, isScreenActive]));

  const snapshotWork = useRef<ReturnType<typeof scheduleUiWork> | null>(null);
  useEffect(() => () => { snapshotWork.current?.cancel(); snapshotWork.current = null; }, [userId]);
  const applyRows = useCallback((rows: FeedPost[], reset: boolean, prepend = false) => {
    const { added: fresh, rows: next } = appendRootWindow(postsRef.current, rows, { reset, prepend, limit: MAX_FEED_POSTS });
    if (!fresh.length && !reset) return;
    postsRef.current = next;
    setPosts(next);
    /* Persist every timeline change — network load, optimistic publish,
       reconnect catch-up and realtime inserts — under the exact query key.
       The default snapshot also feeds the frame-one cache on a cold open. */
    if (postsQueryRef.current === feedCacheKeyRef.current) {
      const firstPage = offlineFeedRows(next.slice(0, FEED_PAGE_SIZE));
      if (firstPage.length) {
        const queryKey = feedCacheKeyRef.current;
        const publicKey = queryKey === defaultFeedCacheKeyRef.current ? publicFeedCacheKeyRef.current : null;
        snapshotWork.current?.cancel();
        snapshotWork.current = scheduleUiWork(() => {
          snapshotWork.current = null;
          if (postsQueryRef.current !== queryKey) return;
          void writeCache(queryKey, firstPage);
          if (publicKey) void writeCache(publicKey, firstPage);
        });
      }
    }
    const retained = new Set(next.map(post => post.id));
    setThreads(current => {
      const entries = Object.entries(current).filter(([id]) => retained.has(id));
      return entries.length === Object.keys(current).length ? current : Object.fromEntries(entries);
    });
    setQuotes(current => {
      const entries = Object.entries(current).filter(([id]) => retained.has(id));
      return entries.length === Object.keys(current).length ? current : Object.fromEntries(entries);
    });
    if (fresh.length === 0) return;
    seed(fresh, userId ?? "");
    /* Warm expo-image's cache for the first screen of photos. Cards read the
       same cache, so a photo whisper paints immediately instead of decoding
       while the user is mid-scroll. Fire-and-forget: a prefetch failure just
       means the card loads the URL itself. */
    if (reset && isOnline()) {
      const warm = fresh
        .slice(0, 8)
        .filter(isOrdinaryFeedPhoto)
        .flatMap((p) => [publicFeedPhotoUrl(p.id, 0, "feed"), ...(p.additional_image_previews ?? []).map((_, index) => publicFeedPhotoUrl(p.id, index + 1, "feed"))])
        .filter((u): u is string => typeof u === "string" && u.startsWith("http"))
        .slice(0, FEED_BUDGET.prefetch);
      if (warm.length) void ExpoImage.prefetch(warm, { cachePolicy: "disk" }).catch(() => {});
    }
    void markReposts(fresh);
    void (async () => {
      const refs = await fetchQuoteRefs(fresh.map((p) => p.id));
      const entries = Object.entries(refs);
      if (entries.length === 0) return;
      const onScreen = new Map(fresh.map((p) => [p.id, p]));
      const missing = [...new Set(entries.map(([, qid]) => qid))].filter((qid) => !onScreen.has(qid));
      const fetched = new Map((await fetchPostsByIds(missing)).map(row => [row.id, row]));
      setQuotes((cur) => {
        const nxt = { ...cur };
        const retained = new Set(postsRef.current.map(post => post.id));
        for (const [quotingId, quotedId] of entries) {
          if (!retained.has(quotingId)) continue;
          nxt[quotingId] = (onScreen.get(quotedId) as FeedPost | undefined) ?? fetched.get(quotedId) ?? null;
        }
        return nxt;
      });
    })().catch(() => {});
  }, [markReposts, seed, userId]);

  /*
   * The web's `focusPost`, behind the drawer's Whisper of the day and Surprise
   * me: brings the post into the timeline — at the top, if it is not loaded
   * yet — centres it, and marks it (`PostHighlight`) for 2.6s.
   */
  const listRef = useRef<FlashListRef<FeedPost>>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ id: string } | null>(null);
  const focusRetries = useRef(0);

  // The highlight is a one-shot, not a state a post stays in.
  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlight]);

  const focusPost = useCallback((post: FeedPost) => {
    // A reply has no row of its own in the timeline; its thread screen shows it in context.
    if (post.parent_post_id) {
      router.push({ pathname: "/whisper-detail", params: { postId: post.id } });
      return;
    }
    applyRows([post], false, true);
    void markSaved([post]);
    setHighlight(post.id);
    setFocusTarget({ id: post.id });
  }, [applyRows, markSaved]);

  /** Hand the drawer this feed's data and put it up. Idempotent, so a repeated
      tap (or a re-render with the same inputs) costs the overlay nothing. The
      question and spotlight are refreshed as part of the open, and the
      republish effect below lands them in the store when they arrive. */
  /* NO FETCH IN THE TAP (task 34) — see app/(tabs)/feed.tsx. The refresh path
     below already re-reads the spotlight; the drawer's first frame reads the
     MMKV cache and the republish effect lands anything newer in place. */
  const showDrawer = useCallback(() => {
    scrollWork.release();
    refreshQuestionDay();
    openFeedDrawer({ userId, question: dailyQuestion, spotlight, onOpenPost: focusPost });
    recordObserveEvent("whisper.drawer", "requested");
  }, [userId, dailyQuestion, spotlight, focusPost, refreshQuestionDay, scrollWork]);

  /* THE DRAWER READS A LIVE FEED, NOT A TAP-TIME SNAPSHOT. Whenever the
     values it shows move — the spotlight landing, the question rolling,
     the session resolving — they are merged into the store at once, so an
     open drawer updates in place and a closed one is already current at
     the next open. */
  useEffect(() => {
    updateFeedDrawerPayload({ userId, question: dailyQuestion, spotlight, onOpenPost: focusPost });
  }, [userId, dailyQuestion, spotlight, focusPost]);

  useEffect(() => {
    if (!focusTarget) return;
    const index = posts.findIndex((post) => post.id === focusTarget.id);
    if (index < 0) return;
    setFocusTarget(null);
    focusRetries.current = 0;
    requestAnimationFrame(() => listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true }).catch(() => undefined));
  }, [focusTarget, posts]);

  /* -----------------------------------------------------------------------
     THE PUBLISH BUS — the web's optimistic flow, event for event
     --------------------------------------------------------------------
     The composer puts a temporary row at the top of the timeline the instant
     the author taps Post, and only then closes; the network call runs behind
     it. Everything below is the reconciliation half of that:

       optimistic  prepend the temporary row, exactly as the web does
       confirmed   swap the temporary row for the server's, in place — the
                   author's post does not jump, and the real id arrives with
                   the real counts
       failed      keep the row and mark it, with a Retry. There is no silent
                   removal: a post someone watched appear has to be accounted
                   for, and the coins were never taken.
       created     a confirmed row with no temporary row to replace (retry).

     No scroll on any of them — the web leaves the reader where they are.
     -------------------------------------------------------------------- */
  const reconcilePost = useCallback((tempId: string, post: FeedPost) => {
    const next = confirmPublishedPost(postsRef.current, tempId, post, MAX_FEED_POSTS);
    postsRef.current = next;
    setPosts(next);
    seed([post], userId ?? "");
    void markSaved([post]);
    void markReposts([post]);
  }, [markReposts, markSaved, seed, userId]);

  const failPost = useCallback((tempId: string, post: FeedPost) => {
    const next = postsRef.current.map((row) =>
      row.id === tempId ? { ...post, send_state: "failed" as const } : row
    );
    postsRef.current = next;
    setPosts(next);
  }, []);

  const retryPost = useCallback((tempId: string) => {
    const next = postsRef.current.map((row) =>
      row.id === tempId ? { ...row, send_state: "sending" as const } : row
    );
    postsRef.current = next;
    setPosts(next);
    if (!retryOwnPost(tempId)) failPost(tempId, next.find((row) => row.id === tempId) ?? next[0]);
  }, [failPost]);

  useEffect(
    () =>
      subscribeOwnPosts((event) => {
        publishRevision.current++;
        if (event.post.parent_post_id) return;
        switch (event.kind) {
          case "optimistic":
          case "created":
            applyRows([event.post], false, true);
            void markSaved([event.post]);
            return;
          case "confirmed":
            reconcilePost(event.tempId, event.post);
            return;
          case "failed":
            failPost(event.tempId, event.post);
            return;
        }
      }),
    [applyRows, failPost, markSaved, reconcilePost],
  );

  /* Invalidate an older query before its asynchronous cache or network result
     can be applied to a newly selected sort, topic or search. */
  const feedRequest = useRef(0);
  const reloadRequest = useRef(0);
  const queryKeyRef = useRef(feedCacheKey);
  if (queryKeyRef.current !== feedCacheKey) {
    queryKeyRef.current = feedCacheKey;
    recommendationCursor.current = null;
    interestTracker.reset();
    feedRequest.current += 1;
    reloadRequest.current += 1;
  }
  useEffect(() => () => {
    feedRequest.current += 1;
    reloadRequest.current += 1;
  }, []);

  const historySnapshot = useRef<FeedPost[]>([]);
  const historyRows = useMemo(() => {
    const head = posts.slice(0, OFFLINE_FEED_LIMIT);
    if (!sameFeedHistoryRows(historySnapshot.current, head)) historySnapshot.current = head;
    return historySnapshot.current;
  }, [posts]);

  /**
   * THE CACHE FOLLOWS THE TIMELINE.
   *
   * Loading persists a bounded history, but publishing, editing, retrying and
   * reconciling all change what is on screen afterwards. Without this, a cold
   * offline launch would show the page as it was before the edit — or without
   * the post the user just watched land. Debounced so a burst of optimistic →
   * confirmed rows costs one write, and skipped while the timeline is empty so an
   * empty screen can never overwrite a good cache.
   */
  useEffect(() => {
    if (postsQueryKey !== feedCacheKey || historyRows.length === 0) return;
    let work: ReturnType<typeof scheduleUiWork> | undefined;
    const timer = setTimeout(() => {
      work = scheduleUiWork(() => { if (historyAt !== null) writeFeedHistory(feedCacheKey, historyOwner, historyRows, historyAt); });
    }, 700);
    return () => { clearTimeout(timer); work?.cancel(); };
  }, [feedCacheKey, historyAt, historyOwner, historyRows, postsQueryKey]);

  useEffect(() => {
    // Superseded per-query first-page entries had no disk budget. Cleanup runs
    // after hydration/interaction; the default launch page remains available.
    const task = scheduleIdleTask(() => { void dropCachePrefix(cacheKey("feed:v2", historyOwner) + ":"); });
    return () => task.cancel();
  }, [historyOwner]);


  const load = useCallback(async (options: { reset?: boolean; refresh?: { previousTop: string[]; newer: Promise<FeedPost[]> } } = {}) => {
    const observeStartedAt = beginObserveTiming();
    const request = ++feedRequest.current;
    const startedAtPublishRevision = publishRevision.current;
    const current = () => feedRequest.current === request && queryKeyRef.current === feedCacheKey;
    const reset = options.reset ?? true;
    const nextOffset = reset ? 0 : offset;

    // Offline resets must still initialise the local cursor/hasMore below.
    // Returning early for seeded rows left offset=0 and paginated page one
    // again instead of continuing through the persisted history.

    /* OFFLINE-FIRST PAINT.
       Before the request, hydrate the exact query's last good page from disk —
       but only when the timeline is empty, so a pull-to-refresh never yanks the
       list back to an older page mid-scroll. */
    if (reset && (postsRef.current.length === 0 || postsQueryRef.current !== feedCacheKey)) {
      const history = readFeedHistoryPage(feedCacheKey, historyOwner);
      const saved = history ?? await readCache<FeedPost[]>(feedCacheKey);
      if (!current()) return;
      const savedRows = saved && Date.now() - saved.at <= OFFLINE_FEED_MAX_AGE_MS
        ? offlineFeedRows(history?.rows ?? ("data" in saved ? saved.data : [])) : [];
      if (savedRows.length > 0 && canApplyFeedReset(startedAtPublishRevision, publishRevision.current)) {
        postsRef.current = savedRows;
        postsQueryRef.current = feedCacheKey;
        setPostsQueryKey(feedCacheKey);
        setPosts(savedRows);
        setFirstPaint(false);
        setSkeletonScreen(false);
        setHistoryAt(saved?.at ?? null);
        seed(savedRows, userId ?? "");
        if (isOnline()) void markSaved(savedRows);
      }
    }

    if (!isOnline()) {
      const saved = readFeedHistoryPage(feedCacheKey, historyOwner, reset ? 0 : nextOffset);
      const rows = saved?.rows ?? [];
      if (!reset && rows.length) applyRows(rows, false);
      if (reset && postsQueryRef.current !== feedCacheKey) {
        postsRef.current = rows; postsQueryRef.current = feedCacheKey;
        setPostsQueryKey(feedCacheKey); setPosts(rows); seed(rows, userId ?? "");
      }
      const cursor = reset ? postsRef.current.length : nextOffset + rows.length;
      setOffset(cursor); setHasMore(cursor < (saved?.total ?? 0)); setPageError(false);
      if (saved) setHistoryAt(saved.at);
      setSkeletonScreen(false); setFirstPaint(false);
      setLoading(false); setRefreshing(false); setLoadingMore(false);
      return;
    }

    if (reset && (postsRef.current.length === 0 || postsQueryRef.current !== feedCacheKey)) {
      setSkeletonScreen(true);
    }

    try {
      const personalized = Boolean(userId) && query.sort === "for_you" && !topic && !search.trim();
      const candidateSize = reset && options.refresh ? FEED_PAGE_SIZE * 2 : FEED_PAGE_SIZE;
      const [page, newer] = await Promise.all([
        personalized
          ? fetchRecommendedFeedPage(reset ? null : recommendationCursor.current, candidateSize, nextOffset)
          : fetchFeedPage(query, reset ? 0 : nextOffset, candidateSize),
        options.refresh?.newer ?? Promise.resolve([] as FeedPost[]),
      ]);
      if (!current()) return;
      if (reset && !canApplyFeedReset(startedAtPublishRevision, publishRevision.current)) return;
      if ("recommendation" in page) recommendationCursor.current = page.recommendation as RecommendationCursor | null;
      const pageRows = (page.mode === "rpc" ? page.rows : sliceFallback(page.rows, nextOffset)).filter(
        (row) => !row.parent_post_id
      );
      // The server snapshot owns relevance and diversity. Append exactly that
      // order; no loaded-window sorting can move a row under the reader.
      const all = pageRows;
      const finalRows = options.refresh
        ? refreshedFeedRows(all, options.refresh.previousTop, newer, { persistSession: true })
        : reset && !topic && !search.trim()
          ? refreshedFeedRows(all, [], [], { persistSession: true, recordOnly: true })
          : all;
      /* A reset is a new server page, not permission to delete a row the author
         just published. Keep local pending rows above the page until their
         confirm/fail event replaces them, so a focus refresh cannot make a
         post vanish under the person who wrote it. */
      const sameQuery = postsQueryRef.current === feedCacheKey;
      const pendingOwn = reset && sameQuery
        ? postsRef.current.filter(
            (row) => row.author_id === userId && (row.send_state === "sending" || row.send_state === "failed")
          )
        : [];
      const nextRows = pendingOwn.length
        ? [...pendingOwn, ...finalRows.filter((row) => !pendingOwn.some((pending) => pending.id === row.id))]
        : finalRows;
      if (options.refresh) pendingRefreshScroll.current = true;
      if (reset) {
        postsQueryRef.current = feedCacheKey;
        setPostsQueryKey(feedCacheKey);
      }
      applyRows(nextRows, reset);
      setPageError(false);
      reportReachable();
      setHistoryAt(Date.now());
      setFeedLoadFailed(false);
      if (reset) {
        setFirstPaint(false);
      }
      setOffset(nextOffset + (page.mode === "rpc" ? page.rows.length : FEED_PAGE_SIZE));
      // Keep paging through history; applyRows evicts older offscreen client rows.
      setHasMore(page.mode === "rpc" ? page.hasMore : nextOffset + FEED_PAGE_SIZE < page.rows.length);
      void markSaved(finalRows);
      recordObserveEvent("whisper.feed", "loaded", observeStartedAt);
    } catch (error) {
      if (!current()) return;
      recordObserveEvent("whisper.feed", "failed", observeStartedAt);
      if (!reset) setPageError(true);
      /* A FAILED REFRESH MUST NOT ERASE A GOOD FEED.
         `setPosts([])` here is what turned a dropped signal into an empty page.
         Whatever is on screen stays; the user is told what happened in plain
         words, and the network layer is handed the outcome so it can start
         probing and refresh this list automatically when the connection is
         back. */
      if (isTransportError(error)) reportUnreachable(error);
      else reportReachable();
      if (isTransportError(error)) {
        const saved = readFeedHistoryPage(feedCacheKey, historyOwner);
        setOffset(postsRef.current.length);
        setHasMore(postsRef.current.length < (saved?.total ?? 0));
      }
      // Keep good rows and provide an inline retry if there is no content;
      // an ordinary page open should not produce a disruptive error toast.
      if (typeof error === "object" && error !== null && "code" in error && error.code === "22023") {
        // An expired ranking needs an explicit refresh, never a mixed session.
        setHasMore(false);
        setFeedLoadFailed(postsRef.current.length === 0);
        if (!reset) showToast("Pull to refresh for a fresh feed ranking.", { variant: "subtle" });
      } else {
        setFeedLoadFailed(true);
      }
      if (options.refresh) throw error;
    } finally {
      if (current()) {
        setLoading(false);
        setSkeletonScreen(false);
        if (!refreshingRef.current) setRefreshing(false);
        setLoadingMore(false);
      }
    }
  }, [applyRows, feedCacheKey, historyOwner, markSaved, offset, query, search, seed, showToast, topic, userId]);

  /** Explicit reset for a cold open, query change or user-requested refresh. */
  const openReload = useCallback((reentering = false) => {
    if (refreshingRef.current) return Promise.resolve();
    const request = ++reloadRequest.current;
    setFeedLoadFailed(false);
    if (isOnline()) setSkeletonScreen(true);
    const memory = readFeedVisitMemory();
    const onScreenTop = postsRef.current.slice(0, 8).map((post) => post.id);
    if (isOnline() && (reentering || memory.visitCount > 0) && !topic && !search.trim()) {
      recommendationCursor.current = null;
      setResetRefreshPosition(true);
      const previousTop = onScreenTop.length > 0 ? onScreenTop : memory.lastTopIds;
      const cursor = postsRef.current.reduce<string | null>(
        (newest, post) => (!newest || Date.parse(post.created_at) > Date.parse(newest) ? post.created_at : newest),
        memory.newestSeenAt
      );
      return load({
        reset: true,
        refresh: {
          previousTop,
          newer: cursor ? fetchNewerPosts(query, cursor).catch(() => []) : Promise.resolve([]),
        },
      }).finally(() => {
        if (reloadRequest.current === request) setSkeletonScreen(false);
        if (!pendingRefreshScroll.current) setResetRefreshPosition(false);
      });
    }
    return load({ reset: true }).finally(() => {
      if (reloadRequest.current === request) setSkeletonScreen(false);
    });
  }, [load, query, search, topic]);
  const openReloadRef = useRef(openReload);
  openReloadRef.current = openReload;

  const refreshFeed = useCallback(async () => {
    if (refreshingRef.current) return;
    if (!isOnline()) {
      showToast("You're offline. Showing saved posts.", { variant: "subtle" }); return;
    }
    refreshingRef.current = true;
    setRefreshing(true); setResetRefreshPosition(true);
    const previousTop = postsRef.current.slice(0, FEED_PAGE_SIZE).map(post => post.id);
    const cursor = postsRef.current.reduce<string | null>((newest, post) =>
      !newest || Date.parse(post.created_at) > Date.parse(newest) ? post.created_at : newest, null);
    try {
      await load({ reset: true, refresh: { previousTop,
        newer: cursor ? fetchNewerPosts(query, cursor).catch(() => []) : Promise.resolve([]) } });
    } catch {
      showToast("Couldn't refresh. Please try again.", { variant: "error" });
    } finally {
      refreshingRef.current = false; setRefreshing(false);
      if (!pendingRefreshScroll.current) setResetRefreshPosition(false);
    }
  }, [load, query, showToast]);

  /* Silent reconcile when the connection comes back: the same list, the same
     scroll position, newer rows. No spinner — this is a background sync. */
  /* RECONNECT ≠ REFRESH (user directive, 2026-10-27): coming back online must
     never re-deal the timeline or move the scroll position under a thumb that
     is mid-fling. With rows on screen the sync only prepends what was posted
     while the radio was dead; an empty list gets the real open-reload. */
  const quietSyncAt = useRef(0);
  const quietSync = useCallback(() => {
    const now = Date.now();
    if (now - quietSyncAt.current < 15_000) return;
    quietSyncAt.current = now;
    const request = feedRequest.current;
    const key = feedCacheKey;
    // Cached offsets aren't server cursors after an outage. Re-scan server
    // pages with deduplication while preserving the rendered reading position.
    setOffset(0);
    setHasMore(true);
    if (postsRef.current.length === 0) {
      void openReload();
      return;
    }
    const cursor = postsRef.current.reduce<string | null>((newest, post) => {
      const stamp = post.created_at ? Date.parse(post.created_at) : NaN;
      if (!Number.isFinite(stamp)) return newest;
      const best = newest ? Date.parse(newest) : NaN;
      return Number.isFinite(best) && best >= stamp ? newest : new Date(stamp).toISOString();
    }, null);
    if (!cursor) return;
    void fetchNewerPosts(query, cursor)
      .then((newer) => {
        if (queryKeyRef.current !== key || feedRequest.current !== request) return;
        const known = new Set(postsRef.current.map((post) => post.id));
        const fresh = newer.filter((row) => !row.parent_post_id && !known.has(row.id));
        if (fresh.length) applyRows(fresh, false, true);
      })
      .catch(() => {});
  }, [applyRows, feedCacheKey, openReload, query]);
  const quietSyncRef = useRef(quietSync);
  quietSyncRef.current = quietSync;
  useReconnect(quietSync);

  const firstSortRun = useRef(true);
  const didOpen = useRef(false);
  useEffect(() => {
    if (firstSortRun.current) {
      firstSortRun.current = false; // the focus effect already loaded this open
      return;
    }
    setLoading(true);
    setHasMore(true);
    void openReloadRef.current();
    // Pagination changes load/openReload identity; it must not restart page 0.
  }, [sort, topic]);

  const firstSearchRun = useRef(true);
  useEffect(() => {
    if (firstSearchRun.current) { firstSearchRun.current = false; return; }
    const timer = setTimeout(() => {
      if (loading) return;
      setLoading(true);
      void load({ reset: true });
    }, 420);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (userId) {
      void refreshBadges(userId);
      return watchBadges(userId);
    }
  }, [userId]);



  useFocusEffect(useCallback(() => {
    let alive = true;
    const work = scheduleUiWork(() => {
      if (!alive) return;
      refreshQuestionDay();
      // Preserve the native list and reading position on return. Only an
      // empty/cold feed needs a full recommendation-session rebuild. A just
      // published row is already on screen; hold the automatic refresh so the
      // author sees it instead of a server page that may not include it yet.
      const recentOwnPost = hasRecentOwnPost();
      const hasRows = postsRef.current.length > 0;
      if (!didOpen.current || !hasRows) {
        didOpen.current = true;
        if (!recentOwnPost || !hasRows) void openReloadRef.current(false);
        else { setLoading(false); setSkeletonScreen(false); }
      } else if (!recentOwnPost && isOnline()) quietSyncRef.current();
      if (userId) {
        void fetchWallet(userId).then((wallet) => {
          if (alive && wallet) setBalance(wallet.balance);
        }).catch(() => {});
        void refreshBadges(userId);
        void fetchProfile(userId).then((profile) => { if (alive) setOwnLink(whisperLink(profile?.username ?? null)); }).catch(() => {});
      }
    });
    return () => { alive = false; work.cancel(); };
  }, [userId, refreshQuestionDay]));

  useEffect(() => {
    let wasBackground = AppState.currentState !== "active";
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active") {
        wasBackground = true;
        return;
      }
      if (wasBackground) {
        wasBackground = false;
        if (isScreenActive() && isOnline()) {
          quietSyncRef.current();
        }
      }
    });
    return () => sub.remove();
  }, [isScreenActive]);

  // Keep expo-image's process-wide LRU warm across navigation. Recycling already
  // bounds this feed's views; flushing here also evicted the next screen's avatars.

  /* One branded action sheet for the feed and its replies. Share via still
     delegates to the OS from inside it; no view-once media is exported. */
  const openShareCard = useCallback((post: FeedPost) => {
    vibrate("tap");
    setSharePost(post);
  }, []);

  /* One composer per tap. A second push while the first is still transitioning
     stacks two full-screen composers over a retained feed; on a long session
     that is exactly the extra allocation the process does not need. */
  const composerNavAt = useRef(0);
  const openComposer = useCallback(() => {
    const now = Date.now();
    if (now - composerNavAt.current < 600) return;
    composerNavAt.current = now;
    vibrate("tap");
    trimImageMemory();
    router.push("/create-whisper");
  }, []);

  const copyPostLink = useCallback(async (post: FeedPost) => {
    try {
      await Clipboard.setStringAsync(`${apiBase()}/post/${encodeURIComponent(post.id)}`);
      showToast("Link copied", { variant: "subtle" });
    } catch {
      showToast("Couldn't copy that link.", { variant: "error" });
    }
  }, [showToast]);

  /**
   * EDITING, WITHIN TEN MINUTES.
   *
   * The window is the product rule and it is enforced by the server — the client
   * only decides whether to *offer* the action, from the same ten minutes and the
   * author's own id. Saving rewrites the row in place so the timeline does not
   * move and the countdown stops, and the reply tree keeps pointing at the same
   * id.
   */
  const beginEdit = useCallback((post: FeedPost) => {
    vibrate("tap");
    setEditDraft(post.body);
    setEditPost(post);
  }, []);

  const saveEdit = useCallback(async () => {
    if (!editPost || editBusy) return;
    if (!isOnline()) { showToast("Connect to save your edit. Your draft is kept here.", { variant: "subtle" }); return; }
    setEditBusy(true);
    const result = await editFeedPost(editPost, editDraft);
    setEditBusy(false);

    if (!result.ok) {
      showToast(result.error, { variant: result.unsupported ? "subtle" : "error" });
      if (result.unsupported) setEditPost(null);
      return;
    }

    const patched = { ...editPost, body: result.body };
    const next = postsRef.current.map((row) => (row.id === editPost.id ? patched : row));
    postsRef.current = next;
    setPosts(next);
    /* The same post may be on disk as a thread — its own page and its replies.
       Patch that copy too, or an offline reopen of the thread would show the
       text the author just corrected. */
    void readCache<{ root: FeedPost; replies: FeedPost[] }>(cacheKey("thread", editPost.id)).then((saved) => {
      if (!saved) return;
      void writeCache(cacheKey("thread", editPost.id), {
        root: { ...saved.data.root, body: result.body },
        replies: saved.data.replies.map((row) =>
          row.id === editPost.id ? { ...row, body: result.body } : row
        ),
      });
    });
    setEditPost(null);
    vibrate("success");
    showToast("Whisper updated", { variant: "success" });
  }, [editBusy, editDraft, editPost, showToast]);

  /* The menu asks the post's own translation row to translate; it does not
     translate itself. This used to call a public translation service with the
     post text and an English-only target, so every ASCII-language post
     ("this is already in English") refused and everything else went to a third
     party. One authenticated path now serves both entry points. */
  const translatePost = useCallback((post: FeedPost) => {
    requestFeedTranslation(post.id);
  }, []);

  const openAuthor = useCallback((post: FeedPost) => {
    /* An official Whisper post is NOT a door to the account behind it: that
       account is a real person, and the badge is the only identity the post
       carries. A tap on the official author stays put instead of leaking the
       creator's profile. */
    if (isCreatorPost(post)) return;
    router.push(
      post.author_id === userId
        ? "/profile"
        : { pathname: "/u", params: { userId: post.author_id } }
    );
  }, [userId]);

  const openAnalytics = useCallback((post: FeedPost) => {
    setAnalyticsPost(post);
  }, []);

  const openQuote = useCallback((post: FeedPost) => {
    if (userId && post.author_id !== userId) {
      feedback.current.set(post.id, { kind: "open" });
    }
    router.push({ pathname: "/whisper-detail", params: { postId: post.id } });
  }, [userId]);

  /* The reply card: which whisper's conversation is open over the feed. */
  const [replySheetPost, setReplySheetPost] = useState<FeedPost | null>(null);

  /**
   * Loads a conversation once, for whichever surface asked for it (the inline
   * thread or the reply card). `threads` is the cache and the same flag guards
   * both, so opening the sheet and then the thread costs one request.
   */
  const loadReplies = useCallback(async (post: FeedPost) => {
    if (threads[post.id]) return;
    setLoadingThread((v) => ({ ...v, [post.id]: true }));
    try {
      const rows = await fetchThread(post.id);
      const replies = await hydrateMissingFeedLikes(
        (rows ?? []).filter((r) => r.id !== post.id).sort((a, b) => a.created_at.localeCompare(b.created_at)),
        userId
      );
      setThreads(v => Object.fromEntries([...Object.entries(v).filter(([id]) => id !== post.id), [post.id, replies]].slice(-12)));
      seed(replies, userId ?? "");
    } catch (error) {
      showToast(safeErrorMessage(error, "Couldn't load replies. Try again."), { variant: "error" });
    } finally {
      setLoadingThread(current => ({ ...current, [post.id]: false }));
    }
  }, [seed, threads, userId, showToast]);

  /**
   * Facebook's gesture: the whisper, its replies and a composer, over the feed.
   * The account gate lives on send, not on looking — a guest may read a public
   * conversation.
   */
  const openReplies = useCallback((post: FeedPost) => {
    if (userId && post.author_id !== userId) feedback.current.set(post.id, { kind: "open" });
    setReplySheetPost(post);
    vibrate("tap");
    void loadReplies(post);
  }, [loadReplies, userId]);

  const closeReplies = useCallback(() => setReplySheetPost(null), []);

  const openThread = useCallback(async (post: FeedPost) => {
    if (replyTo === post.id) {
      setReplyTo(null);
      setReplyDraft("");
      return;
    }
    if (userId && post.author_id !== userId) {
      feedback.current.set(post.id, { kind: "open" });
    }
    /* The reply field opens in the same tap as the action, not after the thread
       request. This mirrors X: the surface is ready for typing while replies
       reconcile in the background. */
    setReplyTo(post.id);
    setReplyDraft("");
    vibrate("tap");
    if (threads[post.id]) return;
    setLoadingThread((v) => ({ ...v, [post.id]: true }));
    try {
      const rows = await fetchThread(post.id);
      const base = (rows ?? []).filter(row => row.id !== post.id).sort((a,b) => a.created_at.localeCompare(b.created_at));
      setThreads(current => ({ ...current, [post.id]: base }));
    const replies = await hydrateMissingFeedLikes(
      (rows ?? []).filter((r) => r.id !== post.id).sort((a, b) => a.created_at.localeCompare(b.created_at)),
      userId
    );

    setThreads(v => Object.fromEntries([...Object.entries(v).filter(([id]) => id !== post.id), [post.id, replies]].slice(-12)));
    seed(replies, userId ?? "");
    } catch (error) { showToast(safeErrorMessage(error, "Couldn't load replies. Tap the post to retry."), { variant: "error" }); }
    finally { setLoadingThread(current => ({ ...current, [post.id]: false })); }

  }, [replyTo, seed, threads, userId]);

  /**
   * OPENING THE REPLY FIELD MUST ALSO SHOW IT.
   *
   * The field lives at the bottom of the post's row, so on a long whisper — or
   * one with a photo — it opens below the fold. Focusing it raises the keyboard,
   * Android resizes the window (`app.json`: softwareKeyboardLayoutMode
   * "resize"), and the caret ends up off-screen: the person is typing into a
   * field they cannot see, which is exactly the report. Scrolling the row to
   * the bottom of the viewport puts the composer directly above the keyboard.
   */
  useEffect(() => {
    if (!replyTo) return;
    const focusTimer = setTimeout(() => replyInputRef.current?.focus(), 160);
    const scrollTimer = setTimeout(() => {
      const index = visiblePosts.findIndex((post) => post.id === replyTo);
      if (index < 0) return;
      try {
        listRef.current?.scrollToIndex({ index, viewPosition: 1, animated: true }).catch(() => undefined);
      } catch {
        /* Older RN throws when the row has not been measured yet; the
           `onScrollToIndexFailed` handler on the list covers that case. */
      }
    }, 320);
    return () => {
      clearTimeout(focusTimer);
      clearTimeout(scrollTimer);
    };
  }, [replyTo, visiblePosts]);

  /**
   * REPLIES SHOOT IN FAST, like the posts above them.
   *
   * Tapping the arrow closes the composer and drops the reply into the thread
   * immediately — the same unawaited publish the web's `sendReply` does, and the
   * reason the sheet can close on the tap rather than after a round trip. The
   * temporary row is reconciled in place when the server answers, and if it
   * refuses, the row stays in the thread marked *Couldn't post* with a working
   * Retry instead of vanishing with the words the user just wrote.
   */
  const replaceThreadRow = useCallback((parentId: string, tempId: string, next: FeedPost) => {
    setThreads((value) => {
      const rows = value[parentId];
      if (!rows) return value;
      return { ...value, [parentId]: rows.map((row) => (row.id === tempId ? next : row)) };
    });
  }, []);

  /** The temporary reply row, shaped like what the server is about to return. */
  const optimisticReply = useCallback(
    (parent: FeedPost, body: string, anonymous: boolean, id: string): FeedPost => ({
      id,
      author_id: userId ?? "",
      body,
      whisper_link: ownLink ?? "",
      created_at: new Date().toISOString(),
      expires_at: parent.expires_at ?? null,
      parent_post_id: parent.id,
      topic: null,
      has_image: false,
      poll_options: null,
      is_anonymous: anonymous,
      ...optimisticFeedIdentity(anonymous, ownProfile),
      like_count: 0,
      reply_count: 0,
      view_count: 0,
      send_state: "sending",
    }),
    [ownLink, userId, ownProfile]
  );

  const publishReply = useCallback(
    async (params: { parent: FeedPost; body: string; anonymous: boolean; tempId: string }) => {
      const { parent, body, anonymous, tempId } = params;
      const token = session?.access_token;
      if (!token) {
        replaceThreadRow(parent.id, tempId, {
          ...optimisticReply(parent, body, anonymous, tempId),
          send_state: "failed",
        });
        return;
      }

      const result = await createFeedPost({ body, parentPostId: parent.id, isAnonymous: anonymous }, token).catch(() => ({ error: "Your reply could not be sent. Tap Retry." }));

      if ("error" in result) {
        /* Keep the words. The row stays in the thread, marked, with a Retry. */
        replaceThreadRow(parent.id, tempId, {
          ...optimisticReply(parent, body, anonymous, tempId),
          send_state: "failed",
        });
        emitOwnPostEvent({ kind: "failed", tempId, post: { ...optimisticReply(parent, body, anonymous, tempId), send_state: "failed" } });
        showToast(result.error, { variant: "error" });
        return;
      }

      clearPostRetry(tempId);
      const confirmed = { ...sanitizePost(result.post), parent_post_id: parent.id };
      replaceThreadRow(parent.id, tempId, confirmed);
      seed([confirmed], userId ?? "");
      /* Announce the reply without letting the bus drop it at the top of the
         main timeline — a reply belongs in its parent's thread. */
      emitOwnPostEvent({ kind: "confirmed", tempId, post: confirmed });
    },
    [optimisticReply, replaceThreadRow, seed, session?.access_token, showToast, userId]
  );

  const sendReply = useCallback(
    (parent: FeedPost) => {
      const body = replyDraft.trim();
      if (!isOnline()) { showToast("Connect to send your reply. Your draft is kept here.", { variant: "subtle" }); return; }
      /* No busy latch needed: the composer closes on this same tap, so there is
         no second tap to guard against — which is the point of the change. */
      if (!body || !session?.access_token) return;

      const anonymous = replyIsAnonymous;
      const tempId = pendingPostId();
      const row = optimisticReply(parent, body, anonymous, tempId);

      /* COMPOSER CLOSES ON THE TAP. */
      setReplyDraft("");
      setReplyTo(null);
      setReplyIsAnonymous(true);
      vibrate("success");

      setThreads(value => Object.fromEntries([...Object.entries(value).filter(([id]) => id !== parent.id), [parent.id, [...(value[parent.id] ?? []), row]]].slice(-12)));
      emitOwnPostEvent({ kind: "optimistic", post: row });
      /* Deliberately NOT emitted as an optimistic bus event: the bus's
         optimistic path prepends to the main timeline, and a reply belongs in
         its parent's thread, not at the top of the feed. Only the confirmation
         is announced, which reconciles caches without moving the row. */
      registerPostRetry(tempId, () => {
        emitOwnPostEvent({ kind: "optimistic", post: { ...row, send_state: "sending" } });
        replaceThreadRow(parent.id, tempId, { ...row, send_state: "sending" });
        void publishReply({ parent, body, anonymous, tempId });
      });
      void publishReply({ parent, body, anonymous, tempId });
    },
    [
      noteReply,
      optimisticReply,
      publishReply,
      replaceThreadRow,
      replyDraft,
      replyIsAnonymous,
      session?.access_token,
    ]
  );

  /** Retry for a reply row: the thread's own version of the feed's Retry. */
  const retryThreadPost = useCallback(
    (parent: FeedPost, tempId: string) => {
      if (!retryOwnPost(tempId)) {
        replaceThreadRow(parent.id, tempId, {
          ...optimisticReply(parent, "", false, tempId),
          send_state: "failed",
        });
      }
    },
    [optimisticReply, replaceThreadRow]
  );

  const header = (
    <FeedHeaderBackdrop
      blurTarget={feedBlurTarget}
      intensity={CHROME_BLUR_INTENSITY}
      tint={GLASS.tint}
      blurMethod={CHROME_BLUR_METHOD}
      style={[styles.header, { paddingTop: insets.top }]}
    >
      <View style={styles.headerTop}>
        <View style={styles.headerLeft}>
          {showBack ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Go back"
              hitSlop={10}
              onPress={() => {
                vibrate("tap");
                router.back();
              }}
              style={({ pressed }) => [styles.backControl, pressed && { opacity: 0.72, transform: [{ scale: 0.94 }] }]}
            >
              <Ionicons name="chevron-back" size={19} color={COLORS.text} />
            </Pressable>
          ) : null}
          {/* The web `FeedTopBar` account button: the same face the drawer opens on. */}
          <FeedDrawerButton
            userId={userId}
            hasDiscovery={discoveryDot}
            onPress={showDrawer}
            style={styles.drawerButton}
          />
        </View>

        <View pointerEvents="none" style={styles.headerMark}>
          <BrandMark size={26} />
        </View>

        <View style={styles.headerActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Switch to ${resolvedTheme === "light" ? "dark" : "light"} theme`}
            onPress={() => {
              vibrate("tap");
              toggleTheme();
            }}
            style={({ pressed }) => [styles.themeControl, pressed && { opacity: 0.72, transform: [{ scale: 0.94 }] }]}
          >
            <Ionicons
              name={resolvedTheme === "light" ? "moon-outline" : "sunny-outline"}
              size={18}
              color={COLORS.textSoft}
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={searchOpen ? "Close search" : "Search whispers"}
            accessibilityState={{ expanded: searchOpen }}
            onPress={() => {
              vibrate("tap");
              router.push("/feed-search");
            }}
            style={({ pressed }) => [
              styles.searchControl,
              searchOpen && styles.searchControlActive,
              pressed && { opacity: 0.82, transform: [{ scale: 0.94 }] },
            ]}
          >
            <Text
              allowFontScaling={false}
              style={[styles.searchLabel, searchOpen && styles.searchLabelActive]}
            >
              Search
            </Text>
          </Pressable>
        </View>
      </View>

      {searchOpen && (
        <Animated.View entering={FadeIn} exiting={FadeOut} style={styles.searchWrap}>
          <SearchField value={search} onChangeText={setSearch} placeholder="Search whispers" style={styles.search} />
        </Animated.View>
      )}

      <View style={styles.tabsWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          nestedScrollEnabled
          contentContainerStyle={styles.tabsContent}
        >
          {[
            /* First, where X puts it: the people you follow, then the ranker. */
            { key: "friends", label: "Friends", topic: null as string | null },
            ...FEED_SORTS.map((entry) => ({ key: entry.key, label: entry.label, topic: null as string | null })),
            ...FEED_TOPICS.map((entry) => ({ key: entry.key, label: entry.label, topic: entry.key })),
          ].map((entry) => {
            const active = entry.key === "friends"
              ? friendsOnly
              : entry.topic
                ? topic === entry.topic
                : !friendsOnly && !topic && entry.key === sort;
            return (
              <Pressable
                key={entry.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  vibrate("tap");
                  if (entry.key === "friends") {
                    /* Tapping the active column returns to the ranker, the same
                       way tapping the active topic clears it. */
                    setFriendsOnly((on) => !on);
                    return;
                  }
                  setFriendsOnly(false);
                  if (entry.topic) {
                    setTopic(topic === entry.topic ? null : entry.topic);
                  } else {
                    setSort(entry.key as FeedSort);
                    setTopic(null);
                  }
                }}
                style={styles.tab}
              >
                <Text allowFontScaling={false} style={[styles.tabText, active && styles.tabTextActive]}>{entry.label}</Text>
                {active ? (
                  <Animated.View layout={reducedMotion ? undefined : FadeIn} style={styles.tabIndicator}>
                    <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} />
                  </Animated.View>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </FeedHeaderBackdrop>
  );

  /* ROW ACTIONS — one stable object for every row, forever.
   *
   * The list used to build ~15 fresh closures per row inside renderItem,
   * so no row could ever be memoized: any state tick (a view count, a
   * like) re-rendered every visible card and its whole subtree. The
   * actions object below never changes identity; it dispatches through
   * a ref that is refreshed each render, so memoized rows (FeedRow)
   * always call the latest handlers while comparing equal on props.
   * This is the cell architecture behind every fast timeline: rows are
   * pure in (post, counts, flags) and skip renders that do not concern
   * them. */
  const rowLatest = useRef({
    toggleRepost, toggleLike, vote, openPhoto, openAuthor, openAnalytics,
    openShareCard, retryPost, retryThreadPost, toggleSaved, setMenuPost,
    sendReply, setReplyIsAnonymous, gate, quotes, react, openReplies,
  });
  rowLatest.current = {
    toggleRepost, toggleLike, vote, openPhoto, openAuthor, openAnalytics,
    openShareCard, retryPost, retryThreadPost, toggleSaved, setMenuPost,
    sendReply, setReplyIsAnonymous, gate, quotes, react, openReplies,
  };
  const rowActions = useMemo<FeedRowActions>(() => ({
    toggleRepost: (post) => { rowLatest.current.gate("To repost this whisper",()=>void rowLatest.current.toggleRepost(post)); },
    quote: (post) => {
      router.push({ pathname: "/create-whisper", params: { quotePostId: post.id, quoteBody: post.body.slice(0, 120) } });
    },
    share: (post) => rowLatest.current.openShareCard(post),
    retry: (post) => rowLatest.current.retryPost(post.id),
    retryReply: (parent, reply) => rowLatest.current.retryThreadPost(parent, reply.id),
    openAuthor: (post) => rowLatest.current.openAuthor(post),
    openAnalytics: (post) => rowLatest.current.openAnalytics(post),
    openQuoted: (post) => {
      const quoted = rowLatest.current.quotes[post.id];
      if (quoted) openQuote(quoted);
    },
    toggleLike: (post) => {
      rowLatest.current.gate("To like this whisper", () => void rowLatest.current.toggleLike(post));
    },
    toggleLikeDirect: (post) => { void rowLatest.current.toggleLike(post); },
    react: (post, next) => {
      rowLatest.current.gate("To react to this whisper", () => void rowLatest.current.react(post.id, next));
    },
    vote: (post, index) => { void rowLatest.current.vote(post, index); },
    openGallery: (post) => { void rowLatest.current.openPhoto(post); },
    openReplies: (post) => { void rowLatest.current.openReplies(post); },
    openThread: (post) => {
      feedback.current.set(post.id, { kind: "open" });
      router.push({ pathname: "/whisper-detail", params: { postId: post.id } });
    },
    openMenu: (post) => rowLatest.current.setMenuPost(post),
    toggleSave: (post) => { void rowLatest.current.toggleSaved(post); },
    toggleReplyIdentity: () => rowLatest.current.setReplyIsAnonymous((current: boolean) => !current),
    sendReply: (post) => rowLatest.current.sendReply(post),
  }), [openQuote]);

  return (
    <Screen padded={false} edges={["left", "right"]}>
      {/* The list — and with it the sticky header chrome — spans the whole
          window on every phone. Only the post column is capped at PAGE_FRAME
          and centred (`styles.body`), so nothing in the header is ever cut off
          on wide screens and the reading measure still holds on tablets. */}
      <View style={styles.frameHost}>
      <View style={styles.frame}>
      {/* The list target is below the absolute header and excludes the blur
          itself. Native scrolling paints behind it without a JS scroll loop. */}
      <FeedCaptureTarget ref={feedBlurTarget} style={{ flex: 1 }} collapsable={false}>
      <AnimatedFeedList
        ref={listRef}
        maintainVisibleContentPosition={{ disabled: resetRefreshPosition }}
        onCommitLayoutEffect={() => {
          if (!pendingRefreshScroll.current) return;
          pendingRefreshScroll.current = false;
          listRef.current?.scrollToOffset({ offset: 0, animated: false });
          setResetRefreshPosition(false);
        }}
        /* `online` deliberately no longer gates the data: a 4.5G radio blip
           used to empty the list for the reconnect panel and yank the reader
           to the top mid-fling. Rows stay on screen and scrollable offline;
           the reconnect panel only appears when there is truly nothing to
           show, and useReconnect reconciles silently underneath. */
        data={!skeletonScreen ? rankedPosts : []}
        keyExtractor={(item) => item.id}
        /* FlashList recycling: photo cards and text cards recycle into
           separate pools (getItemType), so a fling never pays a photo
           card's layout cost for a text row. removeClippedSubviews stays
           off — cards carry absolutely-positioned badges and the NSFW
           cover, which Android clips unpredictably. */
        getItemType={(item) => (item.has_image ? "media" : "text")}
        /* Bound offscreen image views and request the next page two viewports
           early. A modest render buffer balances blank-space avoidance with
           decode/layout work. FlashList v2 measures row sizes itself. */
        drawDistance={FEED_BUDGET.drawDistance}
        maxItemsInRecyclePool={FEED_BUDGET.recyclePool}
        onScroll={onFeedScroll}
        scrollEventThrottle={16}
        onScrollBeginDrag={scrollWork.onScrollBeginDrag}
        onScrollEndDrag={scrollWork.onScrollEndDrag}
        onMomentumScrollBegin={scrollWork.onMomentumScrollBegin}
        onMomentumScrollEnd={scrollWork.onMomentumScrollEnd}
        onEndReachedThreshold={2}
        viewabilityConfig={viewabilityConfig}
        onViewableItemsChanged={trackVisible}
        contentContainerStyle={[styles.listContent, { paddingTop: feedHeaderHeight }, !visiblePosts.length && styles.emptyListContent]}
        scrollIndicatorInsets={{ top: feedHeaderHeight }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            progressViewOffset={feedHeaderHeight}
            tintColor={COLORS.purple}
            onRefresh={() => void refreshFeed()}
          />
        }
        renderItem={({ item, index }) => {
          return (
            <FeedRow
              post={item}
              styles={styles}
              actions={rowActions}
              myId={userId ?? ""}
              friendIds={friendIds}
              entranceScope={entranceScope.current}
              firstEntranceIds={firstEntranceIds}
              entering={false}
              showModule={okToShowModule && index === MODULE_SLOT_INDEX}
              highlightId={highlight}
              liked={liked[item.id] ?? Boolean(item.viewer_liked)}
              likeCount={likeCounts[item.id] ?? item.like_count ?? 0}
              reaction={reaction[item.id] ?? null}
              replyCount={replyCounts[item.id] ?? item.reply_count ?? 0}
              reposted={Boolean(reposted[item.id])}
              repostCount={repostCounts[item.id] ?? 0}
              quotedPost={quotes[item.id] ?? null}
              imageState={imageStates[item.id] ?? "locked"}
              openImageUri={imageUris[item.id] ?? null}
              pollCounts={pollCounts[item.id]}
              pollChoice={pollChoices[item.id] ?? null}
              pollPending={Boolean(pollPending[item.id])}
              saved={savesAvailable ? Boolean(savedIds[item.id]) : null}
              doubleTapLike={Boolean(userId) && likeOnDoubleTap(Boolean(liked[item.id]))}
              threadData={threadDataById[item.id] ?? EMPTY_THREAD_DATA}
              threadLoading={Boolean(loadingThread[item.id])}
              threadOpen={Boolean(threads[item.id])}
              replyComposerOpen={replyTo === item.id}
              replyDraft={replyTo === item.id ? replyDraft : ""}
              replyIsAnonymous={replyIsAnonymous}
              replyInputRef={replyInputRef}
              onReplyDraftChange={setReplyDraft}
            />
          );
        }}
        ListEmptyComponent={
          skeletonScreen || (postsQueryKey !== feedCacheKey && !feedLoadFailed) ? (
            <View style={styles.body}>
              <PublicFeedSkeleton count={4} />
            </View>
          ) : !online ? (
            /* Replaces the old "No saved posts for this view" panel with the
               app-wide offline empty copy. Cached rows above still win. */
            <EmptyState icon="cloud-offline-outline" title="You're offline" body="Connect to the internet to load this content." />
          ) : loading ? (
            <View style={styles.body}>
              <PublicFeedSkeleton count={3} />
            </View>
          ) : feedLoadFailed ? (
            <View style={[styles.body, { padding: 28, gap: 10, alignItems: "center" }]}>
              <Text style={{ color: COLORS.muted, fontSize: 14, fontWeight: "800", textAlign: "center" }}>Whispers are unavailable right now</Text>
              <Text style={{ color: COLORS.subtle, fontSize: 12, textAlign: "center" }}>Check your connection and try again.</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Retry loading the feed" onPress={() => void openReload()}>
                <Text style={{ color: COLORS.cyan, fontSize: 14, fontWeight: "700" }}>Try again</Text>
              </Pressable>
            </View>
          ) : (
            <FeedEmptyPanel
              filtering={filtering}
              friendsOnly={friendsOnly}
              onWrite={openComposer}
              onClear={() => {
                setFriendsOnly(false);
                setTopic(null);
                setSearch("");
                setSearchOpen(false);
              }}
            />
          )
        }
        ListFooterComponent={
          /* Pagination first. The old order made the spinner unreachable: while
             the next page was loading, `!loading` was already true, so the
             footer said "You're all caught up." over a request in flight. */
          loadingMore ? (
            <View style={[styles.body, { paddingHorizontal: 16, paddingBottom: 12 }]}><FeedPageSkeleton /></View>
          ) : pageError && posts.length > 0 ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Retry loading more posts" style={{ padding: 20, alignItems: "center" }} onPress={() => {
              if (loadingMoreRef.current) return;
              loadingMoreRef.current = true; setLoadingMore(true);
              void load({ reset: false }).finally(() => { loadingMoreRef.current = false; });
            }}><Text style={{ color: COLORS.cyan, fontWeight: "700" }}>Couldn’t load more posts. Tap to retry.</Text></Pressable>
          ) : !loading && !hasMore && posts.length > 0 ? (
            <Text allowFontScaling={false} style={[styles.body, styles.caughtUp]}>{online ? "You're all caught up." : "You've reached the end of your saved posts. Connect for more."}</Text>
          ) : null
        }
        onEndReached={() => {
          if (refreshingRef.current || pendingRefreshScroll.current || loadingMoreRef.current || pageError || !hasMore || loading || posts.length === 0) return;
          loadingMoreRef.current = true;
          setLoadingMore(true);
          void load({ reset: false }).finally(() => {
            loadingMoreRef.current = false;
          });
        }}
      />
      </FeedCaptureTarget>
      <Animated.View style={[styles.stickyHeader, collapsingHeaderStyle]} onLayout={event => {
        const height = Math.ceil(event.nativeEvent.layout.height);
        setFeedHeaderHeight(previous => previous === height ? previous : height);
      }}>{header}</Animated.View>
      <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, height: insets.top, zIndex: 11, backgroundColor: COLORS.background }} />

      <Animated.View style={[styles.fabContainer, fabStyle]} pointerEvents={drawerVisible ? "none" : "auto"}>
        <Pressable onPress={openComposer} style={styles.fabPrimary} accessibilityLabel="Write a post">
          <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={styles.fabIcon}>
            <Ionicons name="add" size={24} color={COLORS.contrast} />
          </LinearGradient>
        </Pressable>
      </Animated.View>
      </View>
      </View>

      <FeedPostMenuSheet
        visible={Boolean(menuPost)}
        onClose={() => setMenuPost(null)}
        items={menuPost ? [
          ...(userId && menuPost.author_id!==userId ? [{
            key:"notInterested",label:"Not interested",icon:"eye-off-outline" as const,
            onPress:()=>{
              const target=menuPost;
              if(!isOnline()){showToast("Connect to update your recommendations.",{variant:"subtle"});return;}
              void recordFeedInterest(userId,[{post_id:target.id,kind:"not_interested"}]).then(()=>{
                const next=postsRef.current.filter(post=>post.id!==target.id);postsRef.current=next;setPosts(next);
                showToast("You'll see fewer posts like this.",{variant:"subtle"});
              }).catch(()=>showToast("Couldn't save your preference. Try again.",{variant:"error"}));
            },
          }]:[]),
          ...(savesAvailable ? [{
            key: "save",
            label: savedIds[menuPost.id] ? "Unsave" : "Save",
            icon: "bookmark-outline" as const,
            onPress: () => { void toggleSaved(menuPost); },
          }] : []),
          {
            key: "quote",
            label: "Quote",
            icon: "create-outline" as const,
            onPress: () => router.push({ pathname: "/create-whisper", params: { quotePostId: menuPost.id, quoteBody: menuPost.body.slice(0, 120) } }),
          },
          {
            key: "share",
            label: "Share",
            icon: "share-social-outline" as const,
            onPress: () => {
              if (menuPost) {
                const target = menuPost;
                setTimeout(() => openShareCard(target), 160);
              }
            },
          },
          {
            key: "copyLink",
            label: "Copy Link",
            icon: "link-outline" as const,
            onPress: () => { void copyPostLink(menuPost); },
          },
          {
            key: "copyText",
            label: "Copy Text",
            icon: "document-text-outline" as const,
            onPress: async () => {
              try {
                await Clipboard.setStringAsync(menuPost.body);
                showToast("Post text copied", { variant: "subtle" });
              } catch {
                showToast("Couldn't copy that text.", { variant: "error" });
              }
            },
          },
          ...(shouldOfferTranslation(menuPost.body, menuPost.detected_language, viewerLanguages.length ? viewerLanguages : [viewerLocale])
            ? [{
                key: "translate",
                label: "Translate",
                icon: "language-outline" as const,
                onPress: () => translatePost(menuPost),
              }]
            : []),
          {
            key: "analytics",
            label: "Analytics",
            icon: "stats-chart-outline" as const,
            onPress: () => openAnalytics(menuPost),
          },
          ...(menuPost.author_id === userId ? [
            /* One tile, two labels: "Pin to profile" or "Unpin from profile",
               decided by the pin this screen already knows. Hidden entirely on a
               deployment without `profile_pins`, and refused with a sentence for
               a whisper that is expired or still sending. */
            ...(pin.available && canPinPost(menuPost, userId, myVerified)
              ? [{
                  key: "pin",
                  label: pinMenuLabel(pin.postId === menuPost.id),
                  icon: (pin.postId === menuPost.id ? "pin" : "pin-outline") as "pin" | "pin-outline",
                  onPress: () => { void togglePin(menuPost); },
                }]
              : []),
            /* Offered only while the server would still accept it. The window is
               read from the row's own timestamp, and the seconds remaining are
               shown rather than a bare "Edit" that might already be too late. */
            ...(canEditPost(menuPost, userId)
              ? [{
                  key: "edit",
                  label: `Edit · ${formatEditWindow(editSecondsLeft(menuPost))} left`,
                  icon: "create-outline" as const,
                  onPress: () => beginEdit(menuPost),
                }]
              : []),
            {
            key: "delete",
            label: "Delete",
            icon: "trash-outline" as const,
            danger: true,
            onPress: () => {
              const target = menuPost;
              if (!removals.begin(target.id, postsRef.current, subtreeIds(postsRef.current, target.id))) return;
              const previousPin = pin;
              postsRef.current = removals.filter(postsRef.current);
              setPosts(current => removals.filter(current));
              setPin(current => ({ ...current, postId: nextPinAfterDelete(current.postId, target.id) }));
              void (async () => {
                try {
                  const { data, error } = await withOperationDeadline(signal => supabase.rpc("delete_own_feed_post", { p_post_id: target.id }).abortSignal(signal));
                  if (error || (data?.success !== true && data?.error !== "not_found")) throw new Error("Delete failed");
                  removals.confirm(target.id);
                  removeFeedHistory(historyOwner, { postId: target.id });
                } catch {
                  postsRef.current = removals.rollback(target.id, postsRef.current);
                  setPosts(postsRef.current);
                  setPin(current => current.postId === null && previousPin.postId === target.id ? previousPin : current);
                  showToast("Couldn't delete that post. It has been restored.", { variant: "error" });
                }
              })();
            },
          }] : [
            {
              key: "report",
              label: "Report",
              icon: "flag-outline" as const,
              danger: true,
              onPress: () => {
                if (!userId) return;
                void reportPost(menuPost.id, userId, "Reported from the feed")
                  .then(() => showToast("Thanks — we'll take a look.", { variant: "success" }))
                  .catch(() => showToast("Couldn't send that report.", { variant: "error" }));
              },
            },
            {
              key: "block",
              label: "Block",
              icon: "ban-outline" as const,
              danger: true,
              onPress: () => {
                if (!userId) return;
                void blockAuthor(userId, menuPost.author_id)
                  .then(() => {
                    setPosts((current) => current.filter((post) => post.author_id !== menuPost.author_id));
                    postsRef.current = postsRef.current.filter((post) => post.author_id !== menuPost.author_id);
                    removeFeedHistory(historyOwner, { authorId: menuPost.author_id });
                    showToast("Blocked — you won't see their whispers again.", { variant: "subtle" });
                  })
                  .catch(() => showToast("Couldn't block that account.", { variant: "error" }));
              },
            },
          ]),
        ] : []}
      />

      <FeedShareSheet
        post={sharePost}
        onClose={() => setSharePost(null)}
        onQuote={(post) => gate("To quote this whisper", () => router.push({ pathname: "/create-whisper", params: { quotePostId: post.id, quoteBody: post.body.slice(0, 120) } }))}
      />

      <FeedAnalyticsSheet
        post={analyticsPost}
        likes={analyticsPost ? likeCounts[analyticsPost.id] ?? analyticsPost.like_count ?? 0 : 0}
        replies={analyticsPost ? replyCounts[analyticsPost.id] ?? analyticsPost.reply_count ?? 0 : 0}
        reposts={analyticsPost ? repostCounts[analyticsPost.id] ?? 0 : 0}
        saved={
          analyticsPost && savesAvailable !== false
            ? Boolean(savedIds[analyticsPost.id])
            : savesAvailable === false
              ? null
              : null
        }
        onClose={() => setAnalyticsPost(null)}
      />
      <CoinTipSheet visible={Boolean(tipPost)} onClose={() => setTipPost(null)} balance={balance} />

      {/* THE EDITOR. A centred dialog, not a bottom sheet: it is a short,
          focused correction to one post, and the sheet vocabulary in this app is
          reserved for lists of actions. */}
      <Sheet
        visible={Boolean(editPost)}
        onClose={() => (editBusy ? undefined : setEditPost(null))}
        title="Edit your whisper"
        subtitle={
          editPost
            ? `You can edit for ${formatEditWindow(editSecondsLeft(editPost))} after posting.`
            : undefined
        }
        footer={
          <View style={borderlessPopupStyle(styles.editActions)}>
            <Pressable
              onPress={() => setEditPost(null)}
              disabled={editBusy}
              style={borderlessPopupStyle([styles.editButton, styles.editCancel])}
              accessibilityRole="button"
            >
              <Text style={styles.editCancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={() => void saveEdit()}
              disabled={editBusy || !editDraft.trim()}
              style={borderlessPopupStyle([styles.editButton, styles.editSave, (editBusy || !editDraft.trim()) && styles.editDisabled])}
              accessibilityRole="button"
            >
              <Text style={styles.editSaveText}>{editBusy ? "Saving…" : "Save"}</Text>
            </Pressable>
          </View>
        }
      >
        <SparkTextInput
          value={editDraft}
          onChangeText={setEditDraft}
          multiline
          maxLength={EDIT_MAX_LENGTH}
          style={styles.editInput}
          placeholder="Say it better…"
          accessibilityLabel="Edit the whisper text"
        />
        <Text style={styles.editCount}>{editDraft.trim().length} characters</Text>
      </Sheet>

      {/* The reply card lives at the screen root, not inside a row: the sheet
          must survive the list recycling the card it was opened from. */}
      <FeedReplySheet
        post={replySheetPost}
        replies={replySheetPost ? threads[replySheetPost.id] ?? EMPTY_THREAD : EMPTY_THREAD}
        loading={Boolean(replySheetPost && loadingThread[replySheetPost.id])}
        hasMore={false}
        onLoadMore={() => { if (replySheetPost) void loadReplies(replySheetPost); }}
        draft={replyDraft}
        sending={false}
        isAnonymous={replyIsAnonymous}
        onDraftChange={setReplyDraft}
        onToggleIdentity={() => setReplyIsAnonymous(v => !v)}
        onSend={() => { if (replySheetPost) sendReply(replySheetPost); }}
        onOpenThread={() => {
          const post = replySheetPost;
          if (!post) return;
          closeReplies();
          router.push({ pathname: "/whisper-detail", params: { postId: post.id } });
        }}
        onClose={closeReplies}
      />

      {signInPrompt}
    </Screen>
  );
}

const makeStyles = () => StyleSheet.create({
  stickyHeader: { position: "absolute", top: 0, left: 0, right: 0, zIndex: 10 },
  header: {
    borderBottomWidth: 0,
    backgroundColor: "transparent",
  },
  frameHost: { flex: 1, alignSelf: "stretch" },
  frame: { flex: 1, width: "100%" },
  /* The reading column: full width on phones, capped and centred on tablets. */
  body: { width: "100%", maxWidth: PAGE_FRAME, alignSelf: "center" },
  headerTop: {
    height: 54,
    position: "relative",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
  },
  drawerButton: { zIndex: 2 },
  headerLeft: { flexDirection: "row", alignItems: "center", gap: 8, zIndex: 2 },
  backControl: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.card,
  },
  headerMark: {
    position: "absolute",
    left: "50%",
    top: 14,
    width: 26,
    height: 26,
    marginLeft: -13,
    alignItems: "center",
    justifyContent: "center",
  },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 8, zIndex: 2 },
  themeControl: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.card,
  },
  searchControl: {
    height: 32,
    paddingHorizontal: 12,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.card,
    zIndex: 2,
  },
  // `.feed-topbar-search.is-active`: the accent tints the border *and* the label.
  searchControlActive: { borderColor: COLORS.purple },
  searchLabel: { fontSize: 12, fontWeight: "800", color: COLORS.textSoft },
  searchLabelActive: { color: COLORS.purple },
  searchWrap: { paddingHorizontal: 16, marginTop: 10, marginBottom: 2 },
  search: { backgroundColor: GLASS.card.bg, borderRadius: RADIUS.pill },
  tabsWrap: {
    height: 44,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
    overflow: "hidden",
  },
  tabsContent: { paddingHorizontal: 4 },
  tab: {
    height: 44,
    minWidth: 0,
    paddingHorizontal: 13,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  tabText: { color: COLORS.muted, fontSize: 15, fontWeight: "700", whiteSpace: "nowrap" } as any,
  tabTextActive: { color: COLORS.text, fontWeight: "800" },
  tabIndicator: {
    position: "absolute",
    left: 13,
    right: 13,
    bottom: 0,
    height: 3,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
    overflow: "hidden",
  },
  listContent: { paddingBottom: TAB_BAR_SPACE + 80 },
  emptyListContent: { flexGrow: 1 },
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 40,
    paddingHorizontal: 28,
    paddingBottom: TAB_BAR_SPACE + 42,
  },
  emptyMedallion: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: `${COLORS.purple}1C`,
    borderWidth: 1,
    borderColor: `${COLORS.purple}38`,
  },
  emptyMedallionGlow: {
    position: "absolute",
    width: 42,
    height: 42,
    borderRadius: 21,
    top: 2,
    backgroundColor: "transparent",
  },
  emptyTitle: {
    color: COLORS.text,
    fontSize: 17,
    fontWeight: "700",
    letterSpacing: -0.2,
    textAlign: "center",
    marginTop: 16,
  },
  emptyBody: {
    maxWidth: 300,
    color: COLORS.muted,
    fontSize: 14,
    lineHeight: 21,
    textAlign: "center",
    marginTop: 6,
  },
  emptyCta: {
    marginTop: 20,
    minHeight: 44,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    // The static blue/purple fill is a child, never a shadowed button layer.
  },
  emptyCtaText: { color: COLORS.contrast, fontSize: 13, fontWeight: "700" },
  emptyCtaPressed: { transform: [{ scale: 0.97 }] },
  spotlight: { paddingHorizontal: 16, marginBottom: 16 },
  spotlightBorder: { borderRadius: RADIUS.xl, padding: 1 },
  spotlightInner: { borderRadius: RADIUS.xl, padding: 20, gap: 12, overflow: "hidden", backgroundColor: GLASS.card.bg },
  spotlightHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  spotlightMark: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  spotlightEyebrow: { color: COLORS.text, fontSize: 12, fontWeight: "900", letterSpacing: 1 },
  spotlightQuestion: { color: COLORS.text, fontSize: 18, fontWeight: "800", lineHeight: 26 },
  spotlightActions: { flexDirection: "row", alignItems: "center", gap: 10 },
  spotlightCta: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, overflow: "hidden" },
  spotlightCtaText: { color: COLORS.contrast, fontSize: 14, fontWeight: "800" },
  /* The editor dialog. */
  editInput: {
    minHeight: 120,
    borderRadius: RADIUS.lg,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    lineHeight: 21,
    color: COLORS.text,
    backgroundColor: FILLS[1],
    textAlignVertical: "top",
  },
  editCount: { marginTop: 8, color: COLORS.subtle, fontSize: 11.5, fontWeight: "600", alignSelf: "flex-end" },
  editActions: { flexDirection: "row", gap: 10, width: "100%" },
  editButton: { flex: 1, height: 44, borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center" },
  editCancel: { borderWidth: 1, borderColor: COLORS.border, backgroundColor: "transparent" },
  editCancelText: { color: COLORS.text, fontSize: 14, fontWeight: "700" },
  editSave: { backgroundColor: COLORS.purple },
  editSaveText: { color: COLORS.contrast, fontSize: 14, fontWeight: "800" },
  editDisabled: { opacity: 0.45 },
  spotlightShare: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 999, backgroundColor: GLASS.buttonSecondary.bg, borderWidth: 1, borderColor: GLASS.buttonSecondary.border },
  spotlightShareText: { color: COLORS.purple, fontSize: 13, fontWeight: "800" },
  dayPost: { marginTop: 4, paddingTop: 16, borderTopWidth: 1, borderTopColor: COLORS.border, gap: 4 },
  dayPostLabel: { color: COLORS.purple, fontSize: 11, fontWeight: "900", textTransform: "uppercase" },
  dayPostBody: { color: COLORS.muted, fontSize: 14, fontStyle: "italic" },
  threadLoading: { paddingVertical: 20, alignItems: "center" },
  threadReply: { width: "100%" },
  replyComposer: {
    marginLeft: 24,
    marginBottom: 14,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    padding: 8,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: GLASS.buttonSecondary.bg,
  },
  replyIdentityToggle: { flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start", paddingHorizontal: 7, paddingVertical: 4, marginBottom: 3, borderRadius: 999, backgroundColor: GLASS.buttonSecondary.bg },
  replyIdentityText: { color: COLORS.text, fontSize: 10, fontWeight: "700" },
  /* `flex: 1` used to be here, and it is the reason the reply text could not
     be seen. In a column whose height is not fixed — the wrapper inside the
     composer is sized by its children — a flex child's base size is 0, and on
     Android a multiline TextInput with no basis is laid out at zero height. The
     field still focused and still accepted characters; there was simply no box
     to draw them in. A content-sized basis keeps the box, and `minHeight` keeps
     it even before the first character. */
  replyInput: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: "auto",
    minHeight: 40,
    maxHeight: 100,
    color: COLORS.text,
    fontSize: 14,
    lineHeight: 20,
    paddingHorizontal: 8,
    paddingVertical: 8,
    textAlignVertical: "top",
  },
  replySend: {
    width: 38,
    height: 38,
    borderRadius: 19,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  replySendDisabled: { opacity: 0.45 },
  fabContainer: {
    position: "absolute",
    bottom: TAB_BAR_SPACE - 4,
    right: 16,
    alignItems: "center",
  },
  caughtUp: { color: COLORS.subtle, fontSize: 13, fontWeight: "700", textAlign: "center", paddingVertical: 28 },
  moreLoader: { paddingVertical: 20, alignItems: "center" },
  homeSection: { paddingHorizontal: 16, paddingTop: 14, gap: 14 },
  sectionHeading: { color: COLORS.text, fontSize: 19, fontWeight: "900" },
  sectionHeadingPlain: { color: COLORS.text, fontSize: 19, fontWeight: "900", flex: 1 },
  publicHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 6 },
  viewAll: { color: COLORS.cyan, fontSize: 13.5, fontWeight: "800" },
  fabPrimary: { width: 48, height: 48, borderRadius: 24, overflow: "hidden" },
  fabIcon: { width: "100%", height: "100%", alignItems: "center", justifyContent: "center" },
});

/* ---------------------------------------------------------------------------
 * ONE TIMELINE ROW — memoized, so a state tick re-renders only the rows it
 * actually concerns. Props are the post, primitive engagement values and
 * the one stable actions object; everything a row used to close over from
 * the screen arrives through those, never as a fresh closure.
 * ------------------------------------------------------------------------- */

const FeedCaptureTarget = supportsLiveChrome(Platform.OS, Platform.Version) ? BlurTargetView : View;

/** The fixed header is a sibling of its list target, never inside its own capture. */
function FeedHeaderBackdrop({ children, style, ...props }: React.ComponentProps<typeof BlurView>) {
  if (!supportsLiveChrome(Platform.OS, Platform.Version)) return <View style={[style, { backgroundColor: GLASS.tint === "dark" ? "rgba(10,8,20,0.88)" : "rgba(255,255,255,0.78)" }]}>{children}</View>;
  return <GlassSurface {...props} allowLiveBlur material="frost" blurMethod={CHROME_BLUR_METHOD} blurReductionFactor={CHROME_BLUR_REDUCTION} style={style}>{children}</GlassSurface>;
}

const EMPTY_THREAD: FeedPost[] = [];
const EMPTY_THREAD_DATA: ThreadReplyData[] = [];

/* One inline thread reply with its own engagement values, so reply cards
   stay interactive inside the memoized row. Built only for the rare row
   whose thread is open. */
type ThreadReplyData = {
  depth?: number;
  parentPost?: FeedPost | null;
  rootPost?: FeedPost | null;
  railTop?: boolean;
  railBottom?: boolean;
  reply: FeedPost;
  liked: boolean;
  likeCount: number;
  reaction: FeedReaction | null;
  replyCount: number;
  reposted: boolean;
  repostCount: number;
  imageState: FeedImageState;
  openImageUri: string | null;
  pollCounts?: number[];
  pollChoice: number | null;
  pollPending: boolean;
  saved: boolean | null;
};

type FeedRowActions = {
  toggleRepost: (post: FeedPost) => void;
  quote: (post: FeedPost) => void;
  share: (post: FeedPost) => void;
  retry: (post: FeedPost) => void;
  retryReply: (parent: FeedPost, reply: FeedPost) => void;
  openAuthor: (post: FeedPost) => void;
  openAnalytics: (post: FeedPost) => void;
  openQuoted: (post: FeedPost) => void;
  toggleLike: (post: FeedPost) => void;
  toggleLikeDirect: (post: FeedPost) => void;
  /** Desired-state reaction write; `null` takes the reader's reaction back. */
  react: (post: FeedPost, reaction: FeedReaction | null) => void;
  vote: (post: FeedPost, index: number) => void;
  openGallery: (post: FeedPost) => void;
  openThread: (post: FeedPost) => void;
  /** Opens the reply card over the feed (Facebook's comment sheet). */
  openReplies: (post: FeedPost) => void;
  openMenu: (post: FeedPost) => void;
  toggleSave: (post: FeedPost) => void;
  toggleReplyIdentity: () => void;
  sendReply: (post: FeedPost) => void;
};

type FeedRowProps = {
  post: FeedPost;
  styles: ReturnType<typeof makeStyles>;
  actions: FeedRowActions;
  myId: string;
  friendIds: Set<string>;
  entering: boolean;
  entranceScope: FeedEntranceScope;
  firstEntranceIds: string[];
  showModule: boolean;
  highlightId: string | null;
  liked: boolean;
  likeCount: number;
  reaction: FeedReaction | null;
  replyCount: number;
  reposted: boolean;
  repostCount: number;
  quotedPost: FeedPost | null;
  imageState: FeedImageState;
  openImageUri: string | null;
  pollCounts?: number[];
  pollChoice: number | null;
  pollPending: boolean;
  saved: boolean | null;
  doubleTapLike: boolean;
  threadData: ThreadReplyData[];
  threadLoading: boolean;
  threadOpen: boolean;
  replyComposerOpen: boolean;
  replyDraft: string;
  replyIsAnonymous: boolean;
  replyInputRef: React.RefObject<TextInput | null>;
  onReplyDraftChange: (text: string) => void;
};

const FeedRow = React.memo(function FeedRow(props: FeedRowProps) {
  const {
    post, styles, actions, myId, entering, showModule, highlightId,
    threadData, threadLoading, threadOpen, replyComposerOpen,
  } = props;
  const entranceStyle = useFirstFeedEntrance(post.id, props.entranceScope, props.firstEntranceIds);
  return (
    <Animated.View
      style={[styles.body, entranceStyle]}
    >
      {showModule ? (
        <Animated.View entering={entering ? FadeInDown.delay(80).duration(220).easing(Easing.out(Easing.quad)) : undefined}>
          <WhoToFollowModule />
        </Animated.View>
      ) : null}
      <FeedCard
        post={post}
        myId={myId}
        isFriend={props.friendIds.has(post.author_id)}
        liked={props.liked}
        likeCount={props.likeCount}
        replyCount={props.replyCount}
        reposted={props.reposted}
        repostCount={props.repostCount}
        quotedPost={props.quotedPost}
        onToggleRepost={() => actions.toggleRepost(post)}
        onQuote={() => actions.quote(post)}
        onShare={() => actions.share(post)}
        onRetryPost={post.send_state === "failed" ? () => actions.retry(post) : undefined}
        onOpenAuthor={() => actions.openAuthor(post)}
        onOpenAnalytics={actions.openAnalytics}
        onOpenQuote={() => {
          if (props.quotedPost) actions.openQuoted(post);
        }}
        isRoot
        railBottom={threadData.length > 0}
        highlight={highlightId === post.id}
        imageState={props.imageState}
        openImageUri={props.openImageUri}
        pollCounts={props.pollCounts}
        pollChoice={props.pollChoice}
        pollPending={props.pollPending}
        reaction={props.reaction}
        onReact={(next) => actions.react(post, next)}
        onToggleLike={() => actions.toggleLike(post)}
        onVote={(idx: number) => actions.vote(post, idx)}
        onOpenGallery={() => actions.openGallery(post)}
        onDoubleTapLike={props.doubleTapLike ? () => actions.toggleLikeDirect(post) : undefined}
        onOpenReplies={() => actions.openReplies(post)}
        onOpenThread={() => actions.openThread(post)}
        onOpenMenu={() => actions.openMenu(post)}
        saved={props.saved}
        onToggleSave={() => actions.toggleSave(post)}
        threadOpen={threadOpen}
        onOpenThreadScreen={() => actions.openThread(post)}
      />
      {threadLoading && (
        <View style={styles.threadLoading}>
          <Spinner color={COLORS.cyan} size="small" />
        </View>
      )}
      {threadData.slice(0, 3).map((entry, idx, slice) => {
        const reply = entry.reply;
        return (
          <View key={reply.id} style={styles.threadReply}>
            <FeedCard
              post={reply}
              myId={myId}
              isFriend={props.friendIds.has(reply.author_id)}
              railTop={idx === 0 ? true : Boolean(entry.railTop)}
              railBottom={idx < slice.length - 1 ? Boolean(entry.railBottom) : false}
              parentPost={entry.parentPost ?? post}
              rootPost={entry.rootPost ?? post}
              onPressParent={() => actions.openThread(entry.parentPost ?? post)}
              onPressRoot={() => actions.openThread(entry.rootPost ?? post)}
              liked={entry.liked}
              likeCount={entry.likeCount}
              replyCount={entry.replyCount}
              reposted={entry.reposted}
              repostCount={entry.repostCount}
              imageState={entry.imageState}
              openImageUri={entry.openImageUri}
              pollCounts={entry.pollCounts}
              pollChoice={entry.pollChoice}
              pollPending={entry.pollPending}
              reaction={entry.reaction}
              onReact={(next) => actions.react(reply, next)}
              onToggleLike={() => actions.toggleLike(reply)}
              onToggleRepost={() => actions.toggleRepost(reply)}
              onVote={(idxVote: number) => actions.vote(reply, idxVote)}
              onOpenGallery={() => actions.openGallery(reply)}
              onOpenReplies={() => actions.openReplies(reply)}
              onOpenThread={() => actions.openThread(reply)}
              onOpenThreadScreen={() => actions.openThread(reply)}
              onOpenAuthor={() => actions.openAuthor(reply)}
              onOpenAnalytics={actions.openAnalytics}
              onShare={() => actions.share(reply)}
              onRetryPost={
                reply.send_state === "failed" ? () => actions.retryReply(post, reply) : undefined
              }
              onOpenMenu={() => actions.openMenu(reply)}
              saved={entry.saved}
              onToggleSave={() => actions.toggleSave(reply)}
              highlight={highlightId === reply.id}
            />
          </View>
        );
      })}
      {threadData.length > 3 && (
        <Pressable
          onPress={() => actions.openThread(post)}
          accessibilityRole="button"
          style={{ paddingHorizontal: 16, paddingVertical: 10, backgroundColor: COLORS.surfaceSolid, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: COLORS.border }}
        >
          <Text style={{ color: COLORS.purple, fontSize: 13, fontWeight: "700" }}>Show more replies</Text>
        </Pressable>
      )}
      {replyComposerOpen && (
        <View style={styles.replyComposer}>
          <View style={{ flex: 1 }}>
            <Pressable
              accessibilityRole="switch"
              accessibilityLabel="Show my public @username on this reply"
              accessibilityState={{ checked: !props.replyIsAnonymous }}
              onPress={actions.toggleReplyIdentity}
              style={styles.replyIdentityToggle}
            >
              <Ionicons
                name={props.replyIsAnonymous ? "eye-off-outline" : "person-circle-outline"}
                size={13}
                color={props.replyIsAnonymous ? COLORS.cyan : COLORS.purple}
              />
              <Text style={styles.replyIdentityText}>{props.replyIsAnonymous ? "Anonymous" : "@Username"}</Text>
            </Pressable>
            <SparkTextInput
              ref={props.replyInputRef}
              value={props.replyDraft}
              onChangeText={props.onReplyDraftChange}
              placeholder="Write a reply…"
              placeholderTextColor={COLORS.subtle}
              multiline
              maxLength={500}
              style={styles.replyInput}
            />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Post reply"
            disabled={!props.replyDraft.trim()}
            onPress={() => actions.sendReply(post)}
            style={[styles.replySend, !props.replyDraft.trim() && styles.replySendDisabled]}
          >
            <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} />
            <Ionicons name="arrow-up" size={18} color={COLORS.contrast} />
          </Pressable>
        </View>
      )}
    </Animated.View>
  );
});

