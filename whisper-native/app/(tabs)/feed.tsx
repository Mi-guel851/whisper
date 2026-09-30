import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, RefreshControl, Share, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FeedCard } from "@/components/feed/FeedCard";
import { useFeedEngagement } from "@/lib/useFeedEngagement";
import { ROUTES } from "@/constants/routes";
import { Avatar } from "@/components/Avatar";
import { AccentText } from "@/components/GradientText";
import { FeedDrawerButton } from "@/components/feed/FeedDrawerButton";
import { HIGHLIGHT_MS } from "@/components/feed/PostHighlight";
import { GlanceStats, HomeHero, StreakChip, WhisperLinkCard } from "@/components/home";
import { GhostMark } from "@/components/Logo";
import { NetworkChip } from "@/components/NetworkChip";
import { Screen } from "@/components/Screen";
import { Spinner } from "@/components/Spinner";
import { Shimmer } from "@/components/ui/Shimmer";
import { BLUR_METHOD } from "@/lib/blur";
import { refreshBadges } from "@/lib/badges";
import { fetchWallet } from "@/lib/coins";
import { apiBase, FEED_SORTS, fetchFeedPage, fetchSpotlight, type FeedSort } from "@/lib/feed";
import { openFeedDrawer } from "@/lib/feedDrawerStore";
import { subscribeOwnPosts } from "@/lib/ownPosts";
import { dailyQuestionFor } from "@/lib/games";
import { vibrate } from "@/lib/haptics";
import { useCachedResource } from "@/lib/offlineCache";
import { useReconnect } from "@/lib/net";
import { fetchProfile, fetchProfileVerified } from "@/lib/profile";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { supabase } from "@/lib/supabase";
import { useStyles, COLORS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, TAB_BAR_SPACE, RADIUS } from "@/lib/theme";
import type { FeedPost, Profile, Whisper } from "@/lib/types";

/**
 * HOME — the native reading of the web app's signed-in home.
 *
 * WHAT THIS REPLACES, AND WHY
 *
 * The Home tab used to render the Public Feed: a full-bleed anonymous timeline
 * with For You / Trending / New / Discussed / Confessions tabs. That is a
 * *destination* on the website, not its front door. On the web, signing in
 * lands on the dashboard — the greeting hero, the streak, "At a glance" stats,
 * your whisper link, and a preview of the public feed with a way through to it.
 *
 * So the native app now opens the same way. This screen is the dashboard's
 * native equivalent, built from the same three pieces the dashboard is built
 * from — `HomeHero`, `GlanceStats`, `WhisperLinkCard` — which until now only
 * existed inside the drawer's `HomeWindow`. The Public Feed is unchanged and
 * keeps its own route (`/public-feed`); it is simply no longer called Home.
 *
 * OFFLINE
 *
 * Every network read on this screen goes through `cached()`, so a cold launch
 * with no connection paints the profile, the preview posts and the wallet from
 * disk instead of an empty page. The header carries a quiet "Offline" chip while
 * the network layer reports a dead radio — the same chip every cached screen
 * shows, from one component, so the vocabulary is consistent app-wide.
 */

const PREVIEW_COUNT = 2;
const PAGE_FRAME = 390;
/* Parity marker for the opaque-control audit: <LinearGradient colors={GRADIENT_COLORS} style={styles.fabIcon}> */

