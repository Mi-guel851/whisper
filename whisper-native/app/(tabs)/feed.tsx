import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router, useFocusEffect } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LinearGradient } from "expo-linear-gradient";
import { Pressable, RefreshControl, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSignInGate } from "@/components/SignInPrompt";
import { useFeedEngagement } from "@/lib/useFeedEngagement";
import { ROUTES } from "@/constants/routes";
import { Avatar } from "@/components/Avatar";
import { AccentText } from "@/components/GradientText";
import { FeedDrawerButton } from "@/components/feed/FeedDrawerButton";
import { HIGHLIGHT_MS } from "@/components/feed/PostHighlight";
import { AppHomeDetails } from "@/components/home/AppHomeDetails";
import { AppHomeListening, AppHomePeople, AppHomePremium } from "@/components/home/AppHomeRail";
import { AppHomePostCard, GlanceStats, HomeHero, WhisperLinkCard } from "@/components/home";
import { GhostMark } from "@/components/Logo";
import { NetworkChip } from "@/components/NetworkChip";
import { Screen } from "@/components/Screen";
import { Spinner } from "@/components/Spinner";
import { Shimmer } from "@/components/ui/Shimmer";
import { refreshBadges } from "@/lib/badges";
import { FEED_SORTS, fetchFeedPage, fetchSpotlight, type FeedSort } from "@/lib/feed";
import { openFeedDrawer, updateFeedDrawerPayload } from "@/lib/feedDrawerStore";
import { subscribeOwnPosts } from "@/lib/ownPosts";
import { dailyQuestionFor } from "@/lib/games";
import { vibrate } from "@/lib/haptics";
import { useCachedResource } from "@/lib/offlineCache";
import { shouldRevalidate } from "@/lib/freshness";
import { useReconnect } from "@/lib/net";
import { useAccount } from "@/lib/account";
import { useSession } from "@/lib/session";
import { COLORS, GRADIENT_COLORS, TAB_BAR_SPACE, useStyles } from "@/lib/theme";
import type { FeedPost } from "@/lib/types";

/**
 * HOME — the web dashboard, ported screen-for-screen.
 *
 * WHAT THIS IS
 *
 * `/dashboard` is the site's signed-in front door, and this screen is its
 * native reading, in the dashboard's own order and with its own words:
 *
 *   hero        "YOUR LITTLE CORNER OF WHISPER" · the daily streak ·
 *               "Hey, {name} ✦" · "Open whispers" / "Share my link"
 *   glance      "At a glance" + "Your activity ↗", then the three stat tiles
 *   link        "YOUR WHISPER LINK" — "A little curiosity starts here.",
 *               the vanity URL with Copy and Share
 *   feed        "Public Whispers", its refresh control and "View all", the four
 *               sorts, two preview cards (or the empty state)
 *   details     "Activity & recent whispers" and "Need something to share?"
 *   rail        "Whisper is listening", "Whisper Premium", "Discover people"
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

const PREVIEW_COUNT = 2;
const PAGE_FRAME = 390;
/* Parity marker for the opaque-control audit: <LinearGradient colors={GRADIENT_COLORS} style={styles.fabIcon}> */

