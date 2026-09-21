import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Share,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import Animated, { FadeInDown, FadeIn, FadeOut } from "react-native-reanimated";

import * as Clipboard from "expo-clipboard";

import { FeedCard, TopicChip } from "@/components/feed/FeedCard";
import { HomeHero, GlanceStats, WhisperLinkCard } from "@/components/home";
import { IconButton } from "@/components/GradientButton";
import { SearchField } from "@/components/Input";
import { Logo } from "@/components/Logo";
import { EmptyState, InlineLoader, Screen } from "@/components/Screen";
import { Shimmer } from "@/components/ui/Shimmer";
import { Sheet, SheetRow } from "@/components/Sheet";
import { WhispersAi } from "@/components/WhispersAi";
import { FabButton } from "@/components/FabButton";
import { CoinTipSheet } from "@/components/CoinTipSheet";
import { GlassCard } from "@/components/GlassCard";
import { refreshBadges, useBadges, watchBadges } from "@/lib/badges";
import { fetchProfile } from "@/lib/profile";
import { fetchWallet } from "@/lib/coins";
import { useFeedEngagement } from "@/lib/useFeedEngagement";
import {
  FEED_PAGE_SIZE,
  FEED_SORTS,
  FEED_TOPICS,
  apiBase,
  blockAuthor,
  createFeedPost,
  fetchFeedPage,
  fetchPost,
  fetchQuoteRefs,
  fetchSpotlight,
  fetchThread,
  reportPost,
  sliceFallback,
  type FeedSort,
} from "@/lib/feed";
import { dailyQuestionFor } from "@/lib/games";
import type { FeedPost } from "@/lib/types";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import {
  COLORS,
  GLASS,
  GRADIENT_COLORS,
  GRADIENT_END,
  GRADIENT_START,
  RADIUS,
  TAB_BAR_SPACE,
  glow,
  useStyles,
  SPRINGS,
} from "@/lib/theme";
import { supabase } from "@/lib/supabase";

/**
 * WHISPER NATIVE 3.0 — Feed Screen Premium Rebuild
 * Matches website layout with frosted glass aesthetic.
 */

function DailySpotlightCard({ question, spotlight }: { question: string; spotlight: FeedPost | null }) {
  const styles = useStyles(makeStyles);
  return (
    <Animated.View entering={FadeInDown.springify()} style={styles.spotlight}>
      <LinearGradient colors={["rgba(34,211,238,0.2)", "rgba(168,85,247,0.2)"]} style={styles.spotlightBorder}>
        <BlurView intensity={70} tint="dark" experimentalBlurMethod={BLUR_METHOD} style={styles.spotlightInner}>
          <View style={styles.spotlightHead}>
            <LinearGradient colors={GRADIENT_COLORS} style={styles.spotlightMark}>
              <Ionicons name="sparkles" size={12} color="#FFFFFF" />
            </LinearGradient>
            <Text style={styles.spotlightEyebrow}>Daily Whisper</Text>
          </View>

          <Text style={styles.spotlightQuestion}>{question}</Text>

          <Pressable onPress={() => router.push("/create-whisper")} style={({ pressed }) => [styles.spotlightCta, pressed && { transform: [{ scale: 0.96 }] }]}>
            <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
            <Text style={styles.spotlightCtaText}>Whisper it</Text>
            <Ionicons name="arrow-forward" size={14} color="#FFFFFF" />
          </Pressable>

          {spotlight && (
            <Pressable onPress={() => router.push({ pathname: "/whisper-detail", params: { postId: spotlight.id } })} style={styles.dayPost}>
              <Text style={styles.dayPostLabel}>Spotlight Whisper</Text>
              <Text style={styles.dayPostBody} numberOfLines={2}>{spotlight.body}</Text>
            </Pressable>
          )}
        </BlurView>
      </LinearGradient>
    </Animated.View>
  );
}

