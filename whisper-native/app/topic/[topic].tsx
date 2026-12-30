import { FlashList } from "@shopify/flash-list";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router, useLocalSearchParams } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshControl, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Screen } from "@/components/Screen";
import { BackButton } from "@/components/ui/BackButton";
import { Shimmer } from "@/components/ui/Shimmer";
import { FeedCard } from "@/components/feed/FeedCard";
import { scheduleIdleTask } from "@/lib/idleTask";
import { FEED_TOPICS, fetchFeedPage, topicMeta } from "@/lib/feed";
import { likeOnDoubleTap } from "@/lib/doubleTapCore";
import { useFeedEngagement } from "@/lib/useFeedEngagement";
import { EngagementCell } from "@/components/EngagementCell";
import { vibrate } from "@/lib/haptics";
import { useReconnect } from "@/lib/net";
import { returnToTab } from "@/lib/navigationActions";
import { useUserId } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { COLORS, RADIUS, useStyles } from "@/lib/theme";
import type { FeedPost } from "@/lib/types";

/**
 * ONE TOPIC'S PAGE — where a topic tap goes.
 *
 * X gives every topic and hashtag its own surface: the live posts carrying it,
 * newest or ranked, with the same actions they have in the timeline. Ours was
 * missing entirely, which is why the topic label on a post was inert text and
 * the feed header's chips could only narrow the list in place — you could not
 * send anyone a link to "Love", and you could not read a topic without
 * scrolling the whole week-long window looking for it.
 *
 * Everything here is the feed's own machinery, pointed at one topic:
 * `public_feed_page` already takes `p_topic` (see `rpcArgs` in `lib/feed.ts`),
 * so this is a real server-side filter and not a client-side sift. The week-long
 * window, the ranker, the engagement state and every card action are the same
 * as in the feed, because they are the same code.
 *
 * An unknown slug is not a crash and not an empty feed: topics are a closed set
 * (`FEED_TOPICS`), so an unknown one gets a plain "that topic doesn't exist"
 * with a way back.
 */

const PAGE = 20;

/** The two orders X offers on a topic page. */
const SORTS = [
  { key: "trending", label: "Top" },
  { key: "new", label: "Latest" },
] as const;
type TopicSort = (typeof SORTS)[number]["key"];

