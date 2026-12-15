import { FEED_BUDGET } from "@/lib/feedPerformance";
import { PopupTextInput } from "@/components/PopupTextInput";
import { FittedEmoji } from "@/components/ui/FittedEmoji";
import { emojiSafeLineHeight } from "@/lib/emojiFit";
import { useFeedImpressions } from "@/lib/useFeedImpressions";
import { peekSearchPage, searchCacheKey, searchPeoplePage, searchPosts, type SearchCursor } from "@/lib/premiumSearch";
import { parsePremiumSearch, clearPremiumFilter } from "@/lib/premiumSearchCore";
import { SearchHighlight } from "@/components/SearchHighlight";
import { FlashList } from "@shopify/flash-list";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router, useLocalSearchParams } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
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
import { vibrate } from "@/lib/haptics";
import { FEED_TOPICS, isSearchFilteringServerSide, subscribeSearchFiltering } from "@/lib/feed";
import { SEARCH_MAX_CHARS, normalizeSearchQuery, parseRecentSearches, pushRecentSearch, removeRecentSearch } from "@/lib/feedSearchCore";
import { activeFilterChips, calendarDate, setFilterField, toggleFilterToken } from "@/lib/feedSearchFilters";
import { useFeedEngagement } from "@/lib/useFeedEngagement";
import { Avatar } from "@/components/Avatar";
import { SEARCH_TABS, matchTopics, type SearchTabKey } from "@/lib/searchCore";
import { returnToTab } from "@/lib/navigationActions";
import { useSession } from "@/lib/session";
import { COLORS, GLASS, GRADIENT_COLORS, useStyles } from "@/lib/theme";
import type { FeedPost } from "@/lib/types";

const PAGE = 20;
const DEBOUNCE_MS = 250;
const RECENT_KEY = "whisper:feed-search-recent:v1";

/** Bound retained row metadata while the server searches the full index. */
const MAX_SEARCH_ROWS = FEED_BUDGET.rows;
const clearFilterToken = clearPremiumFilter;
const TOPIC_RESULT_LIMIT = 6;