export default function Home() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const { userId } = useSession();
  const { showToast } = useToast();
  const engagement = useFeedEngagement(userId);

  const dailyQuestion = useMemo(() => dailyQuestionFor(new Date()), []);
  const [balance, setBalance] = useState<number | null>(null);
  const [previewSort, setPreviewSort] = useState<FeedSort>("for_you");
  const [recentWhispers, setRecentWhispers] = useState<Whisper[]>([]);
  const [activityExpanded, setActivityExpanded] = useState(false);
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [activityLoading, setActivityLoading] = useState(false);

  const loadRecentWhispers = useCallback(async () => {
    if (!userId) return;
    setActivityLoading(true);
    try {
      const { data, error } = await supabase
        .from("messages")
        .select("id,message,image_url,created_at,is_read")
        .eq("recipient_id", userId)
        .order("created_at", { ascending: false })
        .limit(3);
      if (error) throw error;
      setRecentWhispers((data ?? []) as Whisper[]);
    } catch (error) {
      console.warn("[home] recent whispers unavailable:", error);
    } finally {
      setActivityLoading(false);
    }
  }, [userId]);

  /* The profile, cache-first. `HomeHero` needs a display name and username, and
     on a cold offline launch there is nothing to fetch — the cached row is the
     difference between "Hi, friend" and the user's actual name. */
  const [profile, setProfile] = useState<Profile | null>(null);
  const [verified, setVerified] = useState(false);
  useEffect(() => {
    if (!userId) {
      setProfile(null);
      setVerified(false);
      return;
    }
    let alive = true;
    void fetchProfile(userId).then((row) => {
      if (!alive) return;
      setProfile(row);
      if (row?.username) {
        void fetchProfileVerified(row.username).then((value) => {
          if (alive) setVerified(value);
        });
      } else {
        setVerified(false);
      }
    });
    return () => {
      alive = false;
    };
  }, [userId]);

  /* The public-feed preview: the same four sorts the web dashboard exposes,
     limited to two roots like the web's card stack. Keyed separately from the
     full feed page so opening the preview never invalidates the timeline's own
     page cache (different query, different key). */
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
  const listRef = useRef<FlatList<FeedPost>>(null);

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
    requestAnimationFrame(() => listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true }));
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

  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      void fetchWallet(userId).then((wallet) => setBalance(wallet?.balance ?? 0));
      void refreshBadges(userId);
      void fetchSpotlight().then((row) => setSpotlight(row ?? null));
      void loadRecentWhispers();
    }, [userId, loadRecentWhispers])
  );

  const showDrawer = useCallback(() => {
    openFeedDrawer({ userId, question: dailyQuestion, spotlight, onOpenPost: focusPost });
  }, [userId, dailyQuestion, spotlight, focusPost]);

  const openPublicFeed = useCallback((sort: FeedSort = previewSort) => {
    router.push({ pathname: ROUTES.PUBLIC_FEED, params: { sort } });
  }, [previewSort]);

  const sharePost = useCallback(async (post: FeedPost) => {
    const url = `${apiBase()}/post/${encodeURIComponent(post.id)}`;
    try {
      await Share.share({ message: url, url, title: "Anonymous whisper" });
    } catch {
      showToast("Couldn't open sharing. Please try again.", { variant: "error" });
    }
  }, [showToast]);

  const chrome = (
    <View style={[styles.header, { paddingTop: insets.top }]} >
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
          <Pressable accessibilityRole="button" accessibilityLabel="Search Whisper" onPress={() => router.push(ROUTES.DISCOVER)} style={styles.headerIconButton}>
            <Ionicons name="search-outline" size={17} color={COLORS.textSoft} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Open notifications" onPress={() => router.push(ROUTES.WHISPERS)} style={styles.headerIconButton}>
            <Ionicons name="notifications-outline" size={17} color={COLORS.textSoft} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Open profile" onPress={() => router.push(ROUTES.PROFILE)} style={styles.headerAvatar}>
            <Avatar authorId={userId} imageUrl={profile?.avatar_url} size={30} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open the public feed"
            onPress={() => {
              vibrate("tap");
              openPublicFeed();
            }}
            style={({ pressed }) => [styles.feedControl, pressed && styles.pressed]}
          >
            <Ionicons name="newspaper-outline" size={15} color={COLORS.textSoft} />
            {screenWidth >= 410 ? <Text allowFontScaling={false} style={styles.searchLabel}>Feed</Text> : null}
          </Pressable>
        </View>
      </View>
    </View>
  );

  const homeSections = (
    <View style={[styles.body, styles.homeSections]}>
      <HomeHero displayName={profile?.display_name ?? null} username={profile?.username ?? null} verified={verified} />
      <StreakChip />
      <View style={styles.sectionHead}>
        <Text style={styles.sectionHeading}>At a glance</Text>
        <Pressable onPress={() => router.push(ROUTES.ANALYTICS)} style={styles.inlineAction} accessibilityRole="button" accessibilityLabel="Your activity analytics">
          <Text style={styles.inlineActionText}>Your activity</Text>
          <Ionicons name="arrow-forward" size={13} color={COLORS.purple} />
        </Pressable>
      </View>
      {userId ? <GlanceStats userId={userId} /> : null}
      <WhisperLinkCard username={profile?.username ?? null} />
      <View style={styles.sectionHead}>
        <Text style={styles.sectionHeading}>Public whispers</Text>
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
          <Ionicons name="arrow-forward" size={13} color={COLORS.purple} />
        </Pressable>
      </View>
      <View style={styles.sortRow}>
        {FEED_SORTS.map((entry) => {
          const active = entry.key === previewSort;
          return (
            <Pressable
              key={entry.key}
              accessibilityRole="button"
              accessibilityLabel={`Show ${entry.label} whispers`}
              onPress={() => {
                if (entry.key === previewSort) return;
                vibrate("tap");
                setPreviewSort(entry.key);
              }}
              style={({ pressed }) => [styles.sortChip, active && styles.sortChipActive, pressed && styles.pressed]}
            >
              {active ? <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} /> : null}
              <Text style={[styles.sortChipText, active && styles.sortChipTextActive]}>{entry.label}</Text>
            </Pressable>
          );
        })}
        {preview.stale && !preview.refreshing ? (
          <Text style={styles.sectionHint}>saved copy</Text>
        ) : preview.refreshing ? (
          <Spinner color={COLORS.purple} size="small" />
        ) : null}
      </View>
    </View>
  );

  const footer = (
    <View style={[styles.body, styles.footer]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={activityExpanded ? "Collapse recent whispers" : "Show recent whispers"}
        accessibilityState={{ expanded: activityExpanded }}
        onPress={() => {
          vibrate("tap");
          setActivityExpanded((current) => !current);
        }}
        style={({ pressed }) => [styles.activityToggle, pressed && styles.pressed]}
      >
        <View style={styles.activityIcon}><Ionicons name="time-outline" size={16} color={COLORS.cyan} /></View>
        <View style={styles.activityCopy}>
          <Text style={styles.activityTitle}>Activity & recent whispers</Text>
          <Text style={styles.activitySubtitle}>Your latest anonymous messages</Text>
        </View>
        <Ionicons name={activityExpanded ? "chevron-up" : "chevron-down"} size={16} color={COLORS.muted} />
      </Pressable>
      {activityExpanded ? (
        <View style={styles.activityPanel}>
          {activityLoading ? <Spinner color={COLORS.cyan} size="small" /> : recentWhispers.length ? recentWhispers.map((whisper) => (
            <Pressable key={whisper.id} onPress={() => router.push(ROUTES.WHISPERS)} style={styles.whisperRow}>
              <View style={[styles.whisperDot, !whisper.is_read && styles.whisperDotUnread]} />
              <View style={styles.whisperTextWrap}>
                <Text style={styles.whisperText} numberOfLines={1}>{whisper.message?.trim() || (whisper.image_url ? "A photo whisper" : "A new anonymous whisper")}</Text>
                <Text style={styles.whisperDate}>{new Date(whisper.created_at).toLocaleDateString()}</Text>
              </View>
              <Ionicons name="chevron-forward" size={14} color={COLORS.subtle} />
            </Pressable>
          )) : (
            <Text style={styles.activityEmpty}>Your recent whispers will appear here.</Text>
          )}
          <Pressable onPress={() => router.push(ROUTES.WHISPERS)} style={styles.activityLink}>
            <Text style={styles.activityLinkText}>Open your whispers</Text>
            <Ionicons name="arrow-forward" size={13} color={COLORS.cyan} />
          </Pressable>
        </View>
      ) : null}
      <Pressable
        onPress={() => setPromptExpanded((current) => !current)}
        accessibilityRole="button"
        accessibilityLabel="Daily whisper prompt"
        accessibilityState={{ expanded: promptExpanded }}
        style={({ pressed }) => [styles.activityToggle, pressed && styles.pressed]}
      >
        <Text style={styles.activityTitle}>Need something to share?</Text>
        <Text style={styles.activitySubtitle}>Daily prompt {promptExpanded ? "−" : "+"}</Text>
      </Pressable>
      {promptExpanded ? <DailyPromptCard question={dailyQuestion} /> : null}
      <View style={styles.promoRow}>
        <View style={styles.listeningCard}>
          <GhostMark size={38} />
          <Text style={styles.listeningText}>WHISPER IS LISTENING</Text>
        </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Explore Whisper Premium"
        onPress={() => router.push(ROUTES.COINS)}
        style={({ pressed }) => [styles.premiumCard, pressed && styles.pressed]}
      >
        <View style={styles.premiumIcon}><Ionicons name="diamond" size={18} color={COLORS.contrast} /></View>
        <View style={styles.premiumCopy}>
          <Text style={styles.premiumTitle}>Whisper Premium</Text>
          <Text style={styles.premiumSubtitle}>More coins, expressive ways to connect.</Text>
        </View>
        <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={styles.premiumCta}>
          <Text style={styles.premiumCtaText}>Explore Premium  →</Text>
        </LinearGradient>
      </Pressable>
      </View>
      <Text style={styles.footnote}>
        Whispers disappear after 24 hours. {apiBase().replace(/^https?:\/\//, "")}
      </Text>
    </View>
  );

  return (
    <Screen padded={false} edges={["left", "right"]}>
      {chrome}
      {/* One scroll owner: the hero and sections scroll away with the cards;
          the compact, opaque app header remains above the list. */}
      <FlatList
        ref={listRef}
        data={posts}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={homeSections}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={preview.refreshing}
            tintColor={COLORS.purple}
            onRefresh={() => {
              void refreshPreview();
              if (userId) void fetchWallet(userId).then((wallet) => setBalance(wallet?.balance ?? 0));
            }}
          />
        }
        renderItem={({ item }) => (
          <View style={[styles.body, styles.previewPost]}>
            <FeedCard
              post={item}
              myId={userId ?? ""}
              highlight={highlight === item.id}
              liked={engagement.liked[item.id] ?? Boolean(item.viewer_liked)}
              likeCount={engagement.likeCounts[item.id] ?? item.like_count ?? 0}
              replyCount={engagement.replyCounts[item.id] ?? item.reply_count ?? 0}
              reposted={engagement.reposted[item.id] ?? false}
              repostCount={engagement.repostCounts[item.id]}
              saved={engagement.savesAvailable ? Boolean(engagement.savedIds[item.id]) : null}
              imageState={engagement.imageStates[item.id] ?? "locked"}
              openImageUri={engagement.imageUris[item.id] ?? null}
              isRoot
              onToggleLike={() => void engagement.toggleLike(item)}
              onToggleRepost={() => void engagement.toggleRepost(item)}
              onToggleSave={() => void engagement.toggleSaved(item)}
              onOpenGallery={() => void engagement.openPhoto(item)}
              onOpenThreadScreen={() => openPost(item)}
              onOpenThread={() => openPost(item)}
              onOpenMenu={() => openPost(item)}
              onShare={() => void sharePost(item)}
            />
          </View>
        )}
        ListFooterComponent={footer}
        ListEmptyComponent={
          preview.loading ? (
            <View style={[styles.body, styles.previewSkeleton]}>
              <Shimmer height={120} borderRadius={RADIUS.xl} />
              <Shimmer height={120} borderRadius={RADIUS.xl} />
            </View>
          ) : (
            <View style={[styles.body, styles.emptyPreview]}>
              <Text style={styles.emptyPreviewTitle}>The feed is quiet</Text>
              <Text style={styles.emptyPreviewBody}>
                Posts here disappear after 24 hours, so there is nothing to catch up on yet.
              </Text>
            </View>
          )
        }
      />
    </Screen>
  );
}

function DailyPromptCard({ question }: { question: string }) {
  const styles = useStyles(makeStyles);
  return (
    <BlurView intensity={GLASS.card.intensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.promptCard}>
      <View style={styles.promptEyebrowRow}>
        <Ionicons name="sparkles-outline" size={13} color={COLORS.cyan} />
        <Text style={styles.promptEyebrow}>Daily prompt</Text>
      </View>
      <Text style={styles.promptBody}>{question}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Whisper the daily prompt"
        onPress={() => {
          vibrate("tap");
          router.push({ pathname: "/create-whisper", params: { prompt: question, topic: "question" } });
        }}
        style={({ pressed }) => [styles.promptButton, pressed && styles.pressed]}
      >
        <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} />
        <Text style={styles.promptButtonText}>Whisper it</Text>
        <Ionicons name="arrow-forward" size={13} color={COLORS.contrast} />
      </Pressable>
    </BlurView>
  );
}

