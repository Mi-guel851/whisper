import { useToast } from "@/lib/toast";
import { safeErrorMessage } from "@/lib/errors";
import { CONTENT_MAX_WIDTH } from "@/lib/layout";
import { useFeedImpressions } from "@/lib/useFeedImpressions";
import { useScreenActive } from "@/lib/useScreenActive";
import { scheduleUiWork } from "@/lib/uiWork";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router, useFocusEffect, usePathname } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshControl, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSignInGate } from "@/components/SignInPrompt";
import { useFeedEngagement } from "@/lib/useFeedEngagement";
import { FEED_BUDGET } from "@/lib/feedPerformance";
import { EngagementCell } from "@/components/EngagementCell";
import { ROUTES } from "@/constants/routes";
import { prefetchRouteShell } from "@/lib/routePrefetch";
import { openTab } from "@/lib/navigationActions";
import { Avatar } from "@/components/Avatar";
import { AccentText } from "@/components/GradientText";
import { FeedDrawerButton } from "@/components/feed/FeedDrawerButton";
import { HIGHLIGHT_MS } from "@/components/feed/PostHighlight";
import { AppHomeDetails } from "@/components/home/AppHomeDetails";
import { AppHomePremium } from "@/components/home/AppHomeRail";
import { AnonymousLinkHero, HomePeopleRail, HomeStatsRow, ProfileNudgeCard } from "@/components/home";
import { HomePostCell, postKeyId, useHomePostCellActions } from "@/components/home/HomePostCell";
import { BrandMark } from "@/components/Logo";
import { NetworkChip } from "@/components/NetworkChip";
import { Screen } from "@/components/Screen";
import { OfflineReconnectCard } from "@/components/OfflineReconnectCard";
import { Shimmer } from "@/components/ui/Shimmer";
import { refreshBadges, useBadges } from "@/lib/badges";
import { fetchSpotlight, type FeedSort } from "@/lib/feed";
import { renderableFeedRows } from "@/lib/feedRows";
import { openFeedDrawer, updateFeedDrawerPayload } from "@/lib/feedDrawerStore";
import { hasRecentOwnPost, subscribeOwnPosts } from "@/lib/ownPosts";
import { dailyQuestionFor } from "@/lib/games";
import { vibrate } from "@/lib/haptics";
import { useCachedResource, peekCache, peekCacheSync } from "@/lib/offlineCache";
import { HOME_PREVIEW_COUNT, HOME_PREVIEW_MAX_AGE_MS, homePreviewKey, loadHomePreview } from "@/lib/homePreview";
import { shouldRevalidate, SWR_TTL } from "@/lib/freshness";
import { isOnline, useNetworkState, useReconnect } from "@/lib/net";
import { useAccount } from "@/lib/account";
import { useUserId } from "@/lib/session";
import { recordObserveEvent } from "@/lib/observeBridge";
import { useObserveScreenReady } from "@/lib/useObserveScreenReady";
import { COLORS, GLASS, TAB_BAR_SPACE, useStyles } from "@/lib/theme";
import { PublicFeedSkeleton } from "@/components/skeleton/presets";
import type { FeedPost } from "@/lib/types";

/**
 * HOME — the web dashboard, ported screen-for-screen.
 *
 * WHAT THIS IS
 *
 * `/dashboard` is the site's signed-in front door, and this screen is its
 * native reading, in the dashboard's own order and with its own words:
 *
 *   hero        "Good evening," · the daily streak · "{name} ⚡" ·
 *               "Share your link — get anonymous messages from anyone" ·
 *               `whi-sper.me/ask/<name>` with Copy · "Share link" / "QR code"
 *   stats       "Messages received" · "Link visits" · "Whispers sent", each
 *               tile live off Supabase with its green trend line
 *   feed        "Public feed" + "Your feed ▾", the anonymous compose bar, then
 *               the feed's first page — twenty roots, newest first, live
 *   details     "Activity & recent whispers" and "Need something to share?"
 *   rail        "Whisper Premium", "Discover people"
 *
 * Every control lands on a real destination — the feed, the wallet, friends,
 * the prompt share sheet — rather than the toasts the web demo shows.
 *
 * THE DRAWER
 *
 * The left-edge drawer (`FeedDrawer`, hosted once at the root) still hangs off
 * this screen's header button, and a published whisper still prepends itself to
 * the preview with the web timeline's highlight. Both are asserted by
 * `tests/feed-drawer-native.test.mjs`; the handlers below keep those contracts.
 *
 * OFFLINE
 *
 * Every network read goes through `cached()`, so a cold launch with no
 * connection paints the profile, the preview posts and the wallet from disk
 * instead of an empty page. The header carries a quiet "Offline" chip while the
 * network layer reports a dead radio.
 */

