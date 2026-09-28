import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { BlurView } from "expo-blur";
import { router, useFocusEffect } from "expo-router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FeedCard } from "@/components/feed/FeedCard";
import { FeedDrawerButton } from "@/components/feed/FeedDrawerButton";
import { GlanceStats, HomeHero, StreakChip, WhisperLinkCard } from "@/components/home";
import { GhostMark } from "@/components/Logo";
import { NetworkChip } from "@/components/NetworkChip";
import { Screen } from "@/components/Screen";
import { Spinner } from "@/components/Spinner";
import { Shimmer } from "@/components/ui/Shimmer";
import { BLUR_METHOD } from "@/lib/blur";
import { refreshBadges } from "@/lib/badges";
import { fetchWallet } from "@/lib/coins";
import { apiBase, fetchFeedPage } from "@/lib/feed";
import { openFeedDrawer } from "@/lib/feedDrawerStore";
import { dailyQuestionFor } from "@/lib/games";
import { vibrate } from "@/lib/haptics";
import { useCachedResource } from "@/lib/offlineCache";
import { useReconnect } from "@/lib/net";
import { fetchProfile } from "@/lib/profile";
import { useSession } from "@/lib/session";
import { useStyles, COLORS, GLASS, TAB_BAR_SPACE, RADIUS } from "@/lib/theme";
import type { FeedPost, Profile } from "@/lib/types";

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

const PREVIEW_COUNT = 4;
const PAGE_FRAME = 390;