export default function TopicScreen() {
  const insets = useSafeAreaInsets();
  const styles = useStyles(makeStyles);
  const params = useLocalSearchParams<{ topic?: string }>();
  const slug = typeof params.topic === "string" ? params.topic : "";
  const topic = topicMeta(slug);

  const userId = useUserId();
  const { showToast } = useToast();
  const engagement = useFeedEngagement(userId);

  const [sort, setSort] = useState<TopicSort>("trending");
  const [rows, setRows] = useState<FeedPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  /* onEndReached can fire twice before React commits `loadingMore`; without a
     ref latch the same offset is fetched twice and rows are duplicated. */
  const loadingMoreRef = useRef(false);
  const [hasMore, setHasMore] = useState(true);
  const [failed, setFailed] = useState(false);

  /* Every request carries a number: a slow page for "Latest" must never land on
     top of the "Top" list the reader is now looking at, and the pager needs the
     rows it already has. */
  const seq = useRef(0);
  const rowsRef = useRef<FeedPost[]>([]);
  rowsRef.current = rows;

  const load = useCallback(
    async (options: { reset?: boolean } = {}) => {
      if (!topic) return;
      const request = ++seq.current;
      const offset = options.reset ? 0 : rowsRef.current.length;

      try {
        const page = await fetchFeedPage({ sort, topic: topic.key, search: "" }, offset, PAGE);
        if (request !== seq.current) return;

        const fresh = page.rows.filter((row) => !row.parent_post_id);
        setRows((current) => {
          if (options.reset) return fresh;
          const seen = new Set(current.map((row) => row.id));
          return [...current, ...fresh.filter((row) => !seen.has(row.id))];
        });
        engagement.seed(fresh, userId ?? "");
        setHasMore(page.mode === "rpc" ? page.rows.length === PAGE : fresh.length === PAGE);
        setFailed(false);
      } catch {
        if (request !== seq.current) return;
        /* A failed refresh never empties the page: cached rows stay, and the
           screen says nothing it cannot stand behind. */
        setFailed(true);
      } finally {
        if (request === seq.current) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [engagement, sort, topic, userId]
  );

  useEffect(() => {
    setLoading(true);
    setHasMore(true);
    const task = scheduleIdleTask(() => {
      void load({ reset: true });
    });
    return () => {
      task.cancel();
      seq.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sort, topic?.key]);

  useReconnect(
    useCallback(() => {
      void load({ reset: true });
    }, [load])
  );

  const header = useMemo(
    () => (
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <View style={styles.headerRow}>
          <BackButton onPress={() => (router.canGoBack() ? router.back() : returnToTab("feed"))} />
          <View style={styles.headerText}>
            <Text style={styles.title}>
              {topic ? `${topic.emoji} ${topic.label}` : "Topic"}
            </Text>
            <Text style={styles.subtitle}>
              {topic ? "Live whispers tagged with this topic — they expire after a week." : "That topic does not exist."}
            </Text>
          </View>
        </View>

        {topic ? (
          <View style={styles.tabs}>
            {SORTS.map((entry) => {
              const active = entry.key === sort;
              return (
                <Pressable
                  key={entry.key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  onPress={() => setSort(entry.key)}
                  style={[styles.tab, active && styles.tabActive]}
                >
                  <Text style={[styles.tabText, active && styles.tabTextActive]}>{entry.label}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </View>
    ),
    [insets.top, sort, styles, topic]
  );

  if (!topic) {
    /* Not a silent redirect: the person followed a link that names a topic this
       build does not have, and the honest answer is that plus a way out. */
    return (
      <Screen padded={false}>
        {header}
        <View style={styles.empty}>
          <Ionicons name="compass-outline" size={28} color={COLORS.purple} />
          <Text style={styles.emptyTitle}>Nothing under that topic</Text>
          <Text style={styles.emptyBody}>
            Topics are a fixed set here. Pick one from the feed instead — {FEED_TOPICS.length} of them, from Confession to Random.
          </Text>
          <Pressable accessibilityRole="button" onPress={() => returnToTab("feed")} style={styles.emptyCta}>
            <Text style={styles.emptyCtaText}>Back to the feed</Text>
          </Pressable>
        </View>
      </Screen>
    );
  }

  return (
    <Screen padded={false}>
      <FlashList

        drawDistance={600}
        data={rows}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={header}
        stickyHeaderIndices={[0]}
        contentContainerStyle={[styles.listContent, !rows.length && styles.emptyListContent]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={COLORS.purple}
            onRefresh={() => {
              setRefreshing(true);
              setHasMore(true);
              void load({ reset: true });
            }}
          />
        }
        onEndReachedThreshold={0.6}
        onEndReached={() => {
          if (!hasMore || loadingMore || loading) return;
          if (loadingMoreRef.current) return;
          loadingMoreRef.current = true;
          setLoadingMore(true);
          void load().finally(() => {
            loadingMoreRef.current = false;
          });
        }}
        ListEmptyComponent={
          loading ? (
            <View style={styles.skeletons}>
              <Shimmer height={148} borderRadius={RADIUS.xl} />
              <Shimmer height={168} borderRadius={RADIUS.xl} />
            </View>
          ) : (
            <View style={styles.empty}>
              <Ionicons name="chatbox-ellipses-outline" size={28} color={COLORS.purple} />
              <Text style={styles.emptyTitle}>{failed ? "Couldn't load this topic" : "Quiet in here"}</Text>
              <Text style={styles.emptyBody}>
                {failed
                  ? "The connection dropped before the topic answered. Pull down to try again."
                  : `Nothing has been posted under ${topic.label} in the last week. Say the first thing.`}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push({ pathname: "/create-whisper", params: { topic: topic.key } })}
                style={styles.emptyCta}
              >
                <Text style={styles.emptyCtaText}>Write a post</Text>
              </Pressable>
            </View>
          )
        }
        renderItem={({ item }) => (
          <View style={styles.body}>
            <EngagementCell store={engagement.store} id={item.id}>
              {(slice) => (
            <FeedCard
              post={item}
              myId={userId ?? ""}
              liked={Boolean(slice.liked)}
              likeCount={slice.likeCount ?? 0}
              replyCount={slice.replyCount ?? 0}
              reposted={Boolean(slice.reposted)}
              repostCount={slice.repostCount ?? 0}
              isRoot
              imageState={slice.imageState ?? "locked"}
              openImageUri={slice.imageUri ?? null}
              pollCounts={slice.pollCounts}
              pollChoice={slice.pollChoice ?? null}
              pollPending={Boolean(slice.pollPending)}
              onToggleLike={() => void engagement.toggleLike(item)}
              onVote={(index: number) => void engagement.vote(item, index)}
              onToggleRepost={() => void engagement.toggleRepost(item)}
              onToggleSave={() => void engagement.toggleSaved(item)}
              saved={engagement.savesAvailable ? Boolean(slice.saved) : null}
              onOpenGallery={() => void engagement.openPhoto(item)}
              /* The double tap is X's shortcut and nothing else: it LIKES, and a
                 tap on a post that is already liked only shows the heart — a
                 stray double tap must not un-like a post and hand the author a
                 notification. `likeOnDoubleTap` is that rule. */
              onDoubleTapLike={
                userId && likeOnDoubleTap(Boolean(slice.liked))
                  ? () => void engagement.toggleLike(item)
                  : undefined
              }
              onShare={() => {
                vibrate("tap");
                router.push({ pathname: "/whisper-detail", params: { postId: item.id } });
              }}
              onOpenThreadScreen={() => router.push({ pathname: "/whisper-detail", params: { postId: item.id } })}
              onOpenAuthor={() => router.push({ pathname: "/u", params: { userId: item.author_id } })}
              onOpenAnalytics={() => router.push("/analytics")}
            />
              )}
            </EngagementCell>
          </View>
        )}
        ListFooterComponent={
          loadingMore ? (
            <View style={styles.footerSpinner}>
              <Shimmer height={24} borderRadius={12} />
            </View>
          ) : null
        }
      />
    </Screen>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    listContent: { paddingBottom: 96 },
    emptyListContent: { flexGrow: 1 },
    header: {
      paddingHorizontal: 16,
      paddingBottom: 10,
      gap: 10,
    },
    headerRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    headerText: { flex: 1 },
    title: { color: COLORS.text, fontSize: 20, fontWeight: "700" },
    subtitle: { color: COLORS.muted, fontSize: 12, marginTop: 2 },
    tabs: { flexDirection: "row", gap: 8 },
    tab: {
      paddingHorizontal: 14,
      paddingVertical: 7,
      borderRadius: 999,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: COLORS.border,
    },
    tabActive: { borderColor: COLORS.purple },
    tabText: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },
    tabTextActive: { color: COLORS.text },
    body: { paddingHorizontal: 0 },
    skeletons: { padding: 16, gap: 16 },
    footerSpinner: { paddingVertical: 20, paddingHorizontal: 16 },
    empty: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28, gap: 10 },
    emptyTitle: { color: COLORS.text, fontSize: 16, fontWeight: "700" },
    emptyBody: { color: COLORS.muted, fontSize: 13, textAlign: "center", lineHeight: 19 },
    emptyCta: {
      marginTop: 8,
      paddingHorizontal: 18,
      paddingVertical: 10,
      borderRadius: 999,
      backgroundColor: COLORS.purple,
    },
    emptyCtaText: { color: COLORS.contrast, fontWeight: "700", fontSize: 13 },
  });