export default function Feed() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { userId, session } = useSession();
  const { showToast } = useToast();

  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [firstPaint, setFirstPaint] = useState(true);
  const [sort, setSort] = useState<FeedSort>("for_you");
  const [topic, setTopic] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [offset, setOffset] = useState(0);

  const {
    liked,
    likeCounts,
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

  const [quotes, setQuotes] = useState<Record<string, FeedPost | null>>({});
  const [menuPost, setMenuPost] = useState<FeedPost | null>(null);
  const [threads, setThreads] = useState<Record<string, FeedPost[]>>({});
  const [loadingThread, setLoadingThread] = useState<Record<string, boolean>>({});
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);
  const [tipPost, setTipPost] = useState<FeedPost | null>(null);
  const [balance, setBalance] = useState<number | null>(null);

  const [spotlight, setSpotlight] = useState<FeedPost | null>(null);
  const [profile, setProfile] = useState<{ display_name: string | null; username: string | null; avatar_url?: string | null } | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [sharePost, setSharePost] = useState<FeedPost | null>(null);
  const dailyQuestion = useMemo(() => dailyQuestionFor(new Date()), []);
  const badges = useBadges();
  const notificationsCount = badges.unreadWhispers + badges.unreadAlerts;

  /* The X-style drawer the avatar opens: the feed's own question + spotlight are
     passed straight in, so nothing refetches on open. The dot shows while the
     Daily Question is still unanswered and out of sight. */
  const [drawerVisible, setDrawerVisible] = useState(false);
  const [questionAnswered, setQuestionAnswered] = useState(false);
  const discoveryDot = !questionAnswered;

  const query = useMemo(() => ({ sort, topic, search: search.trim() }), [sort, topic, search]);
  const postsRef = useRef<FeedPost[]>([]);

  const applyRows = useCallback((rows: FeedPost[], reset: boolean) => {
    const base = reset ? [] : postsRef.current;
    const seen = new Set(base.map((post) => post.id));
    const fresh = rows.filter((row) => !seen.has(row.id));
    if (fresh.length === 0 && !reset) return;
    const next = [...base, ...fresh];
    postsRef.current = next;
    setPosts(next);
    if (fresh.length === 0) return;
    seed(fresh, userId ?? "");
    void markReposts(fresh);
    void (async () => {
      const refs = await fetchQuoteRefs(fresh.map((p) => p.id));
      const entries = Object.entries(refs);
      if (entries.length === 0) return;
      const onScreen = new Map(fresh.map((p) => [p.id, p]));
      const missing = [...new Set(entries.map(([, qid]) => qid))].filter((qid) => !onScreen.has(qid));
      const fetched = new Map<string, FeedPost | null>();
      await Promise.all(missing.map(async (qid) => {
        const row = await fetchPost(qid);
        fetched.set(qid, row ?? null);
      }));
      setQuotes((cur) => {
        const nxt = { ...cur };
        for (const [quotingId, quotedId] of entries) {
          nxt[quotingId] = (onScreen.get(quotedId) as FeedPost | undefined) ?? fetched.get(quotedId) ?? null;
        }
        return nxt;
      });
    })();
  }, [markReposts, seed, userId]);

  const load = useCallback(async (options: { reset?: boolean } = {}) => {
    const reset = options.reset ?? true;
    const nextOffset = reset ? 0 : offset;
    try {
      const page = await fetchFeedPage(query, reset ? 0 : nextOffset, FEED_PAGE_SIZE);
      const all = (page.mode === "rpc" ? page.rows : sliceFallback(page.rows, nextOffset)).filter((row) => !row.parent_post_id);
      applyRows(all, reset);
      if (reset) setFirstPaint(false);
      setOffset(nextOffset + FEED_PAGE_SIZE);
      setHasMore(page.mode === "rpc" ? page.rows.length === FEED_PAGE_SIZE : nextOffset + FEED_PAGE_SIZE < page.rows.length);
      void markSaved(all);
    } catch (error) {
      if (reset) setPosts([]);
      showToast("Couldn't load feed.", { variant: "error" });
    } finally {
      setLoading(false);
      setRefreshing(false);
      setLoadingMore(false);
    }
  }, [applyRows, markSaved, offset, query, showToast]);

  useEffect(() => {
    setLoading(true);
    setHasMore(true);
    void load({ reset: true });
  }, [sort, topic]);

  useEffect(() => {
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
    if (userId) {
      void fetchWallet(userId).then((wallet) => setBalance(wallet?.balance ?? 0));
      void refreshBadges(userId);
      void fetchProfile(userId).then((row) => setProfile(row ? { display_name: row.display_name, username: row.username } : null));
    }
  }, [userId]));

  const sharePostLink = useCallback(async (post: FeedPost) => {
    const url = `${apiBase()}/public-feed?post=${post.id}`;
    try {
      await Share.share({ message: `${post.body.slice(0, 80)} — ${url}`, url });
    } catch {
      /* dismissed */
    }
  }, []);

  const copyPostLink = useCallback(async (post: FeedPost) => {
    await Clipboard.setStringAsync(`${apiBase()}/public-feed?post=${post.id}`);
    showToast("Link copied", { variant: "subtle" });
  }, [showToast]);

  const openThread = useCallback(async (post: FeedPost) => {
    if (threads[post.id]) {
      setThreads((v) => { const n = { ...v }; delete n[post.id]; return n; });
      setReplyTo((v) => (v === post.id ? null : v));
      setReplyDraft("");
      return;
    }
    setLoadingThread((v) => ({ ...v, [post.id]: true }));
    vibrate("tap");
    const rows = await fetchThread(post.id);
    const replies = rows.filter((r) => r.id !== post.id).sort((a, b) => a.created_at.localeCompare(b.created_at));
    setLoadingThread((v) => ({ ...v, [post.id]: false }));
    setThreads((v) => ({ ...v, [post.id]: replies }));
    seed(replies, userId ?? "");
  }, [seed, threads, userId]);

  const sendReply = useCallback(async (parent: FeedPost) => {
    const body = replyDraft.trim();
    const token = session?.access_token;
    if (!body || !token || replyBusy) return;
    setReplyBusy(true);
    const result = await createFeedPost({ body, parentPostId: parent.id }, token);
    setReplyBusy(false);
    if ("error" in result) {
      showToast(result.error, { variant: "error" });
      return;
    }
    setThreads((v) => ({ ...v, [parent.id]: [...(v[parent.id] ?? []), result.post] }));
    seed([result.post], userId ?? "");
    noteReply(parent.id);
    setReplyDraft("");
    setReplyTo(null);
    vibrate("success");
    showToast("Reply sent", { variant: "success" });
  }, [noteReply, replyBusy, replyDraft, seed, session?.access_token, showToast, userId]);

  const header = (
    <BlurView intensity={80} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={[styles.header, { paddingTop: insets.top + 8 }]}>
      <View style={styles.headerTop}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open your profile menu"
              onPress={() => { vibrate("tap"); setDrawerVisible(true); }}
              hitSlop={8}
              style={({ pressed }) => [styles.avatarTrigger, pressed && { opacity: 0.75 }]}
            >
              <Avatar
                authorId={userId ?? undefined}
                size={38}
                imageUrl={profile?.avatar_url ?? undefined}
                ring={false}
              />
              <View pointerEvents="none" style={styles.avatarGlyph}>
                <Ionicons name="menu" size={10} color="#FFFFFF" />
              </View>
              {discoveryDot ? <View pointerEvents="none" style={styles.avatarDot} /> : null}
            </Pressable>
            <Logo compact showTagline={false} />
        <View style={styles.headerActions}>
          <IconButton icon="search-outline" size={40} onPress={() => setSearchOpen((o) => !o)} />
          <IconButton icon="bookmark-outline" size={40} onPress={() => router.push("/saved")} />
          <IconButton icon="notifications-outline" size={40} badge={notificationsCount} onPress={() => router.push("/(tabs)/notifications")} />
        </View>
      </View>
      {searchOpen && (
        <Animated.View entering={FadeIn} exiting={FadeOut} style={styles.searchWrap}>
          <SearchField value={search} onChangeText={setSearch} placeholder="Search whispers" style={styles.search} />
        </Animated.View>
      )}
      <View style={styles.sortRow}>
        {FEED_SORTS.map((entry) => {
          const active = entry.key === sort;
          return (
            <Pressable key={entry.key} onPress={() => { vibrate("tap"); setSort(entry.key); setTopic(null); }} style={styles.sortTab}>
              <Text style={[styles.sortText, active && styles.sortTextActive]}>{entry.label}</Text>
              {active && (
                <Animated.View layout={FadeIn} style={styles.sortIndicator}>
                  <LinearGradient colors={GRADIENT_COLORS} style={StyleSheet.absoluteFill} />
                </Animated.View>
              )}
            </Pressable>
          );
        })}
      </View>
    </BlurView>
  );

  /* The home section — hero, glance stats, whisper link — scrolls away with
     the feed; only the glass header + tabs stay pinned (stickyHeaderIndices). */
  const homeSection = userId ? (
    <View style={styles.homeSection}>
      <HomeHero displayName={profile?.display_name} username={profile?.username} />
      <Text style={styles.sectionHeading}>At a glance</Text>
      <GlanceStats userId={userId} />
      <WhisperLinkCard username={profile?.username} />
      <View style={styles.publicHead}>
        <Text style={styles.sectionHeadingPlain}>Public Whispers</Text>
        <Pressable onPress={() => { setSort("for_you"); setTopic(null); }} hitSlop={8}>
          <Text style={styles.viewAll}>View all</Text>
        </Pressable>
      </View>
    </View>
  ) : null;

  return (
    <Screen padded={false} edges={["left", "right"]}>
      <FlatList
        data={posts}
        keyExtractor={(item) => item.id}
        stickyHeaderIndices={[0]}
        ListHeaderComponent={
          <View style={styles.stickyHeader}>
            {header}
            <FlatList
              data={[{ key: "all", label: "All" }, ...FEED_TOPICS.map((t) => ({ key: t.key, label: t.label }))]}
              horizontal
              showsHorizontalScrollIndicator={false}
              keyExtractor={(item) => item.key}
              contentContainerStyle={styles.topicRow}
              renderItem={({ item }) => (
                <Pressable onPress={() => { vibrate("tap"); setTopic(item.key === "all" ? null : item.key); }}>
                  <TopicChip label={item.label} active={(item.key === "all" && !topic) || item.key === topic} />
                </Pressable>
              )}
            />
          </View>
        }
        contentContainerStyle={{ paddingBottom: TAB_BAR_SPACE + 80 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={COLORS.cyan}
            onRefresh={() => {
              setRefreshing(true);
              setHasMore(true);
              void load({ reset: true });
              void fetchSpotlight().then((post) => setSpotlight(post));
            }}
          />
        }
        renderItem={({ item, index }) => (
          <Animated.View entering={FadeInDown.delay(index < 8 ? index * 50 : 0).springify()}>
            {index === 0 && homeSection}
            {index === 0 && <DailySpotlightCard question={dailyQuestion} spotlight={spotlight} />}
            <FeedCard
              post={item}
              myId={userId ?? ""}
              liked={Boolean(liked[item.id])}
              likeCount={likeCounts[item.id] ?? 0}
              replyCount={replyCounts[item.id] ?? 0}
              reposted={Boolean(reposted[item.id])}
              repostCount={repostCounts[item.id] ?? 0}
              quotedPost={quotes[item.id] ?? null}
              onToggleRepost={() => void toggleRepost(item)}
              onQuote={() => router.push({ pathname: "/create-whisper", params: { quotePostId: item.id, quoteBody: item.body.slice(0, 120) } })}
              onShare={() => void sharePostLink(item)}
              isRoot={index > 0 || Boolean(dailyQuestion) === false}
              imageState={imageStates[item.id] ?? "locked"}
              openImageUri={imageUris[item.id] ?? null}
              pollCounts={pollCounts[item.id]}
              pollChoice={pollChoices[item.id] ?? null}
              pollPending={Boolean(pollPending[item.id])}
              onToggleLike={() => void toggleLike(item)}
              onVote={(idx: number) => void vote(item, idx)}
              onOpenGallery={() => void openPhoto(item)}
              onOpenThread={() => openThread(item)}
              onOpenMenu={() => setMenuPost(item)}
              saved={savesAvailable ? Boolean(savedIds[item.id]) : null}
              onToggleSave={() => void toggleSaved(item)}
              onTip={() => setTipPost(item)}
              threadOpen={Boolean(threads[item.id])}
              onOpenThreadScreen={() => router.push({ pathname: "/whisper-detail", params: { postId: item.id } })}
            />
            {loadingThread[item.id] && <View style={styles.threadLoading}><ActivityIndicator color={COLORS.cyan} size="small" /></View>}
            {(threads[item.id] ?? []).map((reply) => (
              <View key={reply.id} style={styles.threadReply}>
                <FeedCard post={reply} myId={userId ?? ""} liked={Boolean(liked[reply.id])} likeCount={likeCounts[reply.id] ?? 0} replyCount={replyCounts[reply.id] ?? 0} imageState={imageStates[reply.id] ?? "locked"} onToggleLike={() => void toggleLike(reply)} onOpenThread={() => router.push({ pathname: "/whisper-detail", params: { postId: reply.id } })} onOpenMenu={() => setMenuPost(reply)} onTip={() => setTipPost(reply)} />
              </View>
            ))}
          </Animated.View>
        )}
        ListEmptyComponent={
          loading ? (
            <View style={{ padding: 16, gap: 16 }}>
              <Shimmer height={148} borderRadius={RADIUS.xl} />
              <Shimmer height={168} borderRadius={RADIUS.xl} />
              <Shimmer height={148} borderRadius={RADIUS.xl} />
            </View>
          ) : (
            <EmptyState icon="planet-outline" title="Nothing here yet" onAction={() => router.push("/create-whisper")} />
          )
        }
        ListFooterComponent={
          !loading && posts.length > 0 ? (
            <Text style={styles.caughtUp}>You're all caught up.</Text>
          ) : loadingMore ? (
            <View style={styles.moreLoader}><ActivityIndicator color={COLORS.cyan} size="small" /></View>
          ) : null
        }
        onEndReached={() => { if (!loadingMore && hasMore && !loading && posts.length > 0) { setLoadingMore(true); void load({ reset: false }); } }}
      />

      <View style={styles.fabContainer}>
        <Pressable onPress={() => setAiOpen(true)} style={styles.fabSecondary} accessibilityLabel="Open Whispers AI">
          <BlurView intensity={70} tint="dark" experimentalBlurMethod={BLUR_METHOD} style={styles.fabBlur}>
            <LinearGradient colors={GRADIENT_COLORS} style={styles.fabIcon}>
              <Ionicons name="sparkles" size={24} color="#FFFFFF" />
            </LinearGradient>
          </BlurView>
        </Pressable>
        <Pressable onPress={() => router.push("/create-whisper")} style={styles.fabPrimary}>
          <BlurView intensity={70} tint="dark" experimentalBlurMethod={BLUR_METHOD} style={styles.fabBlur}>
            <LinearGradient colors={GRADIENT_COLORS} style={styles.fabIcon}>
              <Ionicons name="add" size={32} color="#FFFFFF" />
            </LinearGradient>
          </BlurView>
        </Pressable>
      </View>

      <Sheet visible={Boolean(menuPost)} onClose={() => setMenuPost(null)} title="Post options">
        {menuPost && (
          <View style={{ paddingBottom: 10 }}>
            <SheetRow icon="link-outline" label="Copy link" onPress={() => { void copyPostLink(menuPost); setMenuPost(null); }} />
            <SheetRow icon="share-social-outline" label="Share" onPress={() => { void sharePostLink(menuPost); setMenuPost(null); }} />
            {menuPost.author_id === userId && (
              <SheetRow icon="repeat-outline" label={reposted[menuPost.id] ? "Undo repost" : "Repost"} onPress={() => { void toggleRepost(menuPost); setMenuPost(null); }} />
            )}
          </View>
        )}
      </Sheet>

      <CoinTipSheet visible={Boolean(tipPost)} onClose={() => setTipPost(null)} balance={balance} />
      <WhispersAi showLauncher={false} open={aiOpen} onOpenChange={setAiOpen} />
    </Screen>
  );
}