/** The web's date presets: one `since:` token, mutually exclusive. */
const DAY_FILTERS = [
  { days: 0, label: "Today" },
  { days: 6, label: "This week" },
  { days: 29, label: "This month" },
] as const;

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
  const { userId } = useSession();
  const { gate } = useSignInGate();
  const engagement = useFeedEngagement(userId);
  const impressions = useFeedImpressions();

  const [tab, setTab] = useState<SearchTabKey>("top");
  const { q } = useLocalSearchParams<{ q?: string | string[] }>();
  const initialQuery = (typeof q === "string" ? q : q?.[0] ?? "").slice(0, 250);
  const [input, setInput] = useState(initialQuery);
  useEffect(() => { setInput(initialQuery); }, [initialQuery]);
  const sort = tab === "latest" ? "new" as const : "trending" as const;
  const postTab = tab === "top" || tab === "latest" || tab === "media";
  const [topic, setTopic] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [results, setResults] = useState<FeedPost[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [authorDraft, setAuthorDraft] = useState("");
  const [likesDraft, setLikesDraft] = useState("");
  const [sinceDraft, setSinceDraft] = useState("");
  const [untilDraft, setUntilDraft] = useState("");
  const [moreError, setMoreError] = useState<string | null>(null);
  /* Pressing the keyboard's search key must not wait out the debounce. The
     submitted text wins only while the field still holds it. */
  const [submitted, setSubmitted] = useState<string | null>(null);

  const paging = useRef(false);
  const normalizedInput = normalizeSearchQuery(input);
  const debouncedQuery = useDebounced(normalizedInput, DEBOUNCE_MS);
  const query = submitted === normalizedInput ? submitted : debouncedQuery;
  const active = query.length > 0 || topic !== null || tab === "media";
  const recentKey = `${RECENT_KEY}:${userId ?? "guest"}`;
  const liveKey = useRef("");
  liveKey.current = JSON.stringify([userId, normalizeSearchQuery(input), sort, topic, tab]);
  const postController = useRef<AbortController | null>(null);
  const postCursor = useRef<SearchCursor | null>(null);
  const retainedPosts = useRef<FeedPost[]>([]);
  const peopleController = useRef<AbortController | null>(null);
  const peopleCursor = useRef<SearchCursor | null>(null);
  const peoplePaging = useRef(false);
  const [peopleHasMore, setPeopleHasMore] = useState(false);
  const [peopleLoadingMore, setPeopleLoadingMore] = useState(false);
  const [peoplePageError, setPeoplePageError] = useState(false);
  const peopleLiveKey = useRef("");
  peopleLiveKey.current = JSON.stringify([userId, parsePremiumSearch(normalizeSearchQuery(input)).text, tab === "topics"]);
  const peopleTerm = parsePremiumSearch(query).text;
  const peopleQueryKey = JSON.stringify([userId, peopleTerm, tab === "topics"]);

  // Search the server index after the shared debounce; late replies cannot replace newer results.
  const [poolState, setPoolState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [peopleResults, setPeopleResults] = useState<{ id: string; name: string; friend?: boolean }[]>([]);
  const peopleRequest = useRef(0);
  useEffect(() => {
    const request = ++peopleRequest.current;
    const key = peopleQueryKey;
    const controller = new AbortController(); peopleController.current?.abort(); peopleController.current = controller;
    peopleCursor.current = null; peoplePaging.current = false; setPeopleLoadingMore(false); setPeoplePageError(false);
    if (!peopleTerm || !userId || tab === "topics") { setPeopleResults([]); setPoolState("idle"); setPeopleHasMore(false); return; }
    setPoolState("loading");
    void searchPeoplePage(peopleTerm, null, controller.signal, PAGE).then(page => {
      if (request !== peopleRequest.current || key !== peopleLiveKey.current) return;
      setPeopleResults(page.rows); peopleCursor.current = page.cursor; setPeopleHasMore(page.hasMore); setPoolState("ready");
    }).catch(() => {
      if (!controller.signal.aborted && request === peopleRequest.current && key === peopleLiveKey.current) setPoolState("error");
    });
    return () => { controller.abort(); peopleRequest.current++; };
  // Sort and post-topic changes do not change the people index query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peopleQueryKey]);
  const loadMorePeople = async () => {
    if (peoplePaging.current || !peopleHasMore || !peopleCursor.current) return;
    const key = peopleQueryKey;
    if (key !== peopleLiveKey.current) return;
    const request = peopleRequest.current;
    peoplePaging.current = true; setPeopleLoadingMore(true); setPeoplePageError(false);
    try {
      const page = await searchPeoplePage(peopleTerm, peopleCursor.current, peopleController.current?.signal);
      if (key !== peopleLiveKey.current || request !== peopleRequest.current) return;
      peopleCursor.current = page.cursor;
      setPeopleResults(previous => {
        const known = new Set(previous.map(row => row.id));
        return [...previous, ...page.rows.filter(row => !known.has(row.id))].slice(-MAX_SEARCH_ROWS);
      });
      setPeopleHasMore(page.hasMore);
    } catch { if (request === peopleRequest.current && key === peopleLiveKey.current) setPeoplePageError(true); }
    finally { if (request === peopleRequest.current) { peoplePaging.current = false; setPeopleLoadingMore(false); } }
  };

  /* Topics are local data: no request, no debounce, no empty flash. */
  const topicResults = useMemo(() => matchTopics(query, FEED_TOPICS, TOPIC_RESULT_LIMIT), [query]);

  /* Every request gets a number. Only the newest may write results, so a slow
     older response cannot overwrite what the user is looking at now. */
  const seq = useRef(0);
  const fetched = useRef(0);

  useEffect(() => {
    let cancelled = false;
    setRecent([]);
    AsyncStorage.getItem(recentKey)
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
  }, [recentKey]);

  const persistRecent = useCallback((next: string[]) => {
    setRecent(next);
    AsyncStorage.setItem(recentKey, JSON.stringify(next)).catch(() => {
      /* Not saved this time; the in-memory list still works for this visit. */
    });
  }, [recentKey]);

  const load = useCallback(
    async (offset: number) => {
      const append = offset > 0;
      const key = JSON.stringify([userId, query, sort, topic, tab]);
      if (key !== liveKey.current || (append && paging.current)) return;
      const id = ++seq.current;
      paging.current = true;
      postController.current?.abort();
      const controller = new AbortController(); postController.current = controller;
      if (!append) postCursor.current = null;
      setErrorText(null);
      if (append) setLoadingMore(true);
      else {
        setStatus("loading");
        setErrorText(null);
      }
      try {
        const cached = !append ? peekSearchPage(searchCacheKey(userId, query, sort, topic, tab === "media")) : null;
        if (cached) { retainedPosts.current = cached.rows; setResults(cached.rows); }
        const page = await searchPosts({ query, sort, topic, media: tab === "media", owner: userId,
          cursor: postCursor.current, signal: controller.signal, offset });
        if (id !== seq.current || key !== liveKey.current) return;
        postCursor.current = page.cursor;
        setServerFiltering(page.indexed);
        const rows = page.rows;
        fetched.current = append ? fetched.current + rows.length : rows.length;
        const previous = append ? retainedPosts.current : [];
        const seen = new Set(previous.map(row => row.id));
        const next = [...previous, ...rows.filter(row => !seen.has(row.id))].slice(-MAX_SEARCH_ROWS);
        retainedPosts.current = next; setResults(next);
        setHasMore(page.hasMore);
        engagement.seed(rows, userId ?? "");
        setStatus("ready");
        if (!append && query) persistRecent(pushRecentSearch(recent, query));
      } catch {
        if (controller.signal.aborted || id !== seq.current || key !== liveKey.current) return;
        if (append) { setStatus("ready"); setErrorText("Couldn’t load more results. Tap to retry."); }
        else {
          setStatus("error");
          setErrorText("Couldn't load whispers. Check your connection and try again.");
        }
      } finally {
        if (id === seq.current) { paging.current = false; setLoadingMore(false); }
      }
    },
    // `engagement` is a fresh object each render; only its stable seed is needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sort, topic, query, tab, userId, recent, persistRecent, engagement.seed]
  );

  useEffect(() => {
    /* The search landing page doubles as a discovery feed: Top and Latest
       browse public posts even before a query is entered, matching the web
       search page's explore-first experience. Other result types still wait
       for a meaningful search/filter. */
    const browsePosts = tab === "top" || tab === "latest";
    if ((!active && !browsePosts) || !postTab) {
      seq.current++;
      setResults([]); retainedPosts.current = [];
      paging.current = false;
      setStatus("idle");
      setHasMore(false);
      return;
    }
    paging.current = false;
    /* Start on this tick, not when the runtime next reports idle. The landing
       page is a browse feed; waiting for idle made the first search feel like
       it had ignored the tap. */
    void load(0);
    // Runs on the debounced query, sort and topic only.
    return () => {
      postController.current?.abort();
      seq.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, sort, topic, tab, userId]);

  /* ------------------------------------------------------------- Filters
   *
   * The same token grammar the web field uses, because the two clients share
   * `lib/feedSearchFilters`: `filter:photos`, `from:someone`, `min_likes:50`,
   * `since:2026-10-01`. Tapping a chip rewrites the query string, so the field
   * above stays the single source of truth and a searched link is portable
   * between the two apps.
   *
   * Only post tabs use post filters. People searches its own server index;
   * Topics matches the fixed topic catalogue.
   */
  const parsed = useMemo(() => parsePremiumSearch(input), [input]);
  const highlightTerms = useMemo(() => parsePremiumSearch(query).highlightTerms, [query]);
  const filters = activeFilterChips(parsed);

  /* Whether the DATABASE is applying these filters. Optimistic until the first
     search answers: warning on mount about a server that has not been asked
     yet would be wrong most of the time. When it turns false, the row says so
     rather than letting a filtered window pass for a full answer. */
  const [serverFiltering, setServerFiltering] = useState(isSearchFilteringServerSide);
  useEffect(
    () => subscribeSearchFiltering(() => setServerFiltering(isSearchFilteringServerSide())),
    []
  );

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
      { token: "min_likes:50", label: "50+ likes", icon: "heart-outline" as const },
    ],
    []
  );

  const toggleFilter = useCallback((token: string) => {
    vibrate("tap");
    /* The two date presets are exclusive: two since-dates cannot both apply. */
    const base = token.startsWith("since:") ? clearFilterToken(input, "since") : input;
    const next = token.startsWith("since:") && !filters.some((chip) => chip.token === token)
      ? [base, token].filter(Boolean).join(" ")
      : toggleFilterToken(base, token);
    setInput(next);
  }, [filters, input]);

  const openMore = useCallback(() => {
    vibrate("tap");
    if (!moreOpen) {
      setAuthorDraft(parsed.author ?? "");
      setLikesDraft(parsed.minLikes === null ? "" : String(parsed.minLikes));
      setSinceDraft(parsed.since ? parsed.since.slice(0, 10) : "");
      setUntilDraft(parsed.until ? new Date(Date.parse(parsed.until) - 1).toISOString().slice(0, 10) : "");
      setMoreError(null);
    }
    setMoreOpen((open) => !open);
  }, [moreOpen, parsed.author, parsed.minLikes, parsed.since, parsed.until]);

  /* The web's "More" panel writes the same tokens the field parses, so the
     chips and the text can never disagree. */
  const applyMore = useCallback(() => {
    const date = (value: string) => {
      const text = value.trim();
      if (!text) return null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(Date.parse(text))) return "invalid";
      return text;
    };
    const since = date(sinceDraft), until = date(untilDraft);
    if (since === "invalid" || until === "invalid") {
      setMoreError("Use a date like 2026-10-01.");
      return;
    }
    const handle = authorDraft.trim().replace(/^@/, "");
    const likes = likesDraft.trim();
    if (likes && !/^\d+$/.test(likes)) {
      setMoreError("Minimum likes must be a whole number.");
      return;
    }
    let next = setFilterField(input, "author", handle ? `from:${handle}` : null);
    next = setFilterField(next, "minLikes", likes ? `min_likes:${likes}` : null);
    next = setFilterField(next, "since", since ? `since:${since}` : null);
    next = setFilterField(next, "until", until ? `until:${until}` : null);
    setInput(next);
    setMoreOpen(false);
    setMoreError(null);
    vibrate("tap");
  }, [authorDraft, input, likesDraft, sinceDraft, untilDraft]);

  const clearMore = useCallback(() => {
    vibrate("tap");
    let next = setFilterField(input, "author", null);
    next = setFilterField(next, "minLikes", null);
    next = setFilterField(next, "since", null);
    next = setFilterField(next, "until", null);
    setInput(next);
    setAuthorDraft(""); setLikesDraft(""); setSinceDraft(""); setUntilDraft("");
    setMoreError(null);
    setMoreOpen(false);
  }, [input]);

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
          searchTerms={highlightTerms}
          myId={userId}
          reposted={engagement.reposted[item.id]}
          repostCount={engagement.repostCounts[item.id]}
          imageState={engagement.imageStates[item.id]}
          openImageUri={engagement.imageUris[item.id]}
          pollCounts={engagement.pollCounts[item.id]}
          pollChoice={engagement.pollChoices[item.id]}
          pollPending={engagement.pollPending[item.id]}
          onToggleRepost={cellActions.onToggleRepost}
          onOpenPhoto={cellActions.onOpenPhoto}
          onVote={cellActions.onVote}
          onToggleLike={cellActions.onToggleLike}
          onOpen={cellActions.onOpen}
        />
      </View>
    ),
    [styles, userId, highlightTerms, engagement.liked, engagement.likeCounts, engagement.replyCounts, engagement.reposted, engagement.repostCounts, engagement.imageStates, engagement.imageUris, engagement.pollCounts, engagement.pollChoices, engagement.pollPending, cellActions]
  );

  const runRecent = useCallback((term: string) => {
    vibrate("tap");
    setInput(term);
  }, []);

  const clearInput = useCallback(() => {
    vibrate("tap");
    setInput("");
  }, []);

  const visibleTopics = useMemo(
    () => FEED_TOPICS.filter((item) => !query || `${item.label} ${item.key}`.toLowerCase().includes(query.toLowerCase())),
    [query]
  );

  const headerNote = useMemo(() => {
    if (!active) return null;
    if (query && topic) return `“${query}” in ${FEED_TOPICS.find((t) => t.key === topic)?.label ?? topic}`;
    if (query) return `Results for “${query}”`;
    return `${FEED_TOPICS.find((t) => t.key === topic)?.label ?? "Topic"} whispers`;
  }, [active, query, topic]);

  const renderIdle = () => (
    <View style={styles.discovery}>
      <View style={styles.intro}>
        <View style={styles.introIcon}>
          <Ionicons name="search-outline" size={22} color={COLORS.purple} />
        </View>
        <View style={styles.introCopy}>
          <Text style={styles.introTitle}>Find your next conversation</Text>
          <Text style={styles.introBody}>Search whispers, people and topics. Use the filters to narrow things down.</Text>
        </View>
      </View>

      {recent.length > 0 ? (
        <View style={styles.recentSection}>
          <View style={styles.rowBetween}>
            <Text style={styles.sectionTitle}>Recent searches</Text>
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
        </View>
      ) : null}

      <View style={styles.topicExplore}>
        <Text style={styles.sectionTitle}>Explore topics</Text>
        <View style={styles.topicChips}>
          {visibleTopics.map((item) => (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              accessibilityLabel={`Explore ${item.label} whispers`}
              onPress={() => { vibrate("tap"); setTopic(item.key); }}
              style={styles.topicChip}
            >
              <FittedEmoji emoji={item.emoji} size={17} maxBox={22} />
              <Text style={styles.topicChipText}>{item.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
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
        <Text style={styles.stateTitle}>{query || topic ? "No whispers match" : "Nothing here yet"}</Text>
        <Text style={styles.stateText}>
          {query ? `Nothing public matches “${query}”${topic ? " in this topic" : ""}.` : topic ? "Nothing in this topic yet." : "There are no public whispers to explore right now."}
        </Text>
      </View>
    );
  };

  return (
    <Screen edges={["top", "left", "right"]}>
      <View style={[styles.titleBar, { paddingTop: insets.top + 8 }]}>
        <BackButton onPress={() => router.back()} />
        <View style={styles.titleCopy}>
          <Text style={styles.pageTitle}>Search whispers</Text>
          <Text style={styles.pageSubtitle}>Find posts and topics</Text>
        </View>
      </View>

      <View style={styles.searchWrap}>
        <FrostPanel variant="regular" style={styles.searchField}>
          <Ionicons name="search-outline" size={19} color={COLORS.subtle} />
          <PopupTextInput
            accessibilityLabel="Search posts or anonymous people"
            value={input}
            onChangeText={setInput}
            placeholder="Search whispers"
            placeholderTextColor={COLORS.subtle}
            style={styles.input}
            returnKeyType="search"
            onSubmitEditing={() => {
              vibrate("tap");
              const next = normalizeSearchQuery(input);
              setSubmitted(next);
              /* A changed query reloads through the effect; the same query
                 still needs an explicit refresh. */
              if (next === query && active && postTab) void load(0);
            }}
            autoCorrect={false}
            autoCapitalize="none"
            autoFocus
            maxLength={SEARCH_MAX_CHARS}
          />
          {input.length > 0 ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={clearInput} hitSlop={10}>
              <Ionicons name="close-circle" size={18} color={COLORS.subtle} />
            </Pressable>
          ) : null}
        </FrostPanel>
      </View>

      {postTab ? (
        <View style={styles.filterBlock}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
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
                  <Ionicons name={item.icon} size={15} color={on ? COLORS.contrast : COLORS.subtle} />
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{item.label}</Text>
                </Pressable>
              );
            })}
            {DAY_FILTERS.map((day) => {
              const token = `since:${calendarDate(day.days)}`;
              const on = parsed.since?.slice(0, 10) === calendarDate(day.days);
              return (
                <Pressable
                  key={day.label}
                  accessibilityRole="button"
                  accessibilityLabel={`${day.label} filter`}
                  accessibilityState={{ selected: on }}
                  onPress={() => toggleFilter(token)}
                  style={[styles.chip, on && styles.chipOn]}
                >
                  <Ionicons name="calendar-outline" size={15} color={on ? COLORS.contrast : COLORS.subtle} />
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{day.label}</Text>
                </Pressable>
              );
            })}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="More search filters"
              accessibilityState={{ expanded: moreOpen }}
              onPress={openMore}
              style={[styles.chip, moreOpen && styles.chipOn]}
            >
              <Ionicons name="options-outline" size={15} color={moreOpen ? COLORS.contrast : COLORS.subtle} />
              <Text style={[styles.chipText, moreOpen && styles.chipTextOn]}>More</Text>
            </Pressable>
          </ScrollView>
          {moreOpen ? (
            <View style={styles.morePanel}>
              <View style={styles.moreGrid}>
                <View style={styles.moreField}>
                  <Text style={styles.moreLabel}>From</Text>
                  <PopupTextInput
                    accessibilityLabel="Filter by author username"
                    value={authorDraft}
                    onChangeText={setAuthorDraft}
                    placeholder="username"
                    placeholderTextColor={COLORS.subtle}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.moreInput}
                  />
                </View>
                <View style={styles.moreField}>
                  <Text style={styles.moreLabel}>Min likes</Text>
                  <PopupTextInput
                    accessibilityLabel="Minimum likes"
                    value={likesDraft}
                    onChangeText={setLikesDraft}
                    placeholder="0"
                    placeholderTextColor={COLORS.subtle}
                    keyboardType="number-pad"
                    style={styles.moreInput}
                  />
                </View>
                <View style={styles.moreField}>
                  <Text style={styles.moreLabel}>Since</Text>
                  <PopupTextInput
                    accessibilityLabel="Since date"
                    value={sinceDraft}
                    onChangeText={setSinceDraft}
                    placeholder="2026-10-01"
                    placeholderTextColor={COLORS.subtle}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.moreInput}
                  />
                </View>
                <View style={styles.moreField}>
                  <Text style={styles.moreLabel}>Until</Text>
                  <PopupTextInput
                    accessibilityLabel="Until date"
                    value={untilDraft}
                    onChangeText={setUntilDraft}
                    placeholder="2026-10-07"
                    placeholderTextColor={COLORS.subtle}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.moreInput}
                  />
                </View>
              </View>
              {moreError ? <Text style={styles.filterError}>{moreError}</Text> : null}
              <View style={styles.moreActions}>
                <Pressable accessibilityRole="button" accessibilityLabel="Clear advanced filters" onPress={clearMore} style={styles.moreGhost}>
                  <Text style={styles.moreGhostText}>Clear</Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel="Apply advanced filters" onPress={applyMore} style={styles.moreApply}>
                  <Text style={styles.moreApplyText}>Apply</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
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
          {filters.length > 0 && status === "ready" && !serverFiltering ? (
            <Text style={styles.filterWindow}>
              Basic matching is available. Advanced matching is temporarily unavailable.
            </Text>
          ) : null}
          {headerNote ? <Text style={styles.note}>{headerNote}</Text> : null}
        </View>
      ) : null}

      <View style={styles.sortWrap} accessibilityRole="tablist">
        <View style={styles.sortSegment}>
          {SEARCH_TABS.filter((option) => option.key === "top" || option.key === "latest").map((option) => {
            const selected = option.key === tab;
            return (
              <Pressable
                key={option.key}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={`${option.label} results`}
                onPress={() => { vibrate("tap"); setTab(option.key); }}
                style={[styles.sortTab, selected && styles.sortTabOn]}
              >
                {selected ? <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} /> : null}
                <Text style={[styles.sortText, selected && styles.sortTextOn]}>{option.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.categoryRow} accessibilityRole="tablist">
        {SEARCH_TABS.filter((option) => option.key === "people" || option.key === "media" || option.key === "topics").map((option) => {
          const selected = option.key === tab;
          const icon = option.key === "people" ? "people-outline" : option.key === "media" ? "images-outline" : "pricetag-outline";
          return (
            <Pressable
              key={option.key}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={`${option.label} results`}
              onPress={() => { vibrate("tap"); setTab(option.key); }}
              style={[styles.categoryTab, selected && styles.categoryTabOn]}
            >
              <Ionicons name={icon} size={14} color={selected ? COLORS.purple : COLORS.subtle} />
              <Text style={[styles.categoryText, selected && styles.categoryTextOn]}>{option.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {tab === "people" ? (
        <FlashList
          drawDistance={FEED_BUDGET.drawDistance}
          maxItemsInRecyclePool={FEED_BUDGET.recyclePool}
          data={active ? peopleResults : []}
          onEndReachedThreshold={0.6}
          onEndReached={() => { if (poolState === "ready" && !peoplePageError) void loadMorePeople(); }}
          ListFooterComponent={peopleLoadingMore ? <Shimmer height={52} borderRadius={10} /> : peoplePageError ? <Pressable accessibilityRole="button" style={styles.retry} onPress={() => void loadMorePeople()}><Text style={styles.retryText}>Couldn’t load more people. Tap to retry.</Text></Pressable> : !peopleHasMore && peopleResults.length ? <Text style={styles.note}>You’ve reached the end of these results.</Text> : null}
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
                    : `No anonymous name matches “${query}”. Try a shorter name or check the spelling.`}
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
                  <Text style={styles.personName} numberOfLines={1}><SearchHighlight text={item.name} terms={highlightTerms} /></Text>
                  {item.friend ? <Text style={styles.personTag}>Friend</Text> : null}
                </View>
                <Text style={styles.personHint}>Anonymous profile</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={COLORS.subtle} />
            </Pressable>
          )}
        />
      ) : null}

      {tab === "topics" ? (
        <FlashList
          drawDistance={FEED_BUDGET.drawDistance}
          maxItemsInRecyclePool={FEED_BUDGET.recyclePool}
          data={active ? topicResults : FEED_TOPICS}
          keyExtractor={(item) => item.key}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={
            <Text style={styles.note}>
              {active ? "Live whispers under each topic, from the last week." : "Every topic in Whisper."}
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
              <FittedEmoji emoji={item.emoji} size={22} maxBox={40} />
              <Text style={styles.topicLabel}>{item.label}</Text>
              <Ionicons name="chevron-forward" size={16} color={COLORS.subtle} />
            </Pressable>
          )}
        />
      ) : null}

      {postTab ? (
        <FlashList
          drawDistance={FEED_BUDGET.drawDistance}
          maxItemsInRecyclePool={FEED_BUDGET.recyclePool}
          data={results}
          keyExtractor={postKeyId}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={(
            <View>
              {!active ? renderIdle() : null}
              {query && peopleResults.length > 0 ? (
                <View style={styles.peoplePreview}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.sectionTitle}>People</Text>
                    <Pressable accessibilityRole="button" onPress={() => setTab("people")}>
                      <Text style={styles.linkText}>See all</Text>
                    </Pressable>
                  </View>
                  {peopleResults.slice(0, 3).map(person => (
                    <Pressable key={person.id} style={styles.personRow}
                      accessibilityRole="button" accessibilityLabel={`Open ${person.name}`}
                      onPress={() => router.push({ pathname: "/u", params: { userId: person.id } })}>
                      <Avatar authorId={person.id} size={32} />
                      <Text style={styles.personName}><SearchHighlight text={person.name} terms={highlightTerms} /></Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </View>
          )}
          ListEmptyComponent={listEmpty}
          ListFooterComponent={loadingMore ? <Shimmer height={80} borderRadius={16} /> : errorText && results.length ? <Pressable accessibilityRole="button" style={styles.retry} onPress={() => void load(fetched.current)}><Text style={styles.retryText}>{errorText}</Text></Pressable> : !hasMore && results.length ? <Text style={styles.note}>You’ve reached the end of these results.</Text> : null}
          onViewableItemsChanged={impressions.onViewableItemsChanged}
          viewabilityConfig={impressions.viewabilityConfig}
          onEndReachedThreshold={0.6}
          onEndReached={() => {
            if (hasMore && !loadingMore && !errorText && status === "ready") void load(fetched.current);
          }}
          renderItem={renderResultPost}
        />
      ) : null}
    </Screen>
  );
}

function makeStyles() {
  return StyleSheet.create({
    titleBar: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: GLASS.card.border },
    titleCopy: { flex: 1, minWidth: 0, gap: 2 },
    pageTitle: { color: COLORS.text, fontSize: 18, lineHeight: 23, fontWeight: "800" },
    pageSubtitle: { color: COLORS.subtle, fontSize: 13, lineHeight: 18, fontWeight: "500" },
    searchWrap: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 10 },
    searchField: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      height: 50,
      borderRadius: 999,
      paddingHorizontal: 16,
      borderWidth: 1,
      borderColor: "rgba(139,92,246,0.36)",
    },
    input: { flex: 1, color: COLORS.text, fontSize: 16, paddingVertical: 0 },
    sortWrap: { paddingHorizontal: 16, marginTop: 14, marginBottom: 8 },
    sortSegment: { flexDirection: "row", gap: 6, padding: 4, borderRadius: 16, backgroundColor: GLASS.buttonSecondary.bg },
    sortTab: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 12, overflow: "hidden" },
    sortTabOn: { elevation: 2 },
    sortText: { color: COLORS.subtle, fontSize: 14, fontWeight: "700" },
    sortTextOn: { color: COLORS.contrast },
    categoryRow: { gap: 8, paddingHorizontal: 16, paddingBottom: 6 },
    categoryTab: { minHeight: 36, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 13, borderRadius: 999, borderWidth: 1, borderColor: GLASS.card.border, backgroundColor: GLASS.buttonSecondary.bg },
    categoryTabOn: { borderColor: "rgba(139,92,246,0.48)", backgroundColor: "rgba(139,92,246,0.10)" },
    categoryText: { color: COLORS.textSoft, fontSize: 12, fontWeight: "700" },
    categoryTextOn: { color: COLORS.purple },
    peoplePreview: { paddingHorizontal: 16, paddingVertical: 8 },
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
    topicLabel: { color: COLORS.text, fontSize: 15, lineHeight: emojiSafeLineHeight(15), fontWeight: "600", flex: 1, minWidth: 0 },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      height: 38,
      paddingHorizontal: 14,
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
    /* The web's "More" panel, translated to a phone: a 2x2 field grid that
       writes the same `from:` / `min_likes:` / `since:` / `until:` tokens. */
    morePanel: {
      marginHorizontal: 16,
      padding: 12,
      gap: 10,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: GLASS.card.border,
      backgroundColor: COLORS.card,
    },
    moreGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    moreField: { flexBasis: "48%", flexGrow: 1, gap: 4 },
    moreLabel: { color: COLORS.subtle, fontSize: 11, fontWeight: "700", letterSpacing: 0.2 },
    moreInput: {
      height: 40,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: GLASS.card.border,
      backgroundColor: GLASS.buttonSecondary.bg,
      color: COLORS.text,
      paddingHorizontal: 10,
      fontSize: 13,
    },
    moreActions: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
    moreGhost: { paddingHorizontal: 14, height: 36, justifyContent: "center", borderRadius: 10, borderWidth: 1, borderColor: GLASS.card.border },
    moreGhostText: { color: COLORS.text, fontSize: 13, fontWeight: "700" },
    moreApply: { paddingHorizontal: 16, height: 36, justifyContent: "center", borderRadius: 10, backgroundColor: COLORS.violet },
    moreApplyText: { color: COLORS.contrast, fontSize: 13, fontWeight: "800" },
    note: { color: COLORS.subtle, fontSize: 12 },
    discovery: { paddingHorizontal: 16, paddingTop: 18, paddingBottom: 16, gap: 20 },
    intro: { flexDirection: "row", alignItems: "flex-start", gap: 12, padding: 16, borderRadius: 20, backgroundColor: GLASS.buttonSecondary.bg, borderWidth: StyleSheet.hairlineWidth, borderColor: GLASS.card.border },
    introIcon: { width: 36, height: 36, alignItems: "center", justifyContent: "center", borderRadius: 18, backgroundColor: "rgba(139,92,246,0.10)" },
    introCopy: { flex: 1, minWidth: 0, gap: 4, paddingTop: 1 },
    introTitle: { color: COLORS.text, fontSize: 17, lineHeight: 22, fontWeight: "800" },
    introBody: { color: COLORS.subtle, fontSize: 13, lineHeight: 19 },
    topicExplore: { gap: 12 },
    topicChips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    topicChip: { minHeight: 42, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, paddingHorizontal: 14, borderRadius: 999, backgroundColor: GLASS.buttonSecondary.bg },
    topicChipText: { color: COLORS.text, fontSize: 14, fontWeight: "500" },
    recentSection: { gap: 4 },
    rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 },
    sectionTitle: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
    linkText: { color: COLORS.purple, fontSize: 13, fontWeight: "700" },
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