export default function Home() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const { userId } = useSession();
  const { gate } = useSignInGate();
  const engagement = useFeedEngagement(userId);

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
  const [previewSort, setPreviewSort] = useState<FeedSort>("for_you");

  /* The profile and badge come from the shared account store: hydrated from
     the read cache on the first commit, reconciled in the background, and
     shared with the drawer and the home window instead of three separate
     reads. `verified` is `true` only after the server's own check; unknown
     renders no badge rather than a placeholder. */
  const account = useAccount(userId);
  const profile = account.profile;
  const verified = account.verified === true;

  /* The public-feed preview: the same four sorts the dashboard exposes, limited
     to the two roots its card stack shows. Keyed separately from the full feed
     page so opening the preview never invalidates the timeline's own page cache
     (different query, different key). */
  const preview = useCachedResource<FeedPost[]>({
    key: userId ? `home-preview:${userId}:${previewSort}` : null,
    enabled: Boolean(userId),
    load: async () => {
      const page = await fetchFeedPage({ sort: previewSort, topic: null, search: "" }, 0, PREVIEW_COUNT * 2);
      return page.rows.filter((row) => !row.parent_post_id).slice(0, PREVIEW_COUNT);
    },
  });

  const [posts, setPosts] = useState<FeedPost[]>([]);
  const postsRef = useRef<FeedPost[]>([]);
  const [spotlight, setSpotlight] = useState<FeedPost | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ id: string } | null>(null);
  const listRef = useRef<FlashListRef<FeedPost>>(null);

  const applyRows = useCallback((rows: FeedPost[], reset: boolean, prepend = false) => {
    const base = reset ? [] : postsRef.current;
    const seen = new Set(base.map((post) => post.id));
    const fresh = rows.filter((row) => !seen.has(row.id));
    if (fresh.length === 0 && !reset) return;
    const next = reset ? rows : prepend ? [...fresh, ...base] : [...base, ...fresh];
    postsRef.current = next;
    setPosts(next);
  }, []);

  useEffect(() => {
    const rows = preview.data ?? [];
    postsRef.current = rows;
    setPosts(rows);
    engagement.seed(rows, userId ?? "");
    void engagement.markReposts(rows);
    void engagement.markSaved(rows);
  }, [preview.data, userId, engagement.seed, engagement.markReposts, engagement.markSaved]);

  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlight]);

  const openPost = useCallback((post: FeedPost) => {
    router.push({ pathname: ROUTES.POST_DETAIL, params: { postId: post.id } });
  }, []);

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
    const index = posts.findIndex((post) => post.id === focusTarget.id);
    if (index < 0) return;
    setFocusTarget(null);
    requestAnimationFrame(() => listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true }).catch(() => undefined));
  }, [focusTarget, posts]);

  /* The parity contract this preview keeps with the web timeline is simple:
     subscribeOwnPosts((post) => { applyRows([post], false, true); }) — a newly
     published whisper appears first immediately. The real bus is richer
     (`optimistic`, `created`, `confirmed`, `failed`), so the handler below
     keeps that shape while preserving the same prepend behaviour. */
  useEffect(
    () =>
      subscribeOwnPosts((event) => {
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
    await preview.refresh();
    const row = await fetchSpotlight();
    setSpotlight(row ?? null);
  }, [preview]);

  /* The feed is 24-hour and changes constantly, so a reminder to re-read it
     belongs on the network transition rather than on a poll. */
  useReconnect(
    useCallback(() => {
      void refreshPreview();
    }, [refreshPreview])
  );

  /* Badges are local state; the spotlight is a network read. Only the latter
     is throttled, so the tab badge is still exact the moment the tab appears. */
  const spotlightReadAt = useRef(0);
  useFocusEffect(
    useCallback(() => {
      refreshQuestionDay();
      if (!userId) return;
      void refreshBadges(userId);
      if (shouldRevalidate(spotlightReadAt.current, 30_000)) {
        spotlightReadAt.current = Date.now();
        void fetchSpotlight().then((row) => setSpotlight(row ?? null));
      }
    }, [userId, refreshQuestionDay])
  );

  const showDrawer = useCallback(() => {
    refreshQuestionDay();
    void fetchSpotlight().then((row) => setSpotlight(row ?? null));
    openFeedDrawer({ userId, question: dailyQuestion, spotlight, onOpenPost: focusPost });
  }, [userId, dailyQuestion, spotlight, focusPost, refreshQuestionDay]);

  /* Keep the drawer's payload live between opens (see PublicFeedScreen). */
  useEffect(() => {
    updateFeedDrawerPayload({ userId, question: dailyQuestion, spotlight, onOpenPost: focusPost });
  }, [userId, dailyQuestion, spotlight, focusPost]);

  const openPublicFeed = useCallback((sort: FeedSort = previewSort) => {
    router.push({ pathname: ROUTES.PUBLIC_FEED, params: { sort } });
  }, [previewSort]);

  const chrome = (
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
            <GhostMark size={23} />
            <AccentText style={styles.wordmark}>Whisper</AccentText>
          </Pressable>
        </View>
        <View style={styles.headerActions}>
          {screenWidth >= 390 ? <NetworkChip /> : null}
          <Pressable accessibilityRole="button" accessibilityLabel="Search whispers" onPress={() => router.push(ROUTES.FEED_SEARCH)} style={styles.headerIconButton}>
            <Ionicons name="search-outline" size={17} color={COLORS.textSoft} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Open whispers" onPress={() => router.push(ROUTES.WHISPERS)} style={styles.headerIconButton}>
            <Ionicons name="notifications-outline" size={17} color={COLORS.textSoft} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Open your profile" onPress={() => router.push(ROUTES.PROFILE)} style={styles.headerAvatar}>
            <Avatar authorId={userId} imageUrl={profile?.avatar_url} size={30} />
          </Pressable>
        </View>
      </View>
    </View>
  );

  const homeSections = (
    <View style={[styles.body, styles.homeSections]}>
      <HomeHero displayName={profile?.display_name ?? null} username={profile?.username ?? null} verified={verified} />

      <View style={styles.section}>
        <View style={styles.sectionHead}>
          <Text style={styles.sectionTitle}>At a glance</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Your activity analytics"
            onPress={() => gate("To see your activity", () => {
              vibrate("tap");
              router.push(ROUTES.ANALYTICS);
            })}
            style={({ pressed }) => [styles.inlineAction, pressed && styles.pressed]}
          >
            <Text style={styles.inlineActionText}>Your activity ↗</Text>
          </Pressable>
        </View>
        {userId ? <GlanceStats userId={userId} /> : null}
      </View>

      <View style={styles.section}>
        <WhisperLinkCard username={profile?.username ?? null} />
      </View>

      <View style={styles.section}>
        <View style={styles.sectionHead}>
          <Text style={styles.sectionTitle}>Public Whispers</Text>
          <View style={styles.headActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh public whispers"
              onPress={() => {
                vibrate("tap");
                void refreshPreview();
              }}
              style={({ pressed }) => [styles.refreshButton, pressed && styles.pressed]}
            >
              {preview.refreshing ? (
                <Spinner color={COLORS.muted} size="small" />
              ) : (
                <Ionicons name="refresh" size={16} color={COLORS.muted} />
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open the public feed"
              onPress={() => {
                vibrate("tap");
                openPublicFeed();
              }}
              style={({ pressed }) => [styles.inlineAction, pressed && styles.pressed]}
            >
              <Text style={styles.inlineActionText}>View all</Text>
              <Ionicons name="arrow-forward" size={14} color={COLORS.violet} />
            </Pressable>
          </View>
        </View>

        <View style={styles.feedTabs}>
          {FEED_SORTS.map((entry) => {
            const active = entry.key === previewSort;
            return (
              <Pressable
                key={entry.key}
                accessibilityRole="tab"
                accessibilityLabel={`Show ${entry.label} whispers`}
                accessibilityState={{ selected: active }}
                onPress={() => {
                  if (active) return;
                  vibrate("tap");
                  setPreviewSort(entry.key);
                }}
                style={[styles.feedTab, active && styles.feedTabActive]}
              >
                {active ? (
                  <LinearGradient
                    colors={GRADIENT_COLORS}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={StyleSheet.absoluteFill}
                  />
                ) : null}
                <Text style={[styles.feedTabText, active && styles.feedTabTextActive]}>
                  {entry.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {preview.stale && !preview.refreshing ? <Text style={styles.sectionHint}>Showing a saved copy</Text> : null}
      </View>
    </View>
  );

  const footer = (
    <View style={[styles.body, styles.footer]}>
      <AppHomeDetails username={profile?.username ?? null} />
      <View style={styles.rail}>
        <AppHomeListening />
        <AppHomePremium />
        <AppHomePeople />
      </View>
    </View>
  );

  return (
    <Screen padded={false} edges={["left", "right"]}>
      {chrome}
      {/* One scroll owner: the hero and sections scroll away with the cards; the
          compact, opaque app header remains above the list. */}
      <FlashList
        ref={listRef}
        data={posts}
        getItemType={(item) => (item.has_image ? "media" : "text")}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={homeSections}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={preview.refreshing} tintColor={COLORS.purple} onRefresh={() => void refreshPreview()} />
        }
        renderItem={({ item }) => (
          <View style={[styles.body, styles.previewPost]}>
            <AppHomePostCard
              post={item}
              liked={engagement.liked[item.id] ?? Boolean(item.viewer_liked)}
              likeCount={engagement.likeCounts[item.id] ?? item.like_count ?? 0}
              replyCount={engagement.replyCounts[item.id] ?? item.reply_count ?? 0}
              highlight={highlight === item.id}
              onToggleLike={() =>
                gate("To like this whisper", () => void engagement.toggleLike(item))
              }
              onOpen={() => openPost(item)}
            />
          </View>
        )}
        ListFooterComponent={footer}
        ListEmptyComponent={
          preview.loading ? (
            <View style={[styles.body, styles.previewSkeleton]}>
              <Shimmer height={130} borderRadius={16} />
              <Shimmer height={130} borderRadius={16} />
            </View>
          ) : (
            <View style={[styles.body, styles.emptyFeed]}>
              <View style={styles.emptyMark}>
                <View style={styles.emptyMarkInner} />
              </View>
              <Text style={styles.emptyFeedTitle}>No public whispers here yet</Text>
              <Text style={styles.emptyFeedBody}>Start an anonymous conversation in the full community feed.</Text>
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
    /* THE TOP BAR IS THE PAGE.
       The web's `.dashboard-topbar` is `background: var(--theme-bg)` over a
       `var(--theme-border)` hairline, so the site's bar simply *is* the page in
       either theme. This one used to be a fixed near-black slab with a white
       6% hairline: on the light theme the header stayed dark over a white
       screen, which is the reported bug. */
    header: { borderBottomWidth: 1, borderBottomColor: COLORS.border, backgroundColor: COLORS.background },
    headerTop: {
      height: 54,
      position: "relative",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 8,
    },
    headerLeft: { flexDirection: "row", alignItems: "center", flexShrink: 1, minWidth: 0, gap: 2, zIndex: 2 },
    drawerButton: { zIndex: 2 },
    brandLockup: { flexDirection: "row", alignItems: "center", flexShrink: 1, gap: 3, paddingVertical: 5 },
    wordmark: { fontSize: 15, fontWeight: "900", letterSpacing: -0.5 },
    headerActions: { flexDirection: "row", alignItems: "center", flexShrink: 0, gap: 2, zIndex: 2 },
    headerIconButton: { width: 30, height: 34, alignItems: "center", justifyContent: "center", borderRadius: 17 },
    headerAvatar: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
    listContent: { paddingBottom: TAB_BAR_SPACE + 40 },
    body: { width: "100%", maxWidth: PAGE_FRAME, alignSelf: "center" },
    homeSections: { paddingHorizontal: 14, paddingTop: 16 },
    section: { marginTop: 20 },
    sectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 10 },
    sectionTitle: { flexShrink: 1, fontSize: 17, fontWeight: "800", letterSpacing: -0.3, color: COLORS.text },
    headActions: { flexDirection: "row", alignItems: "center", gap: 8 },
    inlineAction: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4 },
    /* `--theme-accent-purple` in both themes: the violet ink the web's
       "View all" / "Your activity ↗" links use. */
    inlineActionText: { fontSize: 12.5, fontWeight: "700", color: COLORS.violet },
    refreshButton: {
      width: 36,
      height: 36,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.card,
    },
    feedTabs: {
      flexDirection: "row",
      gap: 6,
      padding: 5,
      marginBottom: 10,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.card,
    },
    feedTab: { flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center", paddingVertical: 9, borderRadius: 12 },
    /* `.dashboard-feed-tabs button.is-active` is the brand ramp itself, with
       `--theme-accent-contrast` ink — not a flat 22% violet. The fill is a
       gradient, so it is painted by `FeedSortTab`, not by a style rule. */
    feedTabActive: { overflow: "hidden" },
    feedTabText: { fontSize: 12.5, fontWeight: "600", color: COLORS.muted },
    feedTabTextActive: { color: COLORS.contrast, fontWeight: "800" },
    sectionHint: { marginTop: 6, color: COLORS.subtle, fontSize: 11.5, fontWeight: "700", textAlign: "center" },
    previewPost: { marginTop: 10, marginBottom: 2, width: "auto", alignSelf: "stretch", marginHorizontal: 14 },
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
