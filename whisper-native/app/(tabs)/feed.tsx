import { SparkTextInput } from "@/components/ui/SparkTextInput";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Share,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import Animated, { FadeInDown, FadeIn, FadeOut } from "react-native-reanimated";

import * as Clipboard from "expo-clipboard";

import { Avatar } from "@/components/Avatar";
import { FeedAnalyticsSheet } from "@/components/feed/FeedAnalyticsSheet";
import { FeedCard } from "@/components/feed/FeedCard";
import { FeedDrawer } from "@/components/feed/FeedDrawer";
import { FeedPostMenuSheet } from "@/components/feed/FeedPostMenuSheet";
import ShareMessageCard from "@/components/ShareMessageCard";
import { HomeHero, GlanceStats, WhisperLinkCard } from "@/components/home";
import { SearchField } from "@/components/Input";
import { GhostMark } from "@/components/Logo";
import { Screen } from "@/components/Screen";
import { Shimmer } from "@/components/ui/Shimmer";
import { WhispersAi } from "@/components/WhispersAi";
import { CoinTipSheet } from "@/components/CoinTipSheet";
import { refreshBadges, watchBadges } from "@/lib/badges";
import { fetchProfile, whisperLink } from "@/lib/profile";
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
  FILLS,
  GLASS,
  GRADIENT_COLORS,
  RADIUS,
  TAB_BAR_SPACE,
  useStyles,
} from "@/lib/theme";
import { supabase } from "@/lib/supabase";
import { useTheme } from "@/lib/ThemeProvider";

/**
 * WHISPER NATIVE 3.0 — Feed Screen Premium Rebuild
 * Matches website layout with frosted glass aesthetic.
 */

function DailySpotlightCard({
  question,
  spotlight,
  username,
  onQuestionAnswered,
}: {
  question: string;
  spotlight: FeedPost | null;
  username?: string | null;
  onQuestionAnswered?: () => void;
}) {
  const styles = useStyles(makeStyles);
  const [shareOpen, setShareOpen] = useState(false);
  return (
    <>
      <Animated.View entering={FadeInDown.springify()} style={styles.spotlight}>
      <LinearGradient colors={["rgba(34,211,238,0.2)", "rgba(168,85,247,0.2)"]} style={styles.spotlightBorder}>
        <BlurView intensity={70} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.spotlightInner}>
          <View style={styles.spotlightHead}>
            <LinearGradient colors={GRADIENT_COLORS} style={styles.spotlightMark}>
              <Ionicons name="sparkles" size={12} color={COLORS.contrast} />
            </LinearGradient>
            <Text style={styles.spotlightEyebrow}>Daily Whisper</Text>
          </View>

          <Text style={styles.spotlightQuestion}>{question}</Text>

          <View style={styles.spotlightActions}>
            <Pressable
              onPress={() => {
                onQuestionAnswered?.();
                router.push({ pathname: "/create-whisper", params: { prompt: question, topic: "question" } });
              }}
              style={({ pressed }) => [styles.spotlightCta, pressed && { transform: [{ scale: 0.96 }] }]}
            >
              <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
              <Text style={styles.spotlightCtaText}>Whisper it</Text>
              <Ionicons name="arrow-forward" size={14} color={COLORS.contrast} />
            </Pressable>
            <Pressable
              onPress={() => {
                if (username) setShareOpen(true);
                else router.push("/settings");
              }}
              style={({ pressed }) => [styles.spotlightShare, pressed && { opacity: 0.78 }]}
              accessibilityRole="button"
              accessibilityLabel="Share daily whisper"
            >
              <Ionicons name="share-social-outline" size={15} color={COLORS.purple} />
              <Text style={styles.spotlightShareText}>Share</Text>
            </Pressable>
          </View>

          {spotlight && (
            <Pressable onPress={() => router.push({ pathname: "/whisper-detail", params: { postId: spotlight.id } })} style={styles.dayPost}>
              <Text style={styles.dayPostLabel}>Spotlight Whisper</Text>
              <Text style={styles.dayPostBody} numberOfLines={2}>{spotlight.body}</Text>
            </Pressable>
          )}
        </BlurView>
      </LinearGradient>
    </Animated.View>

      {shareOpen ? (
        <ShareMessageCard
          prompt={question}
          accent={["#8b5cf6", "#ec4899"]}
          message={username ? `@${username}` : ""}
          shareUrl={username ? whisperLink(username) : undefined}
          shareText={`${question}\n\nTell me anonymously 👇`}
          onClose={() => setShareOpen(false)}
        />
      ) : null}
    </>
  );
}

