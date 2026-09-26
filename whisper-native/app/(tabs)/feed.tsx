import { SparkTextInput } from "@/components/ui/SparkTextInput";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router, useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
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
import Animated, {
  Easing,
  FadeInDown,
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import * as Clipboard from "expo-clipboard";

import { FeedAnalyticsSheet } from "@/components/feed/FeedAnalyticsSheet";
import { FeedCard } from "@/components/feed/FeedCard";
import { FeedDrawerButton } from "@/components/feed/FeedDrawerButton";
import { closeFeedDrawer, openFeedDrawer, useFeedDrawer } from "@/lib/feedDrawerStore";
import { HIGHLIGHT_MS } from "@/components/feed/PostHighlight";
import { subscribeOwnPosts } from "@/lib/ownPosts";
import { HomeWindow } from "@/components/feed/HomeWindow";
import { FeedPostMenuSheet } from "@/components/feed/FeedPostMenuSheet";
import { SearchField } from "@/components/Input";
import { GhostMark } from "@/components/Logo";
import { Screen } from "@/components/Screen";
import { Shimmer } from "@/components/ui/Shimmer";
import { CoinTipSheet } from "@/components/CoinTipSheet";
import { refreshBadges, watchBadges } from "@/lib/badges";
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
  RADIUS,
  TAB_BAR_SPACE,
  useStyles,
  GRADIENT_START,
  GRADIENT_END,
} from "@/lib/theme";
import { supabase } from "@/lib/supabase";
import { useTheme } from "@/lib/ThemeProvider";
import { Spinner } from "@/components/Spinner";
import { useReducedMotion } from "@/components/ui/useReducedMotion";

/**
 * WHISPER NATIVE 3.0 — Feed Screen Premium Rebuild
 * Matches website layout with frosted glass aesthetic.
 */

const PAGE_FRAME = 390;

