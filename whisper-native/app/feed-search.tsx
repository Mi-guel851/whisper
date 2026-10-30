import { FlashList } from "@shopify/flash-list";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { useSignInGate } from "@/components/SignInPrompt";
import { FrostPanel } from "@/components/glass/FrostPanel";
import { HomePostCell, postKeyId, useHomePostCellActions } from "@/components/home/HomePostCell";
import { Screen } from "@/components/Screen";
import { BackButton } from "@/components/ui/BackButton";
import { Shimmer } from "@/components/ui/Shimmer";
import { SearchResultsSkeleton } from "@/components/skeleton/presets";
import { ROUTES } from "@/constants/routes";
import { scheduleIdleTask, type IdleTaskHandle } from "@/lib/idleTask";
import { FEED_TOPICS, fetchFeedPage, isSearchFilteringServerSide, subscribeSearchFiltering, type FeedQuery } from "@/lib/feed";
import { SEARCH_MAX_CHARS, normalizeSearchQuery, parseRecentSearches, pushRecentSearch, removeRecentSearch } from "@/lib/feedSearchCore";
import { activeFilterChips, clearFilterToken, parseSearchQuery, toggleFilterToken } from "@/lib/feedSearchFilters";
import { useFeedEngagement } from "@/lib/useFeedEngagement";
import { Avatar } from "@/components/Avatar";
import { useAnonNames } from "@/lib/identity";
import { fetchPeoplePool, resolveHandle, type PeoplePool } from "@/lib/peopleSearch";
import { SEARCH_TABS, handleFromQuery, matchPeople, matchTopics, type SearchTabKey } from "@/lib/searchCore";
import { filterFollowSuggestions } from "@/lib/whoToFollowCore";
import { returnToTab } from "@/lib/navigationActions";
import { useSession } from "@/lib/session";
import { COLORS, GLASS, RADIUS, useStyles } from "@/lib/theme";
import type { FeedPost } from "@/lib/types";

const PAGE = 20;
const DEBOUNCE_MS = 350;
const RECENT_KEY = "whisper:feed-search-recent:v1";

/** How many of each kind a tab shows. X's People tab is a short list too. */
const PEOPLE_RESULT_LIMIT = 12;
const TOPIC_RESULT_LIMIT = 6;

/** Top = the server's trending ranking over matches. Latest = newest first. */
const SORTS = [
  { key: "trending", label: "Top" },
  { key: "new", label: "Latest" },
] as const;
type SearchSort = (typeof SORTS)[number]["key"];

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

type Status = "idle" | "loading" | "ready" | "error";