export default function Feed() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { userId, session } = useSession();
  const { resolvedTheme, toggleTheme } = useTheme();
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
  const [analyticsPost, setAnalyticsPost] = useState<FeedPost | null>(null);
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
  /* The X-style drawer the avatar opens: the feed's own question + spotlight are
     passed straight in, so nothing refetches on open. The dot shows while the
     Daily Question is still unanswered and out of sight. */
  const [drawerVisible, setDrawerVisible] = useState(false);
  const [questionAnswered, setQuestionAnswered] = useState(false);
  const questionAnsweredUser = useRef<string | null>(null);
  const discoveryDot = Boolean(spotlight) || !questionAnswered;

  useEffect(() => {
    if (questionAnsweredUser.current !== userId) {
      questionAnsweredUser.current = userId;
      setQuestionAnswered(false);
    }
    if (!userId) return;

    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const cutoff = dayStart.getTime();
    if (posts.some(
      (post) =>
        post.author_id === userId &&
        post.topic === "question" &&
        new Date(post.created_at).getTime() >= cutoff
    )) {
      setQuestionAnswered(true);
    }
  }, [posts, userId]);

  const markQuestionAnswered = useCallback(() => {
    if (userId) setQuestionAnswered(true);
  }, [userId]);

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
      void fetchProfile(userId).then((row) =>
        setProfile(
          row
            ? { display_name: row.display_name, username: row.username, avatar_url: row.avatar_url }
            : null
        )
      );
    }
  }, [userId]));

  const sharePostLink = useCallback(async (post: FeedPost) => {
    const url = `${apiBase()}/public-feed?post=${post.id}`;
    try {
      const result = await Share.share({ message: `${post.body.slice(0, 80)} — ${url}`, url });
      if (result.action === Share.sharedAction) showToast("Shared", { variant: "subtle" });
    } catch {
      /* dismissed */
    }
  }, [showToast]);

  const copyPostLink = useCallback(async (post: FeedPost) => {
    try {
      await Clipboard.setStringAsync(`${apiBase()}/public-feed?post=${post.id}`);
      showToast("Link copied", { variant: "subtle" });
    } catch {
      showToast("Couldn't copy that link.", { variant: "error" });
    }
  }, [showToast]);

  const translatePost = useCallback(async (post: FeedPost) => {
    const target = "en";
    if (!/[^\x00-\x7F]/.test(post.body)) {
      showToast("This whisper is already in English.", { variant: "subtle" });
      return;
    }

    try {
      const response = await fetch(
        `https://api.mymemory.translated.net/get?q=${encodeURIComponent(post.body.slice(0, 500))}&langpair=auto|${target}`
      );
      const payload = (await response.json()) as { responseStatus?: number; responseData?: { translatedText?: string } };
      const translated = payload.responseData?.translatedText;
      if (!response.ok || payload.responseStatus !== 200 || !translated) throw new Error("translation failed");
      Alert.alert("Translation", translated);
    } catch {
      showToast("Couldn't translate that right now.", { variant: "error" });
    }
  }, [showToast]);

  const openAuthor = useCallback((post: FeedPost) => {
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
    router.push({ pathname: "/whisper-detail", params: { postId: post.id } });
  }, []);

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
    setReplyTo(post.id);
    seed(replies, userId ?? "");
  }, [seed, threads, userId]);

  const sendReply = useCallback(async (parent: FeedPost) => {
    const body = replyDraft.trim();
    const token = session?.access_token;
    if (!body || !token || replyBusy) return;
    setReplyBusy(true);
    try {
      const result = await createFeedPost({ body, parentPostId: parent.id }, token);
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
    } catch {
      showToast("Couldn't send that reply. Check your connection and try again.", { variant: "error" });
    } finally {
      setReplyBusy(false);
    }
  }, [noteReply, replyBusy, replyDraft, seed, session?.access_token, showToast, userId]);

  const header = (
    <BlurView
      intensity={80}
      tint={GLASS.tint}
      experimentalBlurMethod={BLUR_METHOD}
      style={[styles.header, { paddingTop: insets.top + 8 }]}
    >
      <View style={styles.headerTop}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open your profile menu"
          onPress={() => {
            vibrate("tap");
            setDrawerVisible(true);
          }}
          hitSlop={8}
          style={({ pressed }) => [styles.avatarTrigger, pressed && { opacity: 0.75 }]}
        >
          <Avatar
            authorId={userId ?? undefined}
            size={38}
            imageUrl={profile?.avatar_url ?? undefined}
            ring
          />
          <View pointerEvents="none" style={styles.avatarGlyph}>
            <Ionicons name="menu" size={10} color={COLORS.contrast} />
          </View>
          {discoveryDot ? <View pointerEvents="none" style={styles.avatarDot} /> : null}
        </Pressable>

        <View pointerEvents="none" style={styles.headerMark}>
          <GhostMark size={26} />
        </View>

        <View style={styles.headerActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Switch to ${resolvedTheme === "dark" ? "light" : "dark"} theme`}
            onPress={() => {
              vibrate("tap");
              toggleTheme();
            }}
            style={({ pressed }) => [styles.themeControl, pressed && { opacity: 0.72, transform: [{ scale: 0.94 }] }]}
          >
            <Ionicons
              name={resolvedTheme === "dark" ? "sunny-outline" : "moon-outline"}
              size={19}
              color={COLORS.text}
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={searchOpen ? "Close search" : "Search whispers"}
            accessibilityState={{ expanded: searchOpen }}
            onPress={() => setSearchOpen((open) => !open)}
            style={({ pressed }) => [styles.searchControl, pressed && { opacity: 0.78 }]}
          >
            <Ionicons name={searchOpen ? "close-outline" : "search-outline"} size={20} color={COLORS.text} />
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
            ...FEED_SORTS.map((entry) => ({ key: entry.key, label: entry.label, topic: null as string | null })),
            ...FEED_TOPICS.map((entry) => ({ key: entry.key, label: entry.label, topic: entry.key })),
          ].map((entry) => {
            const active = entry.topic ? topic === entry.topic : !topic && entry.key === sort;
            return (
              <Pressable
                key={entry.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  vibrate("tap");
                  if (entry.topic) {
                    setTopic(topic === entry.topic ? null : entry.topic);
                  } else {
                    setSort(entry.key as FeedSort);
                    setTopic(null);
                  }
                }}
                style={styles.tab}
              >
                <Text style={[styles.tabText, active && styles.tabTextActive]}>{entry.label}</Text>
                {active ? (
                  <Animated.View layout={FadeIn} style={styles.tabIndicator}>
                    <LinearGradient colors={GRADIENT_COLORS} style={StyleSheet.absoluteFill} />
                  </Animated.View>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>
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
        ListHeaderComponent={<View style={styles.stickyHeader}>{header}</View>}
        contentContainerStyle={[styles.listContent, !posts.length && styles.emptyListContent]}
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
            {index === 0 && (
              <DailySpotlightCard
                question={dailyQuestion}
                spotlight={spotlight}
                username={profile?.username}
                onQuestionAnswered={markQuestionAnswered}
              />
            )}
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
              onOpenAuthor={() => openAuthor(item)}
              onOpenAnalytics={openAnalytics}
              onOpenQuote={() => {
                const quoted = quotes[item.id];
                if (quoted) openQuote(quoted);
              }}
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
                <FeedCard
                  post={reply}
                  myId={userId ?? ""}
                  liked={Boolean(liked[reply.id])}
                  likeCount={likeCounts[reply.id] ?? 0}
                  replyCount={replyCounts[reply.id] ?? 0}
                  reposted={Boolean(reposted[reply.id])}
                  repostCount={repostCounts[reply.id] ?? 0}
                  imageState={imageStates[reply.id] ?? "locked"}
                  openImageUri={imageUris[reply.id] ?? null}
                  pollCounts={pollCounts[reply.id]}
                  pollChoice={pollChoices[reply.id] ?? null}
                  pollPending={Boolean(pollPending[reply.id])}
                  onToggleLike={() => void toggleLike(reply)}
                  onToggleRepost={() => void toggleRepost(reply)}
                  onVote={(idx: number) => void vote(reply, idx)}
                  onOpenGallery={() => void openPhoto(reply)}
                  onOpenThread={() => router.push({ pathname: "/whisper-detail", params: { postId: reply.id } })}
                  onOpenThreadScreen={() => router.push({ pathname: "/whisper-detail", params: { postId: reply.id } })}
                  onOpenAuthor={() => openAuthor(reply)}
                  onOpenAnalytics={openAnalytics}
                  onShare={() => void sharePostLink(reply)}
                  onOpenMenu={() => setMenuPost(reply)}
                  saved={savesAvailable ? Boolean(savedIds[reply.id]) : null}
                  onToggleSave={() => void toggleSaved(reply)}
                  onTip={() => setTipPost(reply)}
                />
              </View>
            ))}
            {replyTo === item.id && (
              <View style={styles.replyComposer}>
                <SparkTextInput
                  value={replyDraft}
                  onChangeText={setReplyDraft}
                  placeholder="Reply anonymously…"
                  placeholderTextColor={COLORS.subtle}
                  multiline
                  maxLength={500}
                  style={styles.replyInput}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Post reply"
                  disabled={replyBusy || !replyDraft.trim()}
                  onPress={() => void sendReply(item)}
                  style={[styles.replySend, (replyBusy || !replyDraft.trim()) && styles.replySendDisabled]}
                >
                  <LinearGradient colors={GRADIENT_COLORS} style={StyleSheet.absoluteFill} />
                  <Ionicons name={replyBusy ? "ellipsis-horizontal" : "arrow-up"} size={18} color={COLORS.contrast} />
                </Pressable>
              </View>
            )}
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
            <View style={styles.emptyState}>
              <View style={styles.quietIconOuter}>
                <View style={styles.quietIconCase}>
                  <Ionicons name="chatbox-ellipses-outline" size={31} color={COLORS.purple} />
                </View>
              </View>
              <Text style={styles.quietTitle}>The feed is quiet</Text>
              <Text style={styles.quietBody}>
                Posts here disappear after 24 hours, so there is nothing to catch up on yet. Say the first thing.
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Write a post"
                onPress={() => router.push("/create-whisper")}
                style={({ pressed }) => [styles.quietButton, pressed && { transform: [{ scale: 0.97 }] }]}
              >
                <LinearGradient colors={[COLORS.cyan, COLORS.purple]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
                <Text style={styles.quietButtonText}>Write a post</Text>
              </Pressable>
            </View>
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
        <Pressable onPress={() => router.push("/create-whisper")} style={styles.fabPrimary} accessibilityLabel="Write a post">
          <BlurView intensity={70} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.fabBlur}>
            <LinearGradient colors={GRADIENT_COLORS} style={styles.fabIcon}>
              <Ionicons name="add" size={32} color={COLORS.contrast} />
            </LinearGradient>
          </BlurView>
        </Pressable>
      </View>

      <FeedDrawer
        visible={drawerVisible}
        onClose={() => setDrawerVisible(false)}
        userId={userId}
        question={dailyQuestion}
        spotlight={spotlight}
        onAnswerQuestion={markQuestionAnswered}
      />

      <FeedPostMenuSheet
        visible={Boolean(menuPost)}
        onClose={() => setMenuPost(null)}
        items={menuPost ? [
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
            onPress: () => { void sharePostLink(menuPost); },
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
          {
            key: "translate",
            label: "Translate",
            icon: "language-outline" as const,
            onPress: () => { void translatePost(menuPost); },
          },
          {
            key: "analytics",
            label: "Analytics",
            icon: "stats-chart-outline" as const,
            onPress: () => openAnalytics(menuPost),
          },
          ...(menuPost.author_id === userId ? [{
            key: "delete",
            label: "Delete",
            icon: "trash-outline" as const,
            danger: true,
            onPress: () => {
              void supabase
                .from("public_feed_posts")
                .delete()
                .eq("id", menuPost.id)
                .eq("author_id", userId)
                .then(({ error }) => {
                  if (error) {
                    showToast("Couldn't delete that post.", { variant: "error" });
                    return;
                  }
                  setPosts((current) => current.filter((post) => post.id !== menuPost.id));
                  postsRef.current = postsRef.current.filter((post) => post.id !== menuPost.id);
                  showToast("Post deleted.", { variant: "subtle" });
                });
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
                    showToast("Blocked — you won't see their whispers again.", { variant: "subtle" });
                  })
                  .catch(() => showToast("Couldn't block that account.", { variant: "error" }));
              },
            },
          ]),
        ] : []}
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
      <WhispersAi bottomOffset={TAB_BAR_SPACE + 72} open={aiOpen} onOpenChange={setAiOpen} />
    </Screen>
  );
}

const makeStyles = () => StyleSheet.create({
  stickyHeader: { backgroundColor: COLORS.background },
  header: {
    borderBottomWidth: 0,
    backgroundColor: GLASS.header.bg,
  },
  headerTop: {
    height: 48,
    position: "relative",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
  },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  themeControl: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: FILLS[1],
  },
  avatarTrigger: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
    zIndex: 2,
  },
  avatarGlyph: {
    position: "absolute",
    right: 0,
    bottom: 1,
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.text,
    borderWidth: 1.5,
    borderColor: COLORS.background,
  },
  avatarDot: {
    position: "absolute",
    top: 2,
    right: 1,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: COLORS.pink,
    borderWidth: 1.5,
    borderColor: COLORS.background,
  },
  headerMark: {
    position: "absolute",
    left: "50%",
    top: 11,
    width: 26,
    height: 26,
    marginLeft: -13,
    alignItems: "center",
    justifyContent: "center",
  },
  searchControl: {
    width: 40,
    height: 40,
    paddingHorizontal: 0,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: GLASS.buttonSecondary.bg,
    zIndex: 2,
  },
  searchWrap: { paddingHorizontal: 16, marginTop: 10, marginBottom: 2 },
  search: { backgroundColor: GLASS.card.bg, borderRadius: RADIUS.pill },
  tabsWrap: {
    height: 48,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    overflow: "hidden",
  },
  tabsContent: { paddingHorizontal: 6 },
  tab: {
    height: 48,
    minWidth: 0,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  tabText: { color: COLORS.muted, fontSize: 15, fontWeight: "700", whiteSpace: "nowrap" } as any,
  tabTextActive: { color: COLORS.text, fontWeight: "800" },
  tabIndicator: {
    position: "absolute",
    left: 14,
    right: 14,
    bottom: 0,
    height: 3,
    borderRadius: 2,
    overflow: "hidden",
  },
  listContent: { paddingBottom: TAB_BAR_SPACE + 80 },
  emptyListContent: { flexGrow: 1 },
  emptyState: {
    flex: 1,
    alignItems: "center",
    paddingTop: 50,
    paddingHorizontal: 20,
    paddingBottom: TAB_BAR_SPACE + 42,
  },
  quietIconOuter: {
    width: 84,
    height: 84,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.cyanSoft,
    borderWidth: 1,
    borderColor: GLASS.borderStrong,
  },
  quietIconCase: {
    width: 53,
    height: 53,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderColor: COLORS.violet,
    backgroundColor: COLORS.cyanSoft,
  },
  quietTitle: { color: COLORS.text, fontSize: 20, fontWeight: "800", marginTop: 25 },
  quietBody: {
    maxWidth: 354,
    color: COLORS.muted,
    fontSize: 15,
    lineHeight: 22,
    textAlign: "center",
    marginTop: 11,
  },
  quietButton: {
    width: 148,
    height: 52,
    marginTop: 27,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  quietButtonText: { color: "#FFFFFF", fontSize: 17, fontWeight: "800" },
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
  spotlightShare: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 999, backgroundColor: GLASS.buttonSecondary.bg, borderWidth: 1, borderColor: GLASS.buttonSecondary.border },
  spotlightShareText: { color: COLORS.purple, fontSize: 13, fontWeight: "800" },
  dayPost: { marginTop: 4, paddingTop: 16, borderTopWidth: 1, borderTopColor: COLORS.border, gap: 4 },
  dayPostLabel: { color: COLORS.purple, fontSize: 11, fontWeight: "900", textTransform: "uppercase" },
  dayPostBody: { color: COLORS.muted, fontSize: 14, fontStyle: "italic" },
  threadLoading: { paddingVertical: 20, alignItems: "center" },
  threadReply: { paddingLeft: 24, borderLeftWidth: 1, borderLeftColor: COLORS.border, marginLeft: 16, marginBottom: 12 },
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
  replyInput: {
    flex: 1,
    minHeight: 40,
    maxHeight: 100,
    color: COLORS.text,
    fontSize: 14,
    lineHeight: 20,
    paddingHorizontal: 8,
    paddingVertical: 8,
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
  fabPrimary: { width: 64, height: 64, borderRadius: 32, overflow: "hidden" },
  fabBlur: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: GLASS.card.bg },
  fabIcon: { width: "100%", height: "100%", alignItems: "center", justifyContent: "center", opacity: 0.9 },
});