const makeStyles = () => StyleSheet.create({
  stickyHeader: { backgroundColor: COLORS.background },
  header: { borderBottomWidth: 1, borderBottomColor: COLORS.border, backgroundColor: GLASS.header.bg },
  headerTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  searchWrap: { paddingHorizontal: 16, marginTop: 12 },
  search: { backgroundColor: GLASS.card.bg, borderRadius: 16 },
  sortRow: { flexDirection: "row", marginTop: 14 },
  sortTab: { flex: 1, alignItems: "center", paddingVertical: 12 },
  sortText: { color: COLORS.muted, fontSize: 13, fontWeight: "700" },
  sortTextActive: { color: COLORS.text },
  sortIndicator: { position: "absolute", bottom: 0, height: 2, left: "20%", right: "20%", borderRadius: 1 },
  topicRow: { gap: 10, paddingHorizontal: 16, paddingVertical: 16 },
  spotlight: { paddingHorizontal: 16, marginBottom: 16 },
  spotlightBorder: { borderRadius: RADIUS.xl, padding: 1 },
  spotlightInner: { borderRadius: RADIUS.xl, padding: 20, gap: 12, overflow: "hidden", backgroundColor: GLASS.card.bg },
  spotlightHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  spotlightMark: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  spotlightEyebrow: { color: COLORS.text, fontSize: 12, fontWeight: "900", letterSpacing: 1 },
  spotlightQuestion: { color: COLORS.text, fontSize: 18, fontWeight: "800", lineHeight: 26 },
  spotlightCta: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, overflow: "hidden" },
  spotlightCtaText: { color: COLORS.contrast, fontSize: 14, fontWeight: "800" },
  dayPost: { marginTop: 4, paddingTop: 16, borderTopWidth: 1, borderTopColor: COLORS.border, gap: 4 },
  dayPostLabel: { color: COLORS.purple, fontSize: 11, fontWeight: "900", textTransform: "uppercase" },
  dayPostBody: { color: COLORS.muted, fontSize: 14, fontStyle: "italic" },
  threadLoading: { paddingVertical: 20, alignItems: "center" },
  threadReply: { paddingLeft: 24, borderLeftWidth: 1, borderLeftColor: COLORS.border, marginLeft: 16, marginBottom: 12 },
  fabContainer: { position: "absolute", bottom: TAB_BAR_SPACE + 20, right: 16, gap: 12, alignItems: "center" },
  caughtUp: { color: COLORS.subtle, fontSize: 13, fontWeight: "700", textAlign: "center", paddingVertical: 28 },
  moreLoader: { paddingVertical: 20, alignItems: "center" },
  homeSection: { paddingHorizontal: 16, paddingTop: 14, gap: 14 },
  sectionHeading: { color: COLORS.text, fontSize: 19, fontWeight: "900" },
  sectionHeadingPlain: { color: COLORS.text, fontSize: 19, fontWeight: "900", flex: 1 },
  publicHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 6 },
  viewAll: { color: COLORS.cyan, fontSize: 13.5, fontWeight: "800" },
  fabPrimary: { width: 64, height: 64, borderRadius: 32, overflow: "hidden" },
  fabSecondary: { width: 52, height: 52, borderRadius: 26, overflow: "hidden" },
  fabBlur: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: GLASS.card.bg },
  fabIcon: { width: "100%", height: "100%", alignItems: "center", justifyContent: "center", opacity: 0.9 },
});