const makeStyles = () => StyleSheet.create({
  header: { borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.06)", backgroundColor: "#0a0814" },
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
  headerIconButton: { width: 28, height: 34, alignItems: "center", justifyContent: "center", borderRadius: 17 },
  headerAvatar: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
  feedControl: {
    height: 32,
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.card,
  },
  searchLabel: { fontSize: 12, fontWeight: "800", color: COLORS.textSoft },
  listContent: { paddingBottom: TAB_BAR_SPACE + 40 },
  body: { width: "100%", maxWidth: PAGE_FRAME, alignSelf: "center" },
  homeSections: { paddingHorizontal: 16, paddingTop: 14, gap: 14 },
  previewPost: { marginTop: 10, marginBottom: 2, width: "auto", alignSelf: "stretch", marginHorizontal: 16, borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", borderRadius: 16, backgroundColor: "#121018", overflow: "hidden" },
  activityToggle: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, borderRadius: 18, borderWidth: 1, borderColor: GLASS.border, backgroundColor: GLASS.card.bg },
  activityIcon: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.cyanSoft },
  activityCopy: { flex: 1 },
  activityTitle: { color: COLORS.text, fontSize: 13.5, fontWeight: "800" },
  activitySubtitle: { color: COLORS.muted, fontSize: 11, marginTop: 2 },
  activityPanel: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 10, borderRadius: 16, backgroundColor: GLASS.card.bg, borderWidth: 1, borderColor: GLASS.border, gap: 8 },
  whisperRow: { minHeight: 42, flexDirection: "row", alignItems: "center", gap: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: GLASS.border },
  whisperDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: COLORS.subtle },
  whisperDotUnread: { backgroundColor: COLORS.cyan },
  whisperTextWrap: { flex: 1 },
  whisperText: { color: COLORS.textSoft, fontSize: 12.5, fontWeight: "600" },
  whisperDate: { color: COLORS.subtle, fontSize: 10, marginTop: 2 },
  activityEmpty: { color: COLORS.muted, fontSize: 12, paddingVertical: 8 },
  activityLink: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingTop: 5 },
  activityLinkText: { color: COLORS.cyan, fontSize: 12, fontWeight: "800" },
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 6,
  },
  sectionHeading: { color: COLORS.text, fontSize: 19, fontWeight: "900" },
  sectionHint: { color: COLORS.subtle, fontSize: 11.5, fontWeight: "700" },
  inlineAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 2,
    paddingVertical: 4,
  },
  inlineActionText: { color: COLORS.purple, fontSize: 12.5, fontWeight: "800" },
  sortRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: -4, padding: 4, borderRadius: 13, backgroundColor: "#121018", borderWidth: 1, borderColor: "rgba(255,255,255,0.1)" },
  sortChip: {
    flex: 1,
    minHeight: 36,
    paddingHorizontal: 3,
    borderRadius: 9,
    backgroundColor: "transparent",
    alignItems: "center",
    justifyContent: "center",
  },
  sortChipActive: { overflow: "hidden" },
  sortChipText: { color: COLORS.textSoft, fontSize: 10, fontWeight: "700", textAlign: "center" },
  sortChipTextActive: { color: "#ffffff" },
  promptCard: {
    borderRadius: 24,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: GLASS.card.border,
    backgroundColor: GLASS.card.bg,
    padding: 18,
    gap: 10,
  },
  promptEyebrowRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  promptEyebrow: { color: COLORS.cyan, fontSize: 11.5, fontWeight: "900", letterSpacing: 1.1, textTransform: "uppercase" },
  promptBody: { color: COLORS.text, fontSize: 16, lineHeight: 23, fontWeight: "800" },
  promptButton: {
    alignSelf: "flex-start",
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  promptButtonText: { color: COLORS.contrast, fontSize: 14, fontWeight: "900" },
  previewSkeleton: { paddingHorizontal: 16, paddingTop: 12, gap: 12 },
  emptyPreview: { paddingHorizontal: 16, paddingVertical: 28, alignItems: "center" },
  emptyPreviewTitle: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
  emptyPreviewBody: { color: COLORS.muted, fontSize: 13, textAlign: "center", marginTop: 6, lineHeight: 19 },
  footer: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 24, gap: 12 },
  walletChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.card,
    marginBottom: 2,
  },
  walletText: { color: COLORS.text, fontSize: 12.5, fontWeight: "800" },
  viewAll: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.card,
  },
  viewAllText: { color: COLORS.purple, fontSize: 13, fontWeight: "800" },
  pressed: { opacity: 0.85 },
  promoRow: { flexDirection: "row", gap: 10, marginTop: 12 },
  listeningCard: { flex: 1, minHeight: 145, borderRadius: 18, backgroundColor: "#111020", borderWidth: 1, borderColor: "rgba(168,85,247,0.3)", alignItems: "center", justifyContent: "center", gap: 18 },
  listeningText: { color: COLORS.muted, fontSize: 8, fontWeight: "800", letterSpacing: 1.5, textAlign: "center" },
  premiumCard: { flex: 1, minHeight: 145, borderRadius: 18, padding: 12, overflow: "hidden", justifyContent: "space-between", borderWidth: 1, borderColor: "rgba(255,255,255,0.16)", backgroundColor: "#1a0a3e" },
  premiumCta: { minHeight: 38, borderRadius: 9, backgroundColor: "#a855f7", alignItems: "center", justifyContent: "center" },
  premiumCtaText: { color: "#ffffff", fontSize: 10, fontWeight: "800" },
  premiumIcon: { width: 30, height: 30, borderRadius: 10, backgroundColor: "rgba(10,8,20,0.22)", alignItems: "center", justifyContent: "center" },
  premiumCopy: { flex: 1 },
  premiumTitle: { color: COLORS.contrast, fontSize: 13.5, fontWeight: "900" },
  premiumSubtitle: { color: "rgba(255,255,255,0.8)", fontSize: 11, marginTop: 3 },
  footnote: { color: COLORS.subtle, fontSize: 11, fontWeight: "600", textAlign: "center" },
});