function FeedEmptyPanel({
  filtering,
  onWrite,
  onClear,
}: {
  filtering: boolean;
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
  }, [drift]);

  const medallionStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -3 + drift.value * 6 }],
  }));

  return (
    <View style={[styles.body, styles.emptyState]}>
      <Animated.View style={[styles.emptyMedallion, medallionStyle]}>
        <Ionicons
          name={filtering ? "search-outline" : "chatbox-ellipses-outline"}
          size={26}
          color={COLORS.purple}
        />
      </Animated.View>
      <Text style={styles.emptyTitle}>{filtering ? "Nothing matches" : "The feed is quiet"}</Text>
      <Text style={styles.emptyBody}>
        {filtering
          ? "No live whisper fits that filter. The feed only holds the last 24 hours, so there is less here than you might expect."
          : "Posts here disappear after 24 hours, so there is nothing to catch up on yet. Say the first thing."}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={filtering ? "Clear filters" : "Write a post"}
        onPress={() => {
          vibrate("tap");
          if (filtering) onClear();
          else onWrite();
        }}
        style={({ pressed }) => [styles.emptyCta, pressed && styles.emptyCtaPressed]}
      >
        <LinearGradient pointerEvents="none" colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} />
        <Text style={styles.emptyCtaText}>{filtering ? "Clear filters" : "Write a post"}</Text>
      </Pressable>
    </View>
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
  const [replyIsAnonymous, setReplyIsAnonymous] = useState(true);
  const [replyBusy, setReplyBusy] = useState(false);
  const [tipPost, setTipPost] = useState<FeedPost | null>(null);
  const [balance, setBalance] = useState<number | null>(null);

  const [spotlight, setSpotlight] = useState<FeedPost | null>(null);
  const [sharePost, setSharePost] = useState<FeedPost | null>(null);
  const dailyQuestion = useMemo(() => dailyQuestionFor(new Date()), []);
  /* The drawer the avatar opens lives at the top of the app (the web's
     `document.body` portal), and the feed's own question + spotlight are handed
     to it, so nothing refetches on open. */
  const { visible: drawerVisible } = useFeedDrawer();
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

  const reducedMotion = useReducedMotion();
  // The web's `FeedFab hidden={drawerOpen}`: the compose button steps out of
  // the way (fade, 0.85 scale, `spring.snappy`) while the drawer is up, rather
  // than sitting dimmed under the scrim.
  const fabHidden = useSharedValue(0);
  useEffect(() => {
    const target = drawerVisible ? 1 : 0;
    fabHidden.value = reducedMotion
      ? withTiming(target, { duration: 120, easing: Easing.bezier(0.42, 0, 0.58, 1) })
      : withSpring(target, { stiffness: 520, damping: 34, mass: 0.7 });
  }, [drawerVisible, reducedMotion, fabHidden]);
  const fabStyle = useAnimatedStyle(() => ({
    opacity: 1 - fabHidden.value,
    transform: [{ scale: 1 - 0.15 * fabHidden.value }],
  }));

  const query = useMemo(() => ({ sort, topic, search: search.trim() }), [sort, topic, search]);
  const filtering = Boolean(topic || search.trim());
  const postsRef = useRef<FeedPost[]>([]);

  const applyRows = useCallback((rows: FeedPost[], reset: boolean, prepend = false) => {
    const base = reset ? [] : postsRef.current;
    const seen = new Set(base.map((post) => post.id));
    const fresh = rows.filter((row) => !seen.has(row.id));
    if (fresh.length === 0 && !reset) return;
    const next = prepend ? [...fresh, ...base] : [...base, ...fresh];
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

  /*
   * The web's `focusPost`, behind the drawer's Whisper of the day and Surprise
   * me: brings the post into the timeline — at the top, if it is not loaded
   * yet — centres it, and marks it (`PostHighlight`) for 2.6s.
   */
  const listRef = useRef<FlatList<FeedPost>>(null);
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
      tap (or a re-render with the same inputs) costs the overlay nothing. */
  const showDrawer = useCallback(() => {
    openFeedDrawer({ userId, question: dailyQuestion, spotlight, onOpenPost: focusPost });
  }, [userId, dailyQuestion, spotlight, focusPost]);

  useEffect(() => {
    if (!focusTarget) return;
    const index = posts.findIndex((post) => post.id === focusTarget.id);
    if (index < 0) return;
    setFocusTarget(null);
    focusRetries.current = 0;
    requestAnimationFrame(() => listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true }));
  }, [focusTarget, posts]);

  // A whisper the user just published goes first in the timeline, where the
  // web's composer puts it. No scroll: the web leaves the reader where they are.
  useEffect(
    () =>
      subscribeOwnPosts((post) => {
        applyRows([post], false, true);
        void markSaved([post]);
      }),
    [applyRows, markSaved],
  );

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
      const result = await createFeedPost({ body, parentPostId: parent.id, isAnonymous: replyIsAnonymous }, token);
      if ("error" in result) {
        showToast(result.error, { variant: "error" });
        return;
      }
      setThreads((v) => ({ ...v, [parent.id]: [...(v[parent.id] ?? []), result.post] }));
      seed([result.post], userId ?? "");
      noteReply(parent.id);
      setReplyDraft("");
      setReplyTo(null);
      setReplyIsAnonymous(true);
      vibrate("success");
      showToast("Reply sent", { variant: "success" });
    } catch {
      showToast("Couldn't send that reply. Check your connection and try again.", { variant: "error" });
    } finally {
      setReplyBusy(false);
    }
  }, [noteReply, replyBusy, replyDraft, replyIsAnonymous, seed, session?.access_token, showToast, userId]);

  const header = (
    <BlurView
      intensity={80}
      tint={GLASS.tint}
      experimentalBlurMethod={BLUR_METHOD}
      style={[styles.header, { paddingTop: insets.top }]}
    >
      <View style={styles.headerTop}>
        {/* The web `FeedTopBar` account button: the same face the drawer opens on. */}
        <FeedDrawerButton
          userId={userId}
          hasDiscovery={discoveryDot}
          onPress={showDrawer}
          style={styles.drawerButton}
        />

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
              setSearchOpen((open) => !open);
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
                <Text allowFontScaling={false} style={[styles.tabText, active && styles.tabTextActive]}>{entry.label}</Text>
                {active ? (
                  <Animated.View layout={FadeIn} style={styles.tabIndicator}>
                    <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} />
                  </Animated.View>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </BlurView>
  );

  return (
    <Screen padded={false} edges={["left", "right"]}>
      {/* The list — and with it the sticky header chrome — spans the whole
          window on every phone. Only the post column is capped at PAGE_FRAME
          and centred (`styles.body`), so nothing in the header is ever cut off
          on wide screens and the reading measure still holds on tablets. */}
      <View style={styles.frameHost}>
      <View style={styles.frame}>
      <FlatList
        ref={listRef}
        data={posts}
        keyExtractor={(item) => item.id}
        onScrollToIndexFailed={({ index, averageItemLength }) => {
          // Not laid out yet: get close, then land on it once it has rendered.
          listRef.current?.scrollToOffset({ offset: Math.max(0, averageItemLength * index), animated: true });
          if (focusRetries.current >= 2) return;
          focusRetries.current += 1;
          setTimeout(() => listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true }), 250);
        }}
        stickyHeaderIndices={[0]}
        ListHeaderComponent={<View style={styles.stickyHeader}>{header}</View>}
        contentContainerStyle={[styles.listContent, !posts.length && styles.emptyListContent]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={COLORS.purple}
            onRefresh={() => {
              setRefreshing(true);
              setHasMore(true);
              void load({ reset: true });
              void fetchSpotlight().then((post) => setSpotlight(post));
            }}
          />
        }
        renderItem={({ item, index }) => (
          <Animated.View style={styles.body} entering={FadeInDown.delay(index < 8 ? index * 50 : 0).springify()}>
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
              isRoot
              highlight={highlight === item.id}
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
              threadOpen={Boolean(threads[item.id])}
              onOpenThreadScreen={() => router.push({ pathname: "/whisper-detail", params: { postId: item.id } })}
            />
            {loadingThread[item.id] && <View style={styles.threadLoading}><Spinner color={COLORS.cyan} size="small" /></View>}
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
                  highlight={highlight === reply.id}
                />
              </View>
            ))}
            {replyTo === item.id && (
              <View style={styles.replyComposer}>
                <View style={{ flex: 1 }}>
                  <Pressable
                    accessibilityRole="switch"
                    accessibilityLabel="Show my real identity on this reply"
                    accessibilityState={{ checked: !replyIsAnonymous }}
                    onPress={() => setReplyIsAnonymous((current) => !current)}
                    style={styles.replyIdentityToggle}
                  >
                    <Ionicons name={replyIsAnonymous ? "eye-off-outline" : "person-circle-outline"} size={13} color={replyIsAnonymous ? COLORS.cyan : COLORS.purple} />
                    <Text style={styles.replyIdentityText}>{replyIsAnonymous ? "Anonymous" : "Real details"}</Text>
                  </Pressable>
                  <SparkTextInput
                    value={replyDraft}
                    onChangeText={setReplyDraft}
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
                  disabled={replyBusy || !replyDraft.trim()}
                  onPress={() => void sendReply(item)}
                  style={[styles.replySend, (replyBusy || !replyDraft.trim()) && styles.replySendDisabled]}
                >
                  <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} />
                  <Ionicons name={replyBusy ? "ellipsis-horizontal" : "arrow-up"} size={18} color={COLORS.contrast} />
                </Pressable>
              </View>
            )}
          </Animated.View>
        )}
        ListEmptyComponent={
          loading ? (
            <View style={[styles.body, { padding: 16, gap: 16 }]}>
              <Shimmer height={148} borderRadius={RADIUS.xl} />
              <Shimmer height={168} borderRadius={RADIUS.xl} />
              <Shimmer height={148} borderRadius={RADIUS.xl} />
            </View>
          ) : (
            <FeedEmptyPanel
              filtering={filtering}
              onWrite={() => router.push("/create-whisper")}
              onClear={() => {
                setTopic(null);
                setSearch("");
                setSearchOpen(false);
              }}
            />
          )
        }
        ListFooterComponent={
          !loading && posts.length > 0 ? (
            <Text allowFontScaling={false} style={[styles.body, styles.caughtUp]}>You're all caught up.</Text>
          ) : loadingMore ? (
            <View style={[styles.body, styles.moreLoader]}><Spinner color={COLORS.cyan} size="small" /></View>
          ) : null
        }
        onEndReached={() => { if (!loadingMore && hasMore && !loading && posts.length > 0) { setLoadingMore(true); void load({ reset: false }); } }}
      />

      <Animated.View style={[styles.fabContainer, fabStyle]} pointerEvents={drawerVisible ? "none" : "auto"}>
        <Pressable onPress={() => router.push("/create-whisper")} style={styles.fabPrimary} accessibilityLabel="Write a post">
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
              void (async () => {
                try {
                  const { data, error } = await supabase.rpc("delete_own_feed_post", { p_post_id: menuPost.id });
                  if (!error) {
                    const result = data as { success?: boolean; error?: string } | null;
                    if (!result || result.success !== false) {
                      setPosts((current) => current.filter((post) => post.id !== menuPost.id));
                      postsRef.current = postsRef.current.filter((post) => post.id !== menuPost.id);
                      showToast("Post deleted.", { variant: "subtle" });
                      return;
                    }
                    if (result.error === "forbidden") {
                      showToast("You can only delete your own posts.", { variant: "error" });
                      return;
                    }
                  }
                } catch {}
                // Fallback to direct delete
                const { error } = await supabase
                  .from("public_feed_posts")
                  .delete()
                  .eq("id", menuPost.id)
                  .eq("author_id", userId);
                if (error) {
                  showToast("Couldn't delete that post.", { variant: "error" });
                  return;
                }
                setPosts((current) => current.filter((post) => post.id !== menuPost.id));
                postsRef.current = postsRef.current.filter((post) => post.id !== menuPost.id);
                showToast("Post deleted.", { variant: "subtle" });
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
    </Screen>
  );
}