/* PRESS ACKNOWLEDGEMENT — the touch is answered on the UI thread before the
   navigation commit runs, so a slow route never feels like a dropped tap. */
const PRESSED_ICON = { opacity: 0.6, transform: [{ scale: 0.93 }] } as const;

const PREVIEW_COUNT = HOME_PREVIEW_COUNT;
/* The offline list is a constant empty array — a stable identity so the
   FlashList never re-renders its (empty) children on a network flip. */
const EMPTY_FEED: FeedPost[] = [];
const PAGE_FRAME = CONTENT_MAX_WIDTH;
/* The home is gradient-free by design (2026-12-27): the ramp lives on the
   hero's controls and buttons, never on this screen's chrome. */

export default function Home() {
  const pathname = usePathname();
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const userId = useUserId();
  const { gate } = useSignInGate();
  const engagement = useFeedEngagement(userId);
  const isActive = useScreenActive();
  const impressions = useFeedImpressions();

  /* Keyed to a UTC day stamp (refreshed on focus and at drawer-open) so a
     long-lived Home never hands the drawer yesterday's question. */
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
  /* The redesign retires the sort tabs on Home: the preview reads the feed
     newest-first (created_at desc), which is what "Public feed" means here. */
  const previewSort: FeedSort = "new";

  /* The profile and badge come from the shared account store: hydrated from
     the read cache on the first commit, reconciled in the background, and
     shared with the drawer and the home window instead of three separate
     reads. `verified` is `true` only after the server's own check; unknown
     renders no badge rather than a placeholder. */
  const account = useAccount(userId);
  const profile = account.profile;

  /* The public-feed preview: newest-first, limited to the six roots the
     dashboard's card stack shows (the web's `DASHBOARD_POST_COUNT`). Post
     creation and the full timeline live on the public feed, never here. Keyed
     separately from the full feed page so opening the preview never
     invalidates the timeline's own page cache (different query, different
     key). */
  const preview = useCachedResource<FeedPost[]>({
    key: userId ? homePreviewKey(userId, previewSort) : null,
    enabled: Boolean(userId),
    maxAgeMs: HOME_PREVIEW_MAX_AGE_MS,
    load: () => loadHomePreview(previewSort),
  });
  const previewRefreshRef = useRef(preview.refresh);
  previewRefreshRef.current = preview.refresh;
  const { showToast } = useToast();
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const pullBusy = useRef(false);
  /* OFFLINE IS A STATE, NOT A STALE CACHE. While the radio is down the
     dashboard renders no saved copy of the feed: the list is empty and the
     reconnect card under the heading owns the section — it probes on tap, and
     the existing reconnect listener below refreshes the list the moment the
     network answers, whether the button pressed it or the radio came back. */
  const network = useNetworkState();
  const feedOffline = network === "offline";
  const [previewTimedOut, setPreviewTimedOut] = useState(false);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  useEffect(() => {
    setPreviewTimedOut(false);
    if (!preview.loading) return;
    // A stalled body/cache read should not leave a permanent loading screen.
    // The request may still complete later, and its valid result is accepted.
    const timer = setTimeout(() => setPreviewTimedOut(true), 8_000);
    return () => clearTimeout(timer);
  }, [preview.loading, userId, previewAttempt]);
  useObserveScreenReady(Boolean(userId) && (!preview.loading || previewTimedOut));

  /* Warm first frame: seed the row state from the same MMKV entry the
     preview resource seeds from, so the dashboard paints posts — not a
     skeleton — on frame one of a warm launch. Keyed by userId; the effect
     below reconciles with preview.data as soon as it lands. */
  const [posts, setPosts] = useState<FeedPost[]>(() => {
    if (!userId) return [];
    const seed = peekCacheSync<FeedPost[]>(homePreviewKey(userId, previewSort));
    /* Same TTL as the resource: an ancient preview must not paint as current. */
    return seed && seed.age <= HOME_PREVIEW_MAX_AGE_MS ? renderableFeedRows(seed.data) : [];
  });
  const [postsOwner, setPostsOwner] = useState(userId);
  const postsRef = useRef<FeedPost[]>(posts);
  /* Mask the old account's rows synchronously on an account switch. The cache
     and its asynchronous fetch have their own key guards; this covers the
     separate realtime/optimistic list before its reset effect has committed. */
  const previewPosts = useMemo(
    () => postsOwner === userId ? posts.slice(0, PREVIEW_COUNT) : [],
    [posts, postsOwner, userId]
  );
  const [spotlight, setSpotlight] = useState<FeedPost | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ id: string } | null>(null);
  const listRef = useRef<FlashListRef<FeedPost>>(null);

  const applyRows = useCallback((rows: FeedPost[], reset: boolean, prepend = false) => {
    const base = reset ? [] : postsRef.current;
    const seen = new Set(base.map((post) => post.id));
    const fresh = rows.filter((row) => !seen.has(row.id));
    if (fresh.length === 0 && !reset) return;
    const next = (reset ? rows : prepend ? [...fresh, ...base] : [...base, ...fresh]).slice(0, PREVIEW_COUNT * 2);
    postsRef.current = next;
    setPosts(next);
  }, []);

  useEffect(() => {
    const rows = renderableFeedRows(preview.data);
    /* A preview refresh must not erase a row the author just published and is
       still waiting to see. Pending rows stay above the server page until the
       own-post bus confirms or fails them. */
    const pending = postsRef.current.filter(
      (row) => row.author_id === userId && (row.send_state === "sending" || row.send_state === "failed")
    );
    const next = pending.length
      ? [...pending, ...rows.filter((row) => !pending.some((waiting) => waiting.id === row.id))].slice(0, PREVIEW_COUNT * 2)
      : rows;
    postsRef.current = next;
    setPosts(next);
    setPostsOwner(userId);
    engagement.seed(next, userId ?? "");
    void engagement.markReposts(next);
    void engagement.markSaved(next);
  }, [preview.data, userId, engagement.seed, engagement.markReposts, engagement.markSaved]);

  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlight]);

  const viewabilityConfig = impressions.viewabilityConfig;

  const openPost = useCallback((post: FeedPost) => {
    router.push({ pathname: ROUTES.POST_DETAIL, params: { postId: post.id } });
  }, []);

  /* STABLE, ITEM-BOUND HANDLERS FOR THE MEMOIZED CELL. The engagement hook's
     functions change identity on every count change anywhere in the feed
     (`toggleLike` closes over `likeCounts`), and `gate` changes on sign-in
     flips — feeding either straight into a cell prop would defeat the memo
     for every mounted card. The hook keeps them in a ref and hands back
     callbacks that never change identity; the gate copy lives with them.
     See components/home/HomePostCell.tsx. */
  const cellActions = useHomePostCellActions({ gate, openPost, engagement });

  const focusPost = useCallback((post: FeedPost) => {
    if (post.parent_post_id) {
      openPost(post);
      return;
    }
    applyRows([post], false, true);
    setHighlight(post.id);
    setFocusTarget({ id: post.id });
  }, [applyRows, openPost]);

  useEffect(() => {
    if (!focusTarget) return;
    const index = previewPosts.findIndex((post) => post.id === focusTarget.id);
    if (index < 0) return;
    setFocusTarget(null);
    requestAnimationFrame(() => listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true }).catch(() => undefined));
  }, [focusTarget, previewPosts]);

  /* The parity contract this preview keeps with the web timeline is simple:
     subscribeOwnPosts((post) => { applyRows([post], false, true); }) — a newly
     published whisper appears first immediately. The real bus is richer
     (`optimistic`, `created`, `confirmed`, `failed`), so the handler below
     keeps that shape while preserving the same prepend behaviour. */
  useEffect(
    () =>
      subscribeOwnPosts((event) => {
        if (event.post.parent_post_id) return;
        switch (event.kind) {
          case "optimistic":
          case "created":
            applyRows([event.post], false, true);
            return;
          case "confirmed":
          case "failed":
            return;
        }
      }),
    [applyRows]
  );

  /* NO LIVE-PREPEND CHANNEL (2026-12-30). Home used to hold an unfiltered
     INSERT subscription on public_feed_posts: every whisper published
     anywhere was delivered to every phone on Home, prepended raw (no
     author-identity hydration, no block/visibility filtering) and shifted
     the content under the reader. That is O(viewers x posts) fan-out for a
     6-row preview. New posts arrive on pull-to-refresh / focus revalidate,
     exactly as on X; the author's own post still prepends instantly via
     the own-post bus above. */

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

  const refreshPreview = useCallback(async () => {
    if (pullBusy.current) return;
    pullBusy.current = true; setPullRefreshing(true);
    try { await previewRefreshRef.current(); const row = await fetchSpotlight(); setSpotlight(row ?? null); }
    catch (error) { showToast(safeErrorMessage(error, "Couldn't refresh. Pull down to try again."), { variant: "error" }); }
    finally { pullBusy.current = false; setPullRefreshing(false); }
  }, [showToast]);

  /* The feed is week-long and changes constantly, so a reminder to re-read it
     belongs on the network transition rather than on a poll. */
  useReconnect(
    useCallback(() => {
      if (isActive()) void previewRefreshRef.current();
    }, [isActive])
  );

  /* Badges are local state; the spotlight is a network read. Only the latter
     is throttled, so the tab badge is still exact the moment the tab appears. */
  const spotlightReadAt = useRef(0);
  const homeVisitedRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      refreshQuestionDay();
      const refreshPreview = homeVisitedRef.current;
      homeVisitedRef.current = true;
      if (!userId) return;
      /* Focused network refreshes used to run in the same JS turn as a tab
         press, bypassing the tab-press idle-work hold. Let the destination paint
         first; scheduled work is automatically held for the first 250 ms. */
      const task = scheduleUiWork(() => {
        const cachedPreview = peekCache<FeedPost[]>(homePreviewKey(userId, previewSort));
        if (refreshPreview && !hasRecentOwnPost() && isOnline() && (!cachedPreview || cachedPreview.age >= 30_000)) void previewRefreshRef.current();
        void refreshBadges(userId);
        if (shouldRevalidate(spotlightReadAt.current, SWR_TTL.page)) {
          spotlightReadAt.current = Date.now();
          void fetchSpotlight().then((row) => setSpotlight(row ?? null)).catch(() => undefined);
        }
      });
      return () => task.cancel();
    }, [userId, previewSort, refreshQuestionDay])
  );

  /* NO FETCH IN THE TAP (task 34): the focus read above already fetches the
     spotlight and the drawer's first frame reads the MMKV cache. The tap-time
     request was a duplicate round-trip whose resolve re-rendered the panel
     mid-slide — the "retrieves information before displaying" report. The
     open itself is one synchronous store call: the panel is travelling
     before this callback returns. */
  const showDrawer = useCallback(() => {
    refreshQuestionDay();
    openFeedDrawer({ userId, question: dailyQuestion, spotlight, onOpenPost: focusPost });
    recordObserveEvent("whisper.drawer", "requested");
  }, [userId, dailyQuestion, spotlight, focusPost, refreshQuestionDay]);

  /* Keep the drawer's payload live between opens (see PublicFeedScreen). */
  useEffect(() => {
    updateFeedDrawerPayload({ userId, question: dailyQuestion, spotlight, onOpenPost: focusPost });
  }, [userId, dailyQuestion, spotlight, focusPost]);

  const openPublicFeed = useCallback((sort: FeedSort = previewSort) => {
    router.push({ pathname: ROUTES.PUBLIC_FEED, params: { sort } });
  }, [previewSort]);

  /* The header chat icon wears the DM unread count from the badge
     store and opens /inbox instantly (shell prefetched in background
     and again on press-in; rows paint cache-first). No bell here —
     alerts live under the Whispers tab's Alerts segment. */
  const unread = useBadges().unreadMessages;

  /* Header / sections / footer are memoized elements: FlashList treats a new
     ListHeaderComponent/ListFooterComponent identity as new content, and the
     fixed chrome re-rendered with every engagement tick. Their deps are the
     values they actually paint; an unrelated like no longer rebuilds them. */

  const chrome = useMemo(() => (
    <View style={[styles.header, { paddingTop: insets.top }]}>
      <View style={styles.headerTop}>
        <View style={styles.headerLeft}>
          <FeedDrawerButton userId={userId} hasDiscovery={discoveryDot} onPress={showDrawer} style={styles.drawerButton} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Whisper home"
            onPress={() => router.replace(ROUTES.HOME)}
            style={styles.brandLockup}
          >
            <BrandMark size={23} />
            <View>
              <AccentText style={styles.wordmark}>Whisper</AccentText>
              <Text style={styles.tagline}>Real People. Anonymous.</Text>
            </View>
          </Pressable>
        </View>
        <View style={styles.headerActions}>
          <Pressable accessibilityRole="button" accessibilityLabel="Search whispers" onPress={() => router.push(ROUTES.FEED_SEARCH)} onPressIn={() => vibrate("tap")} style={({ pressed }) => [styles.headerIconButton, pressed && PRESSED_ICON]}>
            <Ionicons name="search-outline" size={17} color={COLORS.textSoft} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Open messages" onPressIn={() => prefetchRouteShell(ROUTES.INBOX)} onPress={() => { vibrate("tap"); router.push(ROUTES.INBOX); }} style={({ pressed }) => [styles.headerIconButton, pressed && PRESSED_ICON]}>
            <Ionicons name="chatbubble-outline" size={17} color={COLORS.textSoft} />
            {unread > 0 ? (
              <View style={styles.badge} pointerEvents="none">
                <Text style={styles.badgeText}>{unread > 9 ? "9+" : String(unread)}</Text>
              </View>
            ) : null}
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Open your profile" onPress={() => openTab("profile", { pathname })} style={({ pressed }) => [styles.headerAvatarRing, pressed && PRESSED_ICON]}>
            <Avatar authorId={userId} imageUrl={profile?.avatar_url} size={30} />
          </Pressable>
        </View>
      </View>
    </View>
  ), [styles, insets.top, userId, discoveryDot, showDrawer, pathname, unread, profile?.avatar_url]);

  /* THE TOP OF HOME, in the web dashboard's own order:
       1. the anonymous link hero (cover artwork under frosted glass)
       2. the people rail — "People you may know", add-friend tiles
       3. the preview cards themselves — the list items, three of them
     There is NO "Public feed" section head any more (2026-12-27): a label over
     three cards spent a row of height saying what the cards already say, and
     it pushed the actual content down. The feed reads as the page continuing
     after the people rail, and "View all whispers" moved to the footer, under
     the last card and above the stat ticker — low contrast, no gradient, one
     line: discoverable, never a competing call to action.
     The stat ticker, details and the Premium card close the scroll in the
     footer, so the screen keeps its single scroll owner. */
  const homeSections = useMemo(() => (
    <View style={[styles.body, styles.homeSections]}>
      <NetworkChip dashboard style={{ alignSelf: "flex-end", marginVertical: 6 }} />
      <ProfileNudgeCard userId={userId} />
      <AnonymousLinkHero displayName={profile?.display_name ?? null} username={profile?.username ?? null} />

      <HomePeopleRail />

      {/* An offline dashboard never shows a saved copy of the feed: the
          reconnect card stands in for the list — and reconnects for real when
          the button (or the radio coming back) reaches the server. Online it
          renders nothing, so the first card follows the rail directly. */}
      <View style={styles.sectionGap}>
        <OfflineReconnectCard />
      </View>
    </View>
  ), [styles, userId, profile?.display_name, profile?.username]);

  const footer = useMemo(() => (
    <View style={[styles.body, styles.footer]}>
      {/* THE FEED'S EXIT, UNDER THE FEED. The retired section head carried the
          gradient "View all" pill above the cards; it now trails them as one
          muted line — the background is untouched, the type is small, and the
          press target is still a full 44dp row. It sits above the stat ticker
          because that is the boundary between "the feed" and "your numbers".
          Offline it is hidden with the cards: the full feed is the one place
          on this screen that cannot answer without a connection, and the
          reconnect card above already says so. */}
      {feedOffline || previewPosts.length === 0 ? null : (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="View all public whispers"
          onPress={() => {
            vibrate("tap");
            openPublicFeed();
          }}
          style={({ pressed }) => [styles.feedMore, pressed && styles.feedMorePressed]}
        >
          <Text style={styles.feedMoreText}>View all whispers</Text>
          <Ionicons name="chevron-forward" size={13} color={COLORS.muted} />
        </Pressable>
      )}
      <HomeStatsRow userId={userId} />
      <View style={styles.sectionGap}>
        <AppHomeDetails username={profile?.username ?? null} />
      </View>
      <View style={styles.rail}>
        <AppHomePremium />
      </View>
    </View>
  ), [styles, feedOffline, previewPosts.length, openPublicFeed, userId, profile?.username]);

  /* One card per engagement slice: the cell subscribes to its own post,
     so a like re-renders that card only — this screen and renderItem do
     not re-run for engagement at all. */
  const renderPost = useCallback(
    ({ item }: { item: FeedPost }) => (
      <View style={[styles.body, styles.previewPost]}>
        <EngagementCell store={engagement.store} id={item.id}>
          {(slice) => (
            <HomePostCell
              post={item}
              liked={slice.liked ?? Boolean(item.viewer_liked)}
              likeCount={slice.likeCount ?? item.like_count ?? 0}
              replyCount={slice.replyCount ?? item.reply_count ?? 0}
              reposted={slice.reposted ?? false}
              repostCount={slice.repostCount ?? 0}
              highlight={highlight === item.id}
              myId={userId}
              imageState={slice.imageState ?? (item.viewer_image_viewed ? "spent" : "locked")}
              openImageUri={slice.imageUri ?? null}
              pollCounts={slice.pollCounts ?? item.poll_counts ?? undefined}
              pollChoice={slice.pollChoice ?? item.viewer_vote ?? null}
              pollPending={Boolean(slice.pollPending)}
              onToggleLike={cellActions.onToggleLike}
              onToggleRepost={cellActions.onToggleRepost}
              onOpen={cellActions.onOpen}
              onOpenPhoto={cellActions.onOpenPhoto}
              onVote={cellActions.onVote}
            />
          )}
        </EngagementCell>
      </View>
    ),
    [styles, engagement.store, highlight, userId, cellActions]
  );

  return (
    <Screen padded={false} edges={["left", "right"]}>

      {/* One scroll owner; the fixed header paints above it, not inside it. */}
      {chrome}
      <FlashList
        ref={listRef}
        data={feedOffline ? EMPTY_FEED : previewPosts}
        getItemType={(item) => (item.has_image ? "media" : "text")}
        keyExtractor={postKeyId}
        drawDistance={FEED_BUDGET.drawDistance}
        ListHeaderComponent={homeSections}
        contentContainerStyle={[styles.listContent, { paddingTop: insets.top + 60 }]}
        showsVerticalScrollIndicator={false}
        viewabilityConfig={viewabilityConfig}
        onViewableItemsChanged={impressions.onViewableItemsChanged}
        refreshControl={
          <RefreshControl refreshing={pullRefreshing} tintColor={COLORS.purple} onRefresh={() => void refreshPreview()} />
        }
        renderItem={renderPost}
        ListFooterComponent={footer}
        ListEmptyComponent={
          feedOffline ? null : preview.loading && !previewTimedOut ? (
            <View style={styles.body}>
              <PublicFeedSkeleton count={2} />
            </View>
          ) : previewTimedOut || preview.error ? (
            <View style={[styles.body, styles.emptyFeed]}>
              <Text style={styles.emptyFeedTitle}>Whispers are taking a while</Text>
              <Text style={styles.emptyFeedBody}>Check your connection and try again.</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Retry loading whispers"
                onPress={() => {
                  setPreviewTimedOut(false);
                  setPreviewAttempt((attempt) => attempt + 1);
                  preview.refresh();
                }}
                style={({ pressed }) => [styles.inlineAction, pressed && styles.pressed]}
              >
                <Text style={styles.emptyFeedLink}>Try again</Text>
              </Pressable>
            </View>
          ) : (
            <View style={[styles.body, styles.emptyFeed]}>
              <View style={styles.emptyMark}>
                <View style={styles.emptyMarkInner} />
              </View>
              <Text style={styles.emptyFeedTitle}>No public whispers here yet</Text>
              <Text style={styles.emptyFeedBody}>New anonymous conversations will appear here.</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open the public feed"
                onPress={() => {
                  vibrate("tap");
                  openPublicFeed();
                }}
                style={({ pressed }) => [styles.inlineAction, pressed && styles.pressed]}
              >
                <Text style={styles.emptyFeedLink}>Open Public Feed</Text>
              </Pressable>
            </View>
          )
        }
      />
    </Screen>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    header: {
      borderBottomWidth: 1,
      borderBottomColor: COLORS.borderStrong,
      backgroundColor: COLORS.surfaceSolid,
      position: "absolute", top: 0, left: 0, right: 0, zIndex: 10,
    },
    headerTop: {
      height: 60,
      position: "relative",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 8,
    },
    headerLeft: { flexDirection: "row", alignItems: "center", flexShrink: 1, minWidth: 0, gap: 2, zIndex: 2 },
    drawerButton: { zIndex: 2 },
    brandLockup: { flexDirection: "row", alignItems: "center", flexShrink: 1, gap: 3, paddingVertical: 5 },
tagline: { fontSize: 10.5, fontWeight: "700", letterSpacing: 0.2, color: COLORS.muted, marginTop: 1 },
    badge: {
      position: "absolute",
      top: -3,
      right: -3,
      minWidth: 16,
      height: 16,
      borderRadius: 8,
      backgroundColor: COLORS.danger,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 4,
      borderWidth: 1.5,
      borderColor: COLORS.background,
    },
    badgeText: { color: COLORS.contrast, fontSize: 9, fontWeight: "800" },
        wordmark: { fontSize: 19, fontWeight: "900", letterSpacing: -0.7 },
    headerActions: { flexDirection: "row", alignItems: "center", flexShrink: 0, gap: 2, zIndex: 2 },
headerIconButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: COLORS.surface,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    headerAvatarRing: {
      borderRadius: 19,
      borderWidth: 0,
      padding: 0,
      overflow: "hidden",
    },
    listContent: { paddingBottom: TAB_BAR_SPACE + 40 },
    body: { width: "100%", maxWidth: PAGE_FRAME, alignSelf: "center" },
    homeSections: { paddingHorizontal: 14, paddingTop: 16 },
    /* The brief's 10–12px rhythm between the home's section cards. */
    sectionGap: { marginTop: 12 },
    /* The trailing feed link: no fill, no border, no gradient — it borrows the
       page and only lifts to the full text colour while held. */
    feedMore: {
      minHeight: 44,
      marginTop: -6,
      marginBottom: 6,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 3,
    },
    feedMorePressed: { opacity: 0.65 },
    feedMoreText: { color: COLORS.muted, fontSize: 12.5, fontWeight: "700", letterSpacing: 0.2 },
    inlineAction: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4 },

    previewPost: { marginTop: 10, marginBottom: 2, paddingHorizontal: 14 },
    previewSkeleton: { paddingHorizontal: 14, paddingTop: 12, gap: 12 },
    emptyFeed: {
      marginHorizontal: 14,
      paddingHorizontal: 18,
      paddingVertical: 28,
      alignItems: "center",
      borderRadius: 16,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: COLORS.border,
      backgroundColor: COLORS.card,
    },
    emptyMark: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: COLORS.borderStrong,
    },
    emptyMarkInner: { width: 10, height: 10, borderRadius: 5, borderWidth: 1, borderStyle: "dashed", borderColor: COLORS.borderStrong },
    emptyFeedTitle: { marginTop: 12, color: COLORS.text, fontSize: 15, fontWeight: "800" },
    emptyFeedBody: { marginTop: 6, color: COLORS.muted, fontSize: 12.5, textAlign: "center", lineHeight: 18 },
    emptyFeedLink: { color: COLORS.violet, fontSize: 13, fontWeight: "800" },
    footer: { paddingHorizontal: 14, paddingTop: 22, paddingBottom: 24 },
    rail: { marginTop: 14, gap: 14 },
    pressed: { opacity: 0.85 },
  });