export default function Home() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { userId } = useSession();

  const dailyQuestion = useMemo(() => dailyQuestionFor(new Date()), []);
  const [balance, setBalance] = useState<number | null>(null);

  /* The profile, cache-first. `HomeHero` needs a display name and username, and
     on a cold offline launch there is nothing to fetch — the cached row is the
     difference between "Hi, friend" and the user's actual name. */
  const [profile, setProfile] = useState<Profile | null>(null);
  useEffect(() => {
    if (!userId) {
      setProfile(null);
      return;
    }
    let alive = true;
    void fetchProfile(userId).then((row) => {
      if (alive) setProfile(row);
    });
    return () => {
      alive = false;
    };
  }, [userId]);

  /* The public-feed preview: four roots, newest first. Keyed separately from
     the full feed page so opening the preview never invalidates the timeline's
     own page cache (different query, different key). */
  const preview = useCachedResource<FeedPost[]>({
    key: userId ? `home-preview:${userId}` : null,
    enabled: Boolean(userId),
    load: async () => {
      const page = await fetchFeedPage({ sort: "for_you", topic: null, search: "" }, 0, PREVIEW_COUNT * 2);
      return page.rows.filter((row) => !row.parent_post_id).slice(0, PREVIEW_COUNT);
    },
  });

  const refreshPreview = preview.refresh;

  /* The feed is 24-hour and changes constantly, so a reminder to re-read it
     belongs on the network transition rather than on a poll. */
  useReconnect(
    useCallback(() => {
      refreshPreview();
    }, [refreshPreview])
  );

  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      void fetchWallet(userId).then((wallet) => setBalance(wallet?.balance ?? 0));
      void refreshBadges(userId);
    }, [userId])
  );

  const posts = preview.data ?? [];

  const openDrawer = useCallback(() => {
    openFeedDrawer({
      userId,
      question: dailyQuestion,
      spotlight: null,
      onOpenPost: (post) => router.push({ pathname: "/whisper-detail", params: { postId: post.id } }),
    });
  }, [dailyQuestion, userId]);

  const openPost = useCallback((post: FeedPost) => {
    router.push({ pathname: "/whisper-detail", params: { postId: post.id } });
  }, []);

  const chrome = (
    <BlurView
      intensity={80}
      tint={GLASS.tint}
      experimentalBlurMethod={BLUR_METHOD}
      style={[styles.header, { paddingTop: insets.top }]}
    >
      <View style={styles.headerTop}>
        <FeedDrawerButton userId={userId} hasDiscovery={false} onPress={openDrawer} style={styles.drawerButton} />
        <View pointerEvents="none" style={styles.headerMark}>
          <GhostMark size={26} />
        </View>
        <View style={styles.headerActions}>
          <NetworkChip />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open the public feed"
            onPress={() => {
              vibrate("tap");
              router.push("/public-feed");
            }}
            style={({ pressed }) => [styles.searchControl, pressed && { opacity: 0.82, transform: [{ scale: 0.94 }] }]}
          >
            <Ionicons name="compass-outline" size={15} color={COLORS.textSoft} />
            <Text allowFontScaling={false} style={styles.searchLabel}>
              Feed
            </Text>
          </Pressable>
        </View>
      </View>
    </BlurView>
  );

  const homeSections = (
    <View style={[styles.body, styles.homeSections]}>
      <HomeHero displayName={profile?.display_name ?? null} username={profile?.username ?? null} />
      <StreakChip />
      <View style={styles.sectionHead}>
        <Text style={styles.sectionHeading}>At a glance</Text>
      </View>
      {userId ? <GlanceStats userId={userId} /> : null}
      <WhisperLinkCard username={profile?.username ?? null} />
      <View style={styles.sectionHead}>
        <Text style={styles.sectionHeading}>Public feed</Text>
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
        accessibilityLabel="Open the public feed"
        onPress={() => {
          vibrate("tap");
          router.push("/public-feed");
        }}
        style={({ pressed }) => [styles.viewAll, pressed && styles.pressed]}
      >
        <Text style={styles.viewAllText}>Open the public feed</Text>
        <Ionicons name="arrow-forward" size={14} color={COLORS.purple} />
      </Pressable>
      {balance !== null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open the coin store"
          onPress={() => {
            vibrate("tap");
            router.push("/coins");
          }}
          style={({ pressed }) => [styles.walletChip, pressed && styles.pressed]}
        >
          <Ionicons name="diamond-outline" size={13} color={COLORS.purple} />
          <Text style={styles.walletText}>{balance} coins</Text>
        </Pressable>
      ) : null}
      <Text style={styles.footnote}>
        Whispers disappear after 24 hours. {apiBase().replace(/^https?:\/\//, "")}
      </Text>
    </View>
  );

  return (
    <Screen padded={false} edges={["left", "right"]}>
      {/* ONE LIST.
          The home sections are the list header, the preview rows are the list,
          the "open the public feed" button is the footer. A second nested list
          for the sections would give the screen two scroll owners and two
          virtualization contexts for no benefit — and it is the shape that
          produced the earlier "scroll fights itself" reports. */}
      <FlatList
        data={posts}
        keyExtractor={(item) => item.id}
        stickyHeaderIndices={[0]}
        ListHeaderComponent={
          <View style={styles.stickyHeader}>
            {chrome}
            {homeSections}
          </View>
        }
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={preview.refreshing}
            tintColor={COLORS.purple}
            onRefresh={() => {
              void preview.refresh();
              if (userId) void fetchWallet(userId).then((wallet) => setBalance(wallet?.balance ?? 0));
            }}
          />
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open whisper"
            onPress={() => openPost(item)}
            style={styles.body}
          >
            {/* `readOnlyActions`: this is a preview of the feed, exactly as the
                web dashboard's `PublicFeedPreview` is — tapping goes through to
                the post rather than running the timeline's controls twice. */}
            <FeedCard
              post={item}
              myId={userId ?? ""}
              liked={false}
              likeCount={item.like_count ?? 0}
              replyCount={item.reply_count ?? 0}
              repostCount={0}
              isRoot
              readOnlyActions
              onOpenThreadScreen={() => openPost(item)}
              onOpenThread={() => openPost(item)}
              onOpenMenu={() => openPost(item)}
            />
          </Pressable>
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

const makeStyles = () => StyleSheet.create({
  stickyHeader: { backgroundColor: COLORS.background },
  header: { borderBottomWidth: 0, backgroundColor: GLASS.header.bg },
  headerTop: {
    height: 54,
    position: "relative",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
  },
  drawerButton: { zIndex: 2 },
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
  searchControl: {
    height: 32,
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 12,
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
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 6,
  },
  sectionHeading: { color: COLORS.text, fontSize: 19, fontWeight: "900" },
  sectionHint: { color: COLORS.subtle, fontSize: 11.5, fontWeight: "700" },
  previewSkeleton: { paddingHorizontal: 16, paddingTop: 12, gap: 12 },
  emptyPreview: { paddingHorizontal: 16, paddingVertical: 28, alignItems: "center" },
  emptyPreviewTitle: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
  emptyPreviewBody: { color: COLORS.muted, fontSize: 13, textAlign: "center", marginTop: 6, lineHeight: 19 },
  footer: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 24, alignItems: "center", gap: 10 },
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
  pressed: { opacity: 0.82, transform: [{ scale: 0.97 }] },
  footnote: { color: COLORS.subtle, fontSize: 11, fontWeight: "600", textAlign: "center" },
});