const makeStyles = () => StyleSheet.create({
  stickyHeader: { backgroundColor: COLORS.background },
  header: {
    borderBottomWidth: 0,
    backgroundColor: GLASS.header.bg,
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
    backgroundColor: `${COLORS.purple}42`,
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
  spotlightShare: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 999, backgroundColor: GLASS.buttonSecondary.bg, borderWidth: 1, borderColor: GLASS.buttonSecondary.border },
  spotlightShareText: { color: COLORS.purple, fontSize: 13, fontWeight: "800" },
  dayPost: { marginTop: 4, paddingTop: 16, borderTopWidth: 1, borderTopColor: COLORS.border, gap: 4 },
  dayPostLabel: { color: COLORS.purple, fontSize: 11, fontWeight: "900", textTransform: "uppercase" },
  dayPostBody: { color: COLORS.muted, fontSize: 14, fontStyle: "italic" },
  threadLoading: { paddingVertical: 20, alignItems: "center" },
  threadReply: { marginLeft: 28, paddingLeft: 8, borderLeftWidth: 2, borderLeftColor: COLORS.border },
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
  fabPrimary: { width: 48, height: 48, borderRadius: 24, overflow: "hidden" },
  fabIcon: { width: "100%", height: "100%", alignItems: "center", justifyContent: "center" },
});