export default function FeedSearchScreen() {
  const insets = useSafeAreaInsets();
  const styles = useStyles(makeStyles);
  const { userId, session } = useSession();
  const { gate } = useSignInGate();
  const engagement = useFeedEngagement(userId);

  const [tab, setTab] = useState<SearchTabKey>("top");
  const [input, setInput] = useState("");
  const [sort, setSort] = useState<SearchSort>("trending");
  const [topic, setTopic] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [results, setResults] = useState<FeedPost[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const query = useDebounced(normalizeSearchQuery(input), DEBOUNCE_MS);
  const active = query.length > 0 || topic !== null;

  /* ---------------------------------------------------------------- People
   *
   * The pool is read once per viewer, on the first visit to the tab — never per
   * keystroke. Matching then happens on the phone, which is what makes typing
   * feel immediate: a local filter has no network in it at all.
   *
   * The pool is a window (see `lib/peopleSearch`), and the tab says so when it
   * comes up empty rather than implying every account was searched. */
  const [pool, setPool] = useState<PeoplePool | null>(null);
  const [poolState, setPoolState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [handleId, setHandleId] = useState<string | null>(null);

  useEffect(() => {
    if (tab !== "people" || pool || poolState === "loading" || !userId) return;
    let alive = true;
    setPoolState("loading");
    fetchPeoplePool(userId)
      .then((next) => {
        if (!alive) return;
        setPool(next);
        setPoolState("ready");
      })
      .catch(() => {
        if (alive) setPoolState("error");
      });
    return () => {
      alive = false;
    };
  }, [pool, poolState, tab, userId]);

  /* A pasted shared-link handle resolves to ONE account, and only when the query
     is handle-shaped — an anon name like `Mystery.4821` never is. */
  useEffect(() => {
    const handle = handleFromQuery(query);
    if (!handle || tab !== "people") {
      setHandleId(null);
      return;
    }
    let alive = true;
    void resolveHandle(handle).then((id) => {
      if (alive) setHandleId(id);
    });
    return () => {
      alive = false;
    };
  }, [query, tab]);

  /* The ids the People tab may show: the pool minus everyone the viewer already
     knows or has blocked — the same exclusion rule the "Who to follow" module
     uses, so "known" means one thing app-wide — with the resolved handle at the
     front when the query named one. */
  const peopleIds = useMemo(() => {
    const base = pool
      ? filterFollowSuggestions({
          candidates: pool.ids.map((id) => ({ profile_id: id })),
          viewerId: userId,
          friendIds: pool.related.friendIds,
          pendingIds: pool.related.pendingIds,
          blockedIds: pool.related.blockedUserIds,
          limit: pool.ids.length,
        }).map((candidate) => candidate.profile_id)
      : [];
    if (handleId && !base.includes(handleId)) return [handleId, ...base];
    return base;
  }, [handleId, pool, userId]);

  const peopleNames = useAnonNames(peopleIds);
  const peopleResults = useMemo(
    () =>
      matchPeople(
        query,
        peopleIds.map((id, index) => ({
          id,
          name: peopleNames[index] ?? "",
          friend: Boolean(pool?.related.friendIds.has(id)),
        })),
        PEOPLE_RESULT_LIMIT
      ),
    [peopleIds, peopleNames, pool, query]
  );

  /* Topics are local data: no request, no debounce, no empty flash. */
  const topicResults = useMemo(() => matchTopics(query, FEED_TOPICS, TOPIC_RESULT_LIMIT), [query]);

  /* Every request gets a number. Only the newest may write results, so a slow
     older response cannot overwrite what the user is looking at now. */
  const seq = useRef(0);
  const fetched = useRef(0);

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(RECENT_KEY)
      .then((raw) => {
        if (cancelled) return;
        try {
          setRecent(parseRecentSearches(raw ? JSON.parse(raw) : []));
        } catch {
          setRecent([]);
        }
      })
      .catch(() => {
        /* Recent searches are a convenience. A failed read leaves the list empty. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const persistRecent = useCallback((next: string[]) => {
    setRecent(next);
    AsyncStorage.setItem(RECENT_KEY, JSON.stringify(next)).catch(() => {
      /* Not saved this time; the in-memory list still works for this visit. */
    });
  }, []);

  const load = useCallback(
    async (offset: number) => {
      const id = ++seq.current;
      const append = offset > 0;
      const q: FeedQuery = { sort, topic, search: query };
      if (append) setLoadingMore(true);
      else {
        setStatus("loading");
        setErrorText(null);
      }
      try {
        const page = await fetchFeedPage(q, offset, PAGE);
        if (id !== seq.current) return;
        const rows = page.rows;
        fetched.current = append ? fetched.current + rows.length : rows.length;
        setResults((previous) => {
          if (!append) return rows;
          const seen = new Set(previous.map((row) => row.id));
          return [...previous, ...rows.filter((row) => !seen.has(row.id))];
        });
        setHasMore(page.mode === "rpc" ? page.hasMore : false);
        engagement.seed(rows, userId ?? "");
        setStatus("ready");
        if (!append && query) persistRecent(pushRecentSearch(recent, query));
      } catch {
        if (id !== seq.current) return;
        if (append) setStatus("ready");
        else {
          setStatus("error");
          setErrorText("Couldn't load whispers. Check your connection and try again.");
        }
      } finally {
        if (id === seq.current) setLoadingMore(false);
      }
    },
    // `engagement` is a fresh object each render; only its stable seed is needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sort, topic, query, userId, recent, persistRecent, engagement.seed]
  );

  useEffect(() => {
    if (!active) {
      seq.current++;
      setResults([]);
      setStatus("idle");
      setHasMore(false);
      return;
    }
    const task = scheduleIdleTask(() => {
      void load(0);
    });
    // Runs on the debounced query, sort and topic only.
    return () => {
      task.cancel();
      seq.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, sort, topic]);

  /* ------------------------------------------------------------- Filters
   *
   * The same token grammar the web field uses, because the two clients share
   * `lib/feedSearchFilters`: `filter:photos`, `from:someone`, `min_likes:50`,
   * `since:2026-10-01`. Tapping a chip rewrites the query string, so the field
   * above stays the single source of truth and a searched link is portable
   * between the two apps.
   *
   * Only the post tab filters: People and Topics are local matches over a small
   * pool, where a like floor or a media flag would silently empty the list.
   */
  const parsed = useMemo(() => parseSearchQuery(input), [input]);
  const filters = activeFilterChips(parsed);

  /* Whether the DATABASE is applying these filters. Optimistic until the first
     search answers: warning on mount about a server that has not been asked
     yet would be wrong most of the time. When it turns false, the row says so
     rather than letting a filtered window pass for a full answer. */
  const [serverFiltering, setServerFiltering] = useState(isSearchFilteringServerSide);
  useEffect(() => subscribeSearchFiltering(() => setServerFiltering(isSearchFilteringServerSide())), []);

  /* Only the necessary filters get chips. The date/likes tokens
     (`since:2026-10-01`, `min_likes:50`) still parse from the query field
     and still appear as removable chips below when typed — they are power
     syntax, not primary UI, and seven quick chips plus topics plus sorts
     is what made this header a scattered three-line wrap. */
  const QUICK_FILTERS = useMemo(
    () => [
      { token: "filter:photos", label: "Photos", icon: "image-outline" as const },
      { token: "filter:polls", label: "Polls", icon: "stats-chart-outline" as const },
      { token: "filter:links", label: "Links", icon: "link-outline" as const },
      { token: "filter:verified", label: "Verified", icon: "checkmark-circle-outline" as const },
    ],
    []
  );

  const toggleFilter = useCallback((token: string) => {
    /* The two date presets are exclusive: two since-dates cannot both apply. */
    const base = token.startsWith("since:") ? clearFilterToken(input, "since") : input;
    const next = token.startsWith("since:") && !filters.some((chip) => chip.token === token)
      ? [base, token].filter(Boolean).join(" ")
      : toggleFilterToken(base, token);
    setInput(next);
  }, [filters, input]);

  const openPost = useCallback((post: FeedPost) => {
    router.push({ pathname: ROUTES.POST_DETAIL, params: { postId: post.id } });
  }, []);

  /* Same stable, item-bound handlers as the home feed: the search list's
     cards are the same memoized cell, and the engagement functions must not
     leak their changing identities into its props. */
  const cellActions = useHomePostCellActions({ gate, openPost, engagement });

  const renderResultPost = useCallback(
    ({ item }: { item: FeedPost }) => (
      <View style={styles.card}>
        <HomePostCell
          post={item}
          liked={engagement.liked[item.id] ?? Boolean(item.viewer_liked)}
          likeCount={engagement.likeCounts[item.id] ?? item.like_count ?? 0}
          replyCount={engagement.replyCounts[item.id] ?? item.reply_count ?? 0}
          onToggleLike={cellActions.onToggleLike}
          onOpen={cellActions.onOpen}
        />
      </View>
    ),
    [styles, engagement, cellActions]
  );

  const runRecent = useCallback((term: string) => {
    setInput(term);
  }, []);

  const clearInput = useCallback(() => {
    setInput("");
  }, []);

  const headerNote = useMemo(() => {
    if (!active) return null;
    if (query && topic) return `“${query}” in ${FEED_TOPICS.find((t) => t.key === topic)?.label ?? topic}`;
    if (query) return `Results for “${query}”`;
    return `${FEED_TOPICS.find((t) => t.key === topic)?.label ?? "Topic"} whispers`;
  }, [active, query, topic]);

  const renderIdle = () => (
    <View style={styles.idle}>
      {recent.length > 0 ? (
        <>
          <View style={styles.rowBetween}>
            <Text style={styles.sectionTitle}>Recent</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Clear recent searches" onPress={() => persistRecent([])} hitSlop={8}>
              <Text style={styles.linkText}>Clear all</Text>
            </Pressable>
          </View>
          {recent.map((term) => (
            <View key={term} style={styles.recentRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Search for ${term}`}
                onPress={() => runRecent(term)}
                style={styles.recentMain}
              >
                <Ionicons name="time-outline" size={16} color={COLORS.subtle} />
                <Text style={styles.recentText} numberOfLines={1}>{term}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove ${term} from recent searches`}
                onPress={() => persistRecent(removeRecentSearch(recent, term))}
                hitSlop={10}
              >
                <Ionicons name="close" size={16} color={COLORS.subtle} />
              </Pressable>
            </View>
          ))}
        </>
      ) : (
        <Text style={styles.hint}>Search whispers by words, or pick a topic above to browse.</Text>
      )}
    </View>
  );

  const listEmpty = () => {
    if (status === "loading") {
      return (
        <View style={styles.skeleton}>
          <SearchResultsSkeleton count={2} />
        </View>
      );
    }
    if (status === "error") {
      return (
        <View style={styles.stateBox}>
          <Text style={styles.stateText}>{errorText}</Text>
          <Pressable accessibilityRole="button" onPress={() => void load(0)} style={styles.retry}>
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      );
    }
    return (
      <View style={styles.stateBox}>
        <Text style={styles.stateTitle}>No whispers match</Text>
        <Text style={styles.stateText}>
          {query ? `Nothing public matches “${query}”${topic ? " in this topic" : ""}.` : "Nothing in this topic yet."}
        </Text>
      </View>
    );
  };

  return (
    <Screen edges={["top", "left", "right"]}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <BackButton onPress={() => router.back()} />
        <FrostPanel variant="regular" style={styles.searchField}>
          <Ionicons name="search-outline" size={17} color={COLORS.subtle} />
          <TextInput
            accessibilityLabel="Search whispers"
            value={input}
            onChangeText={setInput}
            placeholder="Search whispers"
            placeholderTextColor={COLORS.subtle}
            style={styles.input}
            returnKeyType="search"
            autoCorrect={false}
            autoCapitalize="none"
            maxLength={SEARCH_MAX_CHARS}
          />
          {input.length > 0 ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={clearInput} hitSlop={10}>
              <Ionicons name="close-circle" size={18} color={COLORS.subtle} />
            </Pressable>
          ) : null}
        </FrostPanel>
      </View>

      {/* ONE SEARCH, THREE KINDS OF ANSWER. X opens results on tabs because a
          person typing "love" may want the topic, and a person pasting a shared
          link wants that account; before this the only tab was whisper text. */}
      <View style={styles.tabs} accessibilityRole="tablist">
        {SEARCH_TABS.map((option) => {
          const selected = option.key === tab;
          return (
            <Pressable
              key={option.key}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={`${option.label} results`}
              onPress={() => setTab(option.key)}
              style={[styles.tab, selected && styles.tabOn]}
            >
              <Text style={[styles.tabText, selected && styles.tabTextOn]}>{option.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {tab === "top" ? (
      <View style={styles.filterBlock}>
        {/* ONE ROW, THREE GROUPS — the X pattern. Sort (Top/Latest), then
            the content filters, then topics, separated by hairlines in a
            single horizontally scrolling line at one chip height. This
            replaces four stacked blocks (tabs, quick filters, a sort
            segment, a wrapping topic grid) that pushed the first result
            down the screen and read as scattered. Active query tokens keep
            their removable-chip row underneath, only while they exist. */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
          {SORTS.map((option) => {
            const selected = option.key === sort;
            return (
              <Pressable
                key={option.key}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={`${option.label} sort`}
                onPress={() => setSort(option.key)}
                style={[styles.chip, selected && styles.chipOn]}
              >
                <Text style={[styles.chipText, selected && styles.chipTextOn]}>{option.label}</Text>
              </Pressable>
            );
          })}
          <View style={styles.filterDivider} />
          {QUICK_FILTERS.map((item) => {
            const on = filters.some((chip) => chip.token === item.token);
            return (
              <Pressable
                key={item.token}
                accessibilityRole="button"
                accessibilityLabel={`${item.label} filter`}
                accessibilityState={{ selected: on }}
                onPress={() => toggleFilter(item.token)}
                style={[styles.chip, on && styles.chipOn]}
              >
                <Ionicons name={item.icon} size={13} color={on ? COLORS.contrast : COLORS.subtle} />
                <Text style={[styles.chipText, on && styles.chipTextOn]}>{item.label}</Text>
              </Pressable>
            );
          })}
          <View style={styles.filterDivider} />
          {FEED_TOPICS.map((item) => {
            const selected = item.key === topic;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="button"
                accessibilityLabel={`Topic ${item.label}`}
                accessibilityState={{ selected }}
                onPress={() => setTopic(selected ? null : item.key)}
                style={[styles.chip, selected && styles.chipOn]}
              >
                <Text style={[styles.chipText, selected && styles.chipTextOn]}>{item.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        {filters.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
            {filters.map((chip) => (
              <Pressable
                key={chip.key}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${chip.label} filter`}
                onPress={() => setInput(clearFilterToken(input, chip.key))}
                style={styles.activeFilter}
              >
                <Text style={styles.activeFilterText}>{chip.label}</Text>
                <Ionicons name="close" size={12} color={COLORS.purple} />
              </Pressable>
            ))}
          </ScrollView>
        ) : null}
        {parsed.invalid.length > 0 ? (
          <Text style={styles.filterError}>
            {parsed.invalid.join(", ")} isn’t a filter we can read — use a date like 2026-10-01 or a whole number of likes.
          </Text>
        ) : null}
        {filters.length > 0 && !serverFiltering ? (
          <Text style={styles.filterWindow}>
            Filters cover the posts loaded so far — this server hasn’t had the search update applied.
          </Text>
        ) : null}
        {headerNote ? <Text style={styles.note}>{headerNote}</Text> : null}
      </View>
      ) : null}

      {tab === "people" ? (
        <FlashList
          estimatedItemSize={72}
          drawDistance={600}
          data={active ? peopleResults : []}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            !active ? (
              <View style={styles.stateBox}>
                <Text style={styles.stateTitle}>Find a person</Text>
                <Text style={styles.stateText}>
                  Type the name you know them by — the one shown on their posts. You can also paste a shared
                  profile link to go straight to that account.
                </Text>
              </View>
            ) : poolState === "loading" || poolState === "idle" ? (
              <View style={styles.skeleton}>
                <SearchResultsSkeleton count={4} />
              </View>
            ) : peopleResults.length === 0 ? (
              <View style={styles.stateBox}>
                <Text style={styles.stateTitle}>Nobody matches</Text>
                <Text style={styles.stateText}>
                  {poolState === "error"
                    ? "The people list could not be loaded. Check your connection and try again."
                    : `No account in the recent people list is called “${query}”. Try the name as it appears on their posts, or find them in Discover.`}
                </Text>
                <Pressable accessibilityRole="button" onPress={() => returnToTab("discover")} style={styles.retry}>
                  <Text style={styles.retryText}>Open Discover</Text>
                </Pressable>
              </View>
            ) : null
          }
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open ${item.name}${item.friend ? ", a friend" : ""}`}
              onPress={() => router.push({ pathname: "/u", params: { userId: item.id } })}
              style={styles.personRow}
            >
              <Avatar authorId={item.id} size={40} />
              <View style={styles.personText}>
                <View style={styles.personNameRow}>
                  <Text style={styles.personName} numberOfLines={1}>{item.name}</Text>
                  {item.friend ? <Text style={styles.personTag}>Friend</Text> : null}
                </View>
                <Text style={styles.personHint}>Whisper name — tap to open the profile</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={COLORS.subtle} />
            </Pressable>
          )}
        />
      ) : null}

      {tab === "topics" ? (
        <FlashList
          estimatedItemSize={72}
          drawDistance={600}
          data={active ? topicResults : FEED_TOPICS.slice(0, TOPIC_RESULT_LIMIT)}
          keyExtractor={(item) => item.key}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={
            <Text style={styles.note}>
              {active ? "Live whispers under each topic, from the last 24 hours." : "Every topic in Whisper."}
            </Text>
          }
          ListEmptyComponent={
            <View style={styles.stateBox}>
              <Text style={styles.stateTitle}>No topic matches</Text>
              <Text style={styles.stateText}>Topics are a fixed set of eight. Try one word, or clear the field.</Text>
            </View>
          }
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open the ${item.label} topic`}
              onPress={() => router.push({ pathname: "/topic/[topic]", params: { topic: item.key } })}
              style={styles.topicRowItem}
            >
              <Text style={styles.topicEmoji}>{item.emoji}</Text>
              <Text style={styles.topicLabel}>{item.label}</Text>
              <Ionicons name="chevron-forward" size={16} color={COLORS.subtle} />
            </Pressable>
          )}
        />
      ) : null}

      {tab === "top" ? (!active ? (
        renderIdle()
      ) : (
        <FlashList
          estimatedItemSize={72}
          drawDistance={600}
          data={results}
          keyExtractor={postKeyId}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={listEmpty}
          ListFooterComponent={loadingMore ? <Shimmer height={80} borderRadius={16} /> : null}
          onEndReachedThreshold={0.6}
          onEndReached={() => {
            if (hasMore && !loadingMore && status === "ready") void load(fetched.current);
          }}
          renderItem={renderResultPost}
        />
      )) : null}
    </Screen>
  );
}

function makeStyles() {
  return StyleSheet.create({
    tabs: { flexDirection: "row", gap: 6, paddingHorizontal: 16, paddingBottom: 8 },
    tab: {
      paddingHorizontal: 14,
      paddingVertical: 7,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: GLASS.card.border,
      backgroundColor: GLASS.buttonSecondary.bg,
    },
    tabOn: { borderColor: COLORS.violet, backgroundColor: COLORS.violet },
    tabText: { color: COLORS.textSoft, fontSize: 13, fontWeight: "700" },
    tabTextOn: { color: COLORS.contrast },
    personRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 10,
    },
    personText: { flex: 1 },
    personNameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    personName: { color: COLORS.text, fontSize: 15, fontWeight: "700", flexShrink: 1 },
    personTag: {
      color: COLORS.cyan,
      fontSize: 11,
      fontWeight: "800",
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: COLORS.cyan,
    },
    personHint: { color: COLORS.subtle, fontSize: 12, marginTop: 2 },
    topicRowItem: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12 },
    topicEmoji: { fontSize: 18 },
    topicLabel: { color: COLORS.text, fontSize: 15, fontWeight: "600", flex: 1 },
    header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingBottom: 8 },
    searchField: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      height: 44,
      borderRadius: RADIUS.lg,
      paddingHorizontal: 12,
    },
    input: { flex: 1, color: COLORS.text, fontSize: 16, paddingVertical: 0 },
    /* The hairline between chip groups in the one-row header. */
    filterDivider: {
      width: StyleSheet.hairlineWidth,
      height: 20,
      alignSelf: "center",
      backgroundColor: GLASS.card.border,
      marginHorizontal: 4,
    },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      height: 34,
      paddingHorizontal: 13,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: GLASS.card.border,
      backgroundColor: GLASS.buttonSecondary.bg,
    },
    /* The filter block sits between the tabs and the sort row. It scrolls
       horizontally rather than wrapping: seven chips wrapped to three lines
       would push the first result below the fold on a small phone. */
    filterBlock: { paddingTop: 8, gap: 8 },
    filterRow: { gap: 8, paddingHorizontal: 16 },
    activeFilter: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: "rgba(183,160,255,0.14)",
    },
    activeFilterText: { color: COLORS.purple, fontSize: 11.5, fontWeight: "800" },
    filterError: { color: COLORS.warning, fontSize: 11.5, paddingHorizontal: 16 },
    /* Muted, not a warning: the search works, it is simply narrower than the
       person asked for. Same measure as `filterError` so the row's height does
       not jump between the two messages. */
    filterWindow: { color: COLORS.subtle, fontSize: 11, lineHeight: 16, fontWeight: "600" },
    chipOn: { borderColor: COLORS.violet, backgroundColor: COLORS.violet },
    chipText: { color: COLORS.textSoft, fontSize: 12, fontWeight: "700" },
    chipTextOn: { color: COLORS.contrast },
    note: { color: COLORS.subtle, fontSize: 12 },
    idle: { paddingHorizontal: 16, paddingTop: 12, gap: 6 },
    rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 },
    sectionTitle: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
    linkText: { color: COLORS.cyan, fontSize: 13, fontWeight: "700" },
    recentRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: GLASS.card.border,
    },
    recentMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
    recentText: { color: COLORS.text, fontSize: 15, flexShrink: 1 },
    hint: { color: COLORS.subtle, fontSize: 14, lineHeight: 20, paddingTop: 8 },
    list: { paddingHorizontal: 16, gap: 12, paddingTop: 8 },
    card: { marginBottom: 12 },
    skeleton: { gap: 12 },
    stateBox: { paddingVertical: 36, alignItems: "center", gap: 8 },
    stateTitle: { color: COLORS.text, fontSize: 16, fontWeight: "800" },
    stateText: { color: COLORS.subtle, fontSize: 14, textAlign: "center", lineHeight: 20, paddingHorizontal: 24 },
    retry: {
      marginTop: 6,
      paddingHorizontal: 16,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: COLORS.violet,
    },
    retryText: { color: COLORS.contrast, fontSize: 13, fontWeight: "800" },
  });
}
