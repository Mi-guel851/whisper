import { borderlessPopupStyle } from "@/lib/popupChrome";
import { cancelAnimation } from "react-native-reanimated";
import { FlashList } from "@shopify/flash-list";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LinearGradient } from "expo-linear-gradient";
import { scheduleUiWork, type IdleTaskHandle } from "@/lib/uiWork";
import { safeErrorMessage } from "@/lib/errors";
import { siteUrl } from "@/lib/publicUrls";
import { useLocalSearchParams, router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Share as RNShare, StyleSheet, Text, View, ScrollView } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming, Easing } from "react-native-reanimated";

import { Avatar } from "@/components/Avatar";
import FriendRequestsCard from "@/components/friends/FriendRequestsCard";
import OnlineNowRail from "@/components/friends/OnlineNowRail";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { useVerified, useVerifiedSet } from "@/lib/verified";
import { GradientButton, IconButton } from "@/components/GradientButton";
import { SearchField } from "@/components/Input";
import { EmptyState, Screen } from "@/components/Screen";
import { ConfirmSheet, Sheet, SheetRow } from "@/components/Sheet";
import { acceptRequest, cancelRequest, declineRequest, fetchDiscoverPage, fetchFriendRows, fetchProfileByUsername, fetchRelatedUserIds, fetchOwnCountryCode, fetchRequestRows, findMatchCandidates, openPendingThread, removeFriend, sendFriendRequest, startChatWithFriend, type FriendProfile, type FriendRequestRow, type FriendRow, type RelatedUserIds, type MatchCandidate } from "@/lib/friends";
import { blockUser, fetchBlockedIds, unblockUser } from "@/lib/blocks";
import { BackButton } from "@/components/ui/BackButton";
import { countryNameFromCode } from "@/lib/countries";
import { useAnonName, anonNameFor, ensureAnonNames, subscribeAnonNames } from "@/lib/identity";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { subscriptionTopic } from "@/lib/realtime";
import { presenceManager } from "@/lib/presence";
import { useToast } from "@/lib/toast";
import { COLORS, FILLS, GLASS, GRADIENT_COLORS, RADIUS, useStyles } from "@/lib/theme";
import type { Profile } from "@/lib/types";
import { Spinner } from "@/components/Spinner";
import { FriendsSkeleton } from "@/components/skeleton/presets";
import { NetworkChip } from "@/components/NetworkChip";
import { asIdArray, asIdSet } from "@/lib/cacheIds";
import { cacheKey, useCacheHydrate, writeCache } from "@/lib/offlineCache";
import { isOnline, isTransportError, subscribeNetwork, useReconnect } from "@/lib/net";
import { shouldRevalidate } from "@/lib/freshness";
import { reuseSet } from "@/lib/stableCollections";

const PAGE_SIZE = 5;
const MATCH_PAGE_SIZE = 20;
const MIN_RADAR_SWEEP_MS = 2500;
const RAIL_MAX = 9;

type Tab = "discover" | "active" | "requests" | "friends";

type RequestEntry = { kind: "in" | "out"; row: FriendRequestRow };
type RequestListEntry =
  | RequestEntry
  | { kind: "heading"; id: string; label: string }
  | { kind: "empty"; id: string; title: string; body: string; actionLabel: string };
type FriendSort = "online" | "recent" | "name";

/**
 * The related-id sets as they exist *on disk*.
 *
 * A `Set` does not survive `JSON.stringify` — it serialises as `{}` — and this
 * bundle used to cache three of them. The next cold launch hydrated those empty
 * objects, the first render called `blockedIds.has(...)` on one, and the whole
 * screen died with "undefined is not a function" before a row could paint. That
 * was the friends crash: not an import, not a package — a `Set` that the cache
 * turned into `{}` and the render still believed.
 */
type CachedRelatedIds = { friendIds: string[]; pendingIds: string[]; blockedUserIds: string[] };

/** The friends hub's cached bundle — one entry per account, not per tab. */
type FriendsCache = {
  friends: FriendRow[];
  incoming: FriendRequestRow[];
  outgoing: FriendRequestRow[];
  /** `CachedRelatedIds` — arrays, because Sets do not survive JSON. */
  related: CachedRelatedIds | null;
  blocked: string[];
  countryCode: string | null;
};

/** Cache → state. Tolerates the array form and the `{}` an older build wrote. */
function relatedFromCache(saved: CachedRelatedIds | null | undefined): RelatedUserIds | null {
  if (!saved) return null;
  return {
    friendIds: asIdSet(saved.friendIds),
    pendingIds: asIdSet(saved.pendingIds),
    blockedUserIds: asIdSet(saved.blockedUserIds),
  };
}

/** State → cache. `asIdArray` is what keeps the ids on disk. */
function relatedToCache(related: RelatedUserIds | null): CachedRelatedIds | null {
  if (!related) return null;
  return {
    friendIds: asIdArray(related.friendIds),
    pendingIds: asIdArray(related.pendingIds),
    blockedUserIds: asIdArray(related.blockedUserIds),
  };
}

const TABS: { key: Tab; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: "discover", label: "Discover", icon: "compass-outline" },
  { key: "active", label: "Active", icon: "pulse-outline" },
  { key: "requests", label: "Requests", icon: "mail-outline" },
  { key: "friends", label: "Friends", icon: "people-outline" },
];



function friendsSince(createdAt: string): string {
  const at = new Date(createdAt);
  if (!Number.isFinite(at.getTime())) return "Friend";
  const now = new Date();
  const date = at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth()
    ? at.toLocaleDateString(undefined, { day: "numeric", month: "short" })
    : at.toLocaleDateString(undefined, { month: "short", year: "numeric" });
  return `Friends since ${date}`;
}

/**
 * Friends — the native port of the web app's `/friends` page.
 *
 * Three tabs, the same trio the web page's segmented control offers, each one
 * a view over the same two tables:
 *
 *   Friends   the accepted roster, newest friendship first, with the two
 *             actions that matter: Message (find-or-create the 1:1
 *             conversation) and Unfriend (both rows, not one).
 *   Requests  incoming (accept / decline) and outgoing (cancel / open the
 *             pending thread) — every write in the web page's sequence,
 *             including the `source: "request"` friendship rows.
 *   Discover  the id-range scan over `profiles` minus everyone you already
 *             know — friends, pending, and blocked alike.
 *
 * Live updates ride the same two realtime channels the web page subscribes
 * to: `friend_requests` (any event) and `friends` (my user_id), each rebound
 * to a full refresh, so an acceptance made on the website reorders this
 * screen without a pull-to-refresh.
 */
/**
 * One row's name, resolved through the same anonymous-identity map the web
 * friends page uses (`useAnonNames` over every id any tab renders) — Friends,
 * Discover, Requests and Active alike show Whisper names, never real ones.
 */
function AnonName({ userId, style }: { userId: string; style: object }) {
  const name = useAnonName(userId);
  return (
    <Text style={style} numberOfLines={1}>
      {name}
    </Text>
  );
}

export default function Friends() {
  const styles = useStyles(makeStyles);
  const params = useLocalSearchParams<{ tab?: string }>();
  const { userId } = useSession();
  const { showToast } = useToast();
  const [online, setOnline] = useState(isOnline());
  useEffect(() => subscribeNetwork(() => setOnline(isOnline())), []);

  const [tab, setTab] = useState<Tab>(
    TABS.some((entry) => entry.key === params.tab) ? (params.tab as Tab) : "discover"
  );

  /* Discover (and Settings) push `/friends?tab=…`. The screen often stays
     mounted, so the first-render default would ignore a later tab. */
  useLayoutEffect(() => {
    const requested = typeof params.tab === "string" ? params.tab : undefined;
    if (requested && TABS.some((entry) => entry.key === requested)) {
      setTab(requested as Tab);
    }
  }, [params.tab]);

  const [loading, setLoading] = useState(true);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const [friends, setFriends] = useState<FriendRow[]>([]);
  /* Who is online right now — the web friends page's presence dots. */
  const [onlineIds, setOnlineIds] = useState<Set<string>>(new Set());
  const [incoming, setIncoming] = useState<FriendRequestRow[]>([]);
  const [outgoing, setOutgoing] = useState<FriendRequestRow[]>([]);
  const [myBlocked, setMyBlocked] = useState<string[]>([]);
  const [people, setPeople] = useState<FriendProfile[]>([]);
  const [discoverPage, setDiscoverPage] = useState(0);
  const [hasMorePeople, setHasMorePeople] = useState(false);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [related, setRelated] = useState<RelatedUserIds | null>(null);
  const [myCountryCode, setMyCountryCode] = useState<string | null>(null);
  const [handle, setHandle] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [friendQuery, setFriendQuery] = useState("");
  const [friendSort, setFriendSort] = useState<FriendSort>("online");
  const [manageMode, setManageMode] = useState(false);
  /* Everyone online but me — the web's "Active now" tab. The web deliberately
     does NOT exclude friends here: the people online are overwhelmingly the
     ones already added, and filtering them made the tab read empty in a full
     room. The row's action changes instead: Message vs Add Friend. */
  /* The roster minus paused friendships: the rows survive a block on purpose
     (202609190003), but rendering one here would show a blocked person as a
     friend you can message — the one thing a block must not do. */
  /* `asIdSet` rather than a bare `?? new Set()`: the render below assumes a
     Set, and the one time that assumption was wrong the whole screen crashed.
     Cheap here, and it makes a stale cache entry a non-event. */
  const blockedIds = useMemo(() => asIdSet(related?.blockedUserIds), [related]);
  const activeNow = useMemo(
    () => [...onlineIds].filter((id) => id !== userId && !blockedIds.has(id)),
    [onlineIds, userId, blockedIds]
  );
  const liveFriends = useMemo(
    () => friends.filter((row) => !blockedIds.has(row.friend_id)),
    [friends, blockedIds]
  );
  const [anonVersion, setAnonVersion] = useState(0);
  const railPeople = useMemo(
    () =>
      liveFriends
        .filter((row) => onlineIds.has(row.friend_id))
        .slice(0, RAIL_MAX)
        .map((row) => ({
          id: row.friend_id,
          name: anonNameFor(row.friend_id),
          avatarUrl: null,
        })),
    [liveFriends, onlineIds, anonVersion]
  );
  const railMoreCount = Math.max(0, activeNow.length - railPeople.length);
  const searching = searchQuery.trim().length > 0;
  const visibleFriends = useMemo(() => {
    const needle = friendQuery.trim().toLowerCase();
    const rows = liveFriends.filter((row) => {
      if (!needle) return true;
      return anonNameFor(row.friend_id).toLowerCase().includes(needle);
    });
    const recency = (row: FriendRow) => Date.parse(row.created_at) || 0;

    if (friendSort === "name") {
      return [...rows].sort((a, b) => anonNameFor(a.friend_id).localeCompare(anonNameFor(b.friend_id)));
    }
    if (friendSort === "recent") {
      return [...rows].sort((a, b) => recency(b) - recency(a));
    }
    return [...rows].sort(
      (a, b) => Number(onlineIds.has(b.friend_id)) - Number(onlineIds.has(a.friend_id)) || recency(b) - recency(a)
    );
  }, [friendQuery, friendSort, liveFriends, onlineIds, anonVersion]);
  const visiblePeople = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    if (!needle) return people;
    return people.filter((person) =>
      [anonNameFor(person.id)]
        .some((value) => value.toLowerCase().includes(needle))
    );
  }, [people, searchQuery, anonVersion]);
  const visibleActive = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    if (!needle) return activeNow;
    return activeNow.filter((id) => anonNameFor(id).toLowerCase().includes(needle));
  }, [activeNow, searchQuery, anonVersion]);
  const liveRequests = useMemo(
    () =>
      [
        ...incoming.map((row) => ({ kind: "in" as const, row })),
        ...outgoing.map((row) => ({ kind: "out" as const, row })),
      ].filter((entry) =>
        !blockedIds.has(entry.kind === "in" ? entry.row.sender_id : entry.row.receiver_id)
      ),
    [incoming, outgoing, blockedIds]
  );
  const requestItems = useMemo<RequestListEntry[]>(() => {
    if (loading) return [];
    if (!online && liveRequests.length === 0) return [];
    const needle = searchQuery.trim().toLowerCase();
    const visibleRequests = needle
      ? liveRequests.filter((entry) => {
          const id = entry.kind === "in" ? entry.row.sender_id : entry.row.receiver_id;
          return [anonNameFor(id), id].some((value) => value.toLowerCase().includes(needle));
        })
      : liveRequests;
    if (needle && visibleRequests.length === 0) return [];
    const incomingItems: RequestListEntry[] = visibleRequests.filter((entry) => entry.kind === "in");
    const outgoingItems: RequestListEntry[] = visibleRequests.filter((entry) => entry.kind === "out");
    return [
      { kind: "heading" as const, id: "incoming-heading", label: `Wants to be friends  ${incomingItems.length} ${incomingItems.length === 1 ? "request" : "requests"}` },
      ...(incomingItems.length
        ? incomingItems
        : [{
            kind: "empty" as const,
            id: "incoming-empty",
            title: "No incoming requests",
            body: "When someone asks to be friends, their request lands here with the two buttons that answer it.",
            actionLabel: "Discover people",
          }]),
      { kind: "heading" as const, id: "outgoing-heading", label: `You asked  ${outgoingItems.length} ${outgoingItems.length === 1 ? "request" : "requests"}` },
      ...(outgoingItems.length
        ? outgoingItems
        : [{
            kind: "empty" as const,
            id: "outgoing-empty",
            title: "No sent requests",
            body: "Requests you send stay here until they are answered, so you can always cancel one.",
            actionLabel: "Discover people",
          }]),
    ];
  }, [liveRequests, loading, online, searchQuery, anonVersion]);
  const friendIdSet = useMemo(() => new Set(friends.map((row) => row.friend_id)), [friends]);
  const [requestedNow, setRequestedNow] = useState<Set<string>>(new Set());
  const friendRequestWrites = useRef(new Set<string>());
  const requestOwner = useRef(userId); requestOwner.current = userId;
  useEffect(() => { setRequestedNow(new Set()); friendRequestWrites.current.clear(); }, [userId]);
  useEffect(() => {
    const confirmed = new Set(outgoing.map(row => row.receiver_id));
    setRequestedNow(current => { if (![...current].some(id => confirmed.has(id))) return current; return new Set([...current].filter(id => !confirmed.has(id))); });
  }, [outgoing]);
  const pendingIdSet = useMemo(
    () => new Set([...requestedNow, ...incoming.map((row) => row.sender_id), ...outgoing.map((row) => row.receiver_id)]),
    [incoming, outgoing, requestedNow]
  );
  const [busyId, setBusyId] = useState<string | null>(null);

  /* Find a Match state */
  const [matchState, setMatchState] = useState<"idle" | "scanning" | "results">("idle");
  const [matchCandidates, setMatchCandidates] = useState<MatchCandidate[]>([]);
  const [matchPage, setMatchPage] = useState(0);
  const [matchHasMore, setMatchHasMore] = useState(false);

  const verifiedLookupIds = useMemo(
    () =>
      Array.from(
        new Set([
          ...people.map((person) => person.id),
          ...activeNow,
          ...friends.map((row) => row.friend_id),
          ...incoming.map((row) => row.sender_id),
          ...outgoing.map((row) => row.receiver_id),
          ...myBlocked,
          ...matchCandidates.map((candidate) => candidate.profile_id),
        ])
      ),
    [activeNow, friends, incoming, matchCandidates, myBlocked, outgoing, people]
  );

  const anonIdsKey = verifiedLookupIds.join("|");
  useEffect(() => subscribeAnonNames(() => setAnonVersion((v) => v + 1)), []);
  useEffect(() => { void ensureAnonNames(verifiedLookupIds); }, [anonIdsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /* One shared answer for the hub's badges, cached across the app. The list is
     long (friends + requests + suggestions), so the store chunks it at the
     RPC's own 200-id ceiling rather than letting the tail come back "not
     verified" because the server truncated the input. */
  const verifiedIds = useVerifiedSet(verifiedLookupIds);

  /* Action Menu state */
  const [menuTarget, setMenuTarget] = useState<{ kind: "friend" | "incoming" | "outgoing" | "suggested"; id: string; requestId?: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [confirmBlock, setConfirmBlock] = useState<string | null>(null);

  /* Blocked accounts — the hub keeps its own list, so a pause can be lifted
     without leaving the screen that just showed the friendship disappear. */
  const [blockedSheet, setBlockedSheet] = useState(false);
  const [unblockBusy, setUnblockBusy] = useState<string | null>(null);
  const menuName = useAnonName(menuTarget?.id);
  /* The same store as the rows behind the sheet: opening the menu no longer
     blanks the badge and re-asks the server for one person. */
  const menuVerified = useVerified(menuTarget?.id);
  const peopleRequestRef = useRef(0);

  const loadPeople = useCallback(
    async (page: number, current: RelatedUserIds | null, isAlive?: () => boolean) => {
      if (!userId || !current) return;
      if (isAlive && !isAlive()) return;
      if (!isOnline()) {
        setDiscoverLoading(false);
        return;
      }
      const request = ++peopleRequestRef.current;
      setDiscoverLoading(true);
      try {
        const result = await fetchDiscoverPage(userId, page, PAGE_SIZE, current);
        if (isAlive && !isAlive()) return;
        setPeople(result.people);
        setHasMorePeople(result.hasMore);
        setDiscoverPage(page);
      } catch (error) {
        if (isAlive && !isAlive()) return;
        showToast(safeErrorMessage(error, "Could not discover people."), { variant: "error" });
      } finally {
        if (request === peopleRequestRef.current) setDiscoverLoading(false);
      }
    },
    [showToast, userId]
  );

  /* OFFLINE-FIRST.
     The roster and both request queues hydrate from the last successful read,
     so a friend list opened in a dead zone is still a friend list. Counts on
     the stat chips come from the same hydrated arrays, which keeps the chips
     and the lists telling the same story. */
  const friendsKey = userId ? cacheKey("friends", userId) : null;
  useCacheHydrate<FriendsCache>(friendsKey, (saved) => {
    if (saved.friends?.length) setFriends(saved.friends);
    if (saved.incoming?.length) setIncoming(saved.incoming);
    if (saved.outgoing?.length) setOutgoing(saved.outgoing);
    if (saved.related) setRelated(relatedFromCache(saved.related));
    if (saved.blocked?.length) setMyBlocked(saved.blocked);
    if (saved.countryCode) setMyCountryCode(saved.countryCode);
    setLoading(false);
  });

  const refreshAll = useCallback(async (isAlive?: () => boolean) => {
    if (!userId) return;
    if (isAlive && !isAlive()) return;
    if (!isOnline()) {
      setLoading(false);
      setDiscoverLoading(false);
      return;
    }
    setDiscoverLoading(true);
    try {
      const [friendRows, requests, relatedIds, countryCode, blockedRows] = await Promise.all([
        fetchFriendRows(userId),
        fetchRequestRows(userId),
        fetchRelatedUserIds(userId),
        fetchOwnCountryCode(userId),
        fetchBlockedIds(userId),
      ]);
      if (isAlive && !isAlive()) return;
      setFriends(friendRows);
      setIncoming(requests.incoming);
      setOutgoing(requests.outgoing);
      setRelated(relatedIds);
      setMyCountryCode(countryCode);
      const blocked = [...blockedRows];
      if (isAlive && !isAlive()) return;
      setMyBlocked(blocked);
      /* The roster is ready now. Discover suggestions are a separate, slower
         page request; waiting for it kept the whole Friends screen on its
         loading surface when entered from Discover. */
      if (isAlive && !isAlive()) return;
      setLoading(false);
      /* Persist the roster before the slower Discover page: a failed discovery
         read must not cost the user their cached friends and requests. */
      if (friendsKey) {
        void writeCache<FriendsCache>(friendsKey, {
          friends: friendRows,
          incoming: requests.incoming,
          outgoing: requests.outgoing,
          related: relatedToCache(relatedIds),
          blocked,
          countryCode,
        });
      }
      if (tabRef.current === "discover") await loadPeople(discoverPage, relatedIds, isAlive);
      if (isAlive && !isAlive()) return;
    } catch (error) {
      /* Keep whatever is on screen. Only a first load with nothing cached — or
         a genuine server refusal — is worth a toast. */
      if (isAlive && !isAlive()) return;
      if (friends.length === 0 && incoming.length === 0 && !isTransportError(error)) {
        showToast(safeErrorMessage(error, "Could not load friends."), { variant: "error" });
      }
    } finally {
      if (isAlive && !isAlive()) return;
      setLoading(false);
      setDiscoverLoading(false);
    }
  }, [discoverPage, friendsKey, friends.length, incoming.length, loadPeople, showToast, userId]);

  useEffect(() => {
    if (tab !== "discover" || !related || loading || discoverLoading || people.length) return;
    let alive = true;
    const task = scheduleUiWork(() => { void loadPeople(discoverPage, related, () => alive); });
    return () => { alive = false; task.cancel(); };
  }, [tab, related, loading, people.length, loadPeople, discoverPage]);

  useReconnect(
    useCallback(() => {
      void refreshAll();
    }, [refreshAll])
  );

  const friendsLoadedAt = useRef(0);
  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      let alive = true;
      let refreshTask: IdleTaskHandle | null = null;
      /* Presence is cheap and always reconnects; the roster read is throttled. */
      if (shouldRevalidate(friendsLoadedAt.current, 20_000)) {
        friendsLoadedAt.current = Date.now();
        refreshTask = scheduleUiWork(() => {
          void refreshAll(() => alive);
        });
      }
      /* Presence: subscribe before the handshake, like the web friends page. */
      const unsubscribePresence = presenceManager.subscribe((users) => {
        setOnlineIds((previous) => reuseSet(previous, new Set(users.map((user) => user.id))));
      });
      void presenceManager.connect(userId);

      /* Listener first, then the refresh lands whenever data arrives — the
         same ordering the web page uses for its channels. */
      /* Filtered both directions: unfiltered, every friend request in the
         product woke this screen (RLS discarded most) and triggered a full
         refreshAll for the survivors. */
      const requestChannel = supabase
        .channel(subscriptionTopic(`friend-requests-${userId}`))
        .on("postgres_changes", { event: "*", schema: "public", table: "friend_requests", filter: `receiver_id=eq.${userId}` }, () => {
          void refreshAll();
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "friend_requests", filter: `sender_id=eq.${userId}` }, () => {
          void refreshAll();
        })
        .subscribe();

      const friendsChannel = supabase
        .channel(subscriptionTopic(`friends-${userId}`))
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "friends", filter: `user_id=eq.${userId}` },
          () => {
            void refreshAll();
          }
        )
        .subscribe();

      return () => {
        alive = false;
        /* Do NOT zero friendsLoadedAt here: that defeated the 20s
           shouldRevalidate gate on every visit, so each entry paid the
           full 5-query refreshAll. */
        refreshTask?.cancel();
        supabase.removeChannel(requestChannel);
        supabase.removeChannel(friendsChannel);
        unsubscribePresence();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userId])
  );

  const addFriend = useCallback(
    async (profileId: string) => {
      if (!userId || pendingIdSet.has(profileId) || friendRequestWrites.current.has(profileId)) return;
      friendRequestWrites.current.add(profileId);
      setRequestedNow(current => new Set(current).add(profileId));
      setBusyId(profileId);
      try {
        const result = await sendFriendRequest(userId, profileId);
        if (requestOwner.current !== userId) return;
        if (!result.ok && (result.rateLimited || !result.duplicate)) setRequestedNow(current => { const next = new Set(current); next.delete(profileId); return next; });
        if (result.ok) {
          showToast("Friend request sent.", { variant: "success" });
        } else if (result.rateLimited) {
          showToast("Slow down — you're sending friend requests too quickly.", { variant: "warning" });
        } else {
          showToast(safeErrorMessage(result.error), { variant: result.duplicate ? "subtle" : "error" });
        }
        void refreshAll().catch(() => {});
      } finally {
        friendRequestWrites.current.delete(profileId);
        if (requestOwner.current === userId) setBusyId(current => current === profileId ? null : current);
      }
    },
    [refreshAll, showToast, userId, pendingIdSet]
  );

  const accept = useCallback(
    async (requestId: string) => {
      if (!userId) return;
      vibrate();
      setBusyId(requestId);
      /* Optimistic: the request leaves the inbox and the sender joins Friends
         on the tap, synthesized from the row already on screen. A refusal
         that is not already the desired end state ("gone") restores both
         lists; `refreshAll` then settles against the server either way. */
      const prevIncoming = incoming;
      const prevFriends = friends;
      const pendingRow = incoming.find((request) => request.id === requestId);
      setIncoming((prev) => prev.filter((request) => request.id !== requestId));
      if (pendingRow?.sender) {
        const sender = pendingRow.sender;
        setFriends((prev) => [
          { id: pendingRow.id, user_id: userId, friend_id: pendingRow.sender_id, created_at: pendingRow.created_at, friend: sender },
          ...prev.filter((friend) => friend.friend_id !== pendingRow.sender_id),
        ]);
      }
      try {
        const result = await acceptRequest(userId, requestId);
        if (result.error) {
          if (!result.gone) { setIncoming(prevIncoming); setFriends(prevFriends); }
          showToast(safeErrorMessage(result.error), { variant: result.gone ? "subtle" : "error" });
        } else showToast("Friend added.", { variant: "success" });
        await refreshAll();
      } finally {
        setBusyId(null);
      }
    },
    [refreshAll, showToast, userId, incoming, friends]
  );

  const decline = useCallback(
    async (requestId: string) => {
      if (!userId) return;
      setBusyId(requestId);
      /* Optimistic: gone on the tap, restored on refusal. */
      const prevIncoming = incoming;
      setIncoming((prev) => prev.filter((request) => request.id !== requestId));
      try {
        const result = await declineRequest(userId, requestId);
        if (result.error) { setIncoming(prevIncoming); showToast(safeErrorMessage(result.error), { variant: "error" }); }
        else showToast("Request declined.", { variant: "subtle" });
        await refreshAll();
      } finally {
        setBusyId(null);
      }
    },
    [refreshAll, showToast, userId, incoming]
  );

  const cancel = useCallback(
    async (requestId: string) => {
      if (!userId) return;
      setBusyId(requestId);
      /* Optimistic: gone on the tap, restored on refusal. */
      const prevOutgoing = outgoing;
      setOutgoing((prev) => prev.filter((request) => request.id !== requestId));
      try {
        const result = await cancelRequest(userId, requestId);
        if (result.error) { setOutgoing(prevOutgoing); showToast(safeErrorMessage(result.error), { variant: "error" }); }
        else showToast("Request cancelled.", { variant: "subtle" });
        await refreshAll();
      } finally {
        setBusyId(null);
      }
    },
    [refreshAll, showToast, userId, outgoing]
  );

  const unfriend = useCallback(
    async (friendId: string) => {
      if (!userId) return;
      setBusyId(friendId);
      /* Optimistic: the row leaves Friends on the tap. A refusal that is not
         already the desired end state ("gone") restores the captured list. */
      const prevFriends = friends;
      setFriends((prev) => prev.filter((friend) => friend.friend_id !== friendId));
      try {
        const result = await removeFriend(userId, friendId);
        if (result.error) {
          if (!result.gone) setFriends(prevFriends);
          showToast(safeErrorMessage(result.error), { variant: result.gone ? "subtle" : "error" });
        } else showToast("Removed.", { variant: "subtle" });
        await refreshAll();
      } finally {
        setBusyId(null);
      }
    },
    [refreshAll, showToast, userId, friends]
  );

  const chatOpeningRef = useRef(false);
  const message = useCallback(
    async (friendId: string) => {
      if (!userId || chatOpeningRef.current) return;
      chatOpeningRef.current = true;
      setBusyId(friendId);
      try {
        const result = await startChatWithFriend(userId, friendId);
        if (!result.ok || !result.conversationId) {
          if (result.error) showToast(safeErrorMessage(result.error), { variant: "error" });
          return;
        }
        router.navigate({ pathname: "/conversation", params: { conversationId: result.conversationId, otherId: friendId } });
      } finally {
        chatOpeningRef.current = false;
        setBusyId(null);
      }
    },
    [showToast, userId]
  );

  const openThread = useCallback(
    async (profileId: string) => {
      if (chatOpeningRef.current) return;
      chatOpeningRef.current = true;
      setBusyId(profileId);
      try {
        const result = await openPendingThread(profileId);
        if (!result.ok || !result.conversationId) {
          showToast(safeErrorMessage(result.error, "Couldn't open the pending thread."), {
            variant: result.unsupported ? "subtle" : "error",
          });
          return;
        }
        router.navigate({ pathname: "/conversation", params: { conversationId: result.conversationId, otherId: profileId } });
      } finally {
        chatOpeningRef.current = false;
        setBusyId(null);
      }
    },
    [showToast]
  );

  const addByHandle = useCallback(async () => {
    const profile = await fetchProfileByUsername(handle);
    if (!profile) {
      showToast("No user with that username.", { variant: "warning" });
      return;
    }
    if (profile.id === userId) {
      showToast("That's you.", { variant: "subtle" });
      return;
    }
    setHandle("");
    await addFriend(profile.id);
  }, [addFriend, handle, showToast, userId]);

  const runMatchScan = async (page: number) => {
    if (!userId) return;
    if (!myCountryCode) {
      showToast("Add your country to your profile before scanning for a match.", { variant: "warning" });
      return;
    }

    setMatchState("scanning");
    vibrate();
    const startedAt = Date.now();

    try {
      const [result] = await Promise.all([
        findMatchCandidates(page),
        new Promise<void>((resolve) => setTimeout(resolve, MIN_RADAR_SWEEP_MS)),
      ]);
      const { candidates, error } = result;
      if (error) {
        showToast("Could not complete the scan. Try again.", { variant: "error" });
        setMatchState("idle");
        return;
      }

      /* Keep a minimum duration even if the RPC resolves just before the timer
         callback, so a fast cache hit cannot flash a result before the sweep. */
      const remaining = MIN_RADAR_SWEEP_MS - (Date.now() - startedAt);
      if (remaining > 0) await new Promise<void>((resolve) => setTimeout(resolve, remaining));
      setMatchCandidates(candidates);
      setMatchHasMore(candidates.length === MATCH_PAGE_SIZE);
      setMatchPage(page);
      setMatchState("results");
    } catch (err) {
      showToast("Could not complete the scan. Try again.", { variant: "error" });
      setMatchState("idle");
    }
  };

  const blockPerson = async (id: string) => {
    setBusyId(id);
    /* Optimistic: `related.blockedUserIds` is the filter every list here
       reads, so adding the id pauses the person everywhere on the tap. A
       refusal restores the captured relation set. */
    const prevRelated = related;
    setRelated((prev) => prev ? { ...prev, blockedUserIds: new Set(prev.blockedUserIds).add(id) } : prev);
    try {
      const result = await blockUser(id);
      if (result.ok) {
        showToast("Blocked. They can't whisper, call or request you.", { variant: "success" });
        await refreshAll();
      } else {
        setRelated(prevRelated);
        showToast(safeErrorMessage(result.error), { variant: "error" });
      }
    } finally {
      setBusyId(null);
      setConfirmBlock(null);
    }
  };

  const invite = async () => {
    try {
      await RNShare.share({
        message: `I'm on Whisper — you get an anonymous name, no numbers, no profile photos. Pull up a ghost and message me. ${siteUrl()}`,
      });
    } catch (error) {
      showToast("Could not open share menu.", { variant: "error" });
    }
  };

  if (!userId) {
    return (
      <Screen>
        <EmptyState icon="person-circle-outline" title="Sign in" body="Sign in to see your friends." />
      </Screen>
    );
  }

  const requestCount = liveRequests.filter((entry) => entry.kind === "in").length;
  const menuSubtitle = menuTarget
    ? menuTarget.kind === "incoming"
      ? "Wants to be friends"
      : menuTarget.kind === "outgoing"
        ? "Waiting for an answer"
        : menuTarget.kind === "suggested"
          ? "New on Whisper"
          : onlineIds.has(menuTarget.id)
            ? "Active now · Friend"
            : "Friend"
    : "";

  /* Lifting a pause from the hub itself — the friendship the block was holding
     comes back the moment the RPC answers, which the toast names. */
  const doUnblock = async (id: string) => {
    if (!userId || unblockBusy) return;
    setUnblockBusy(id);
    /* Optimistic: the pause lifts on the tap — the blocked row leaves this
       sheet and any held friendship reappears in Friends at once. The row's
       own spinner (unblockBusy) stays while the write is in flight. */
    const prevRelated = related;
    setRelated((prev) => {
      if (!prev) return prev;
      const blockedUserIds = new Set(prev.blockedUserIds);
      blockedUserIds.delete(id);
      return { ...prev, blockedUserIds };
    });
    const result = await unblockUser(id);
    if (result.ok) {
      showToast(
        result.friendshipRestored ? "Unblocked — your friendship is live again." : "Unblocked.",
        { variant: "success" }
      );
      await refreshAll();
    } else {
      setRelated(prevRelated);
      showToast(safeErrorMessage(result.error), { variant: "error" });
    }
    setUnblockBusy(null);
  };

  return (
    <Screen edges={["top", "left", "right"]}>
      <View style={styles.hero}>
        <View style={styles.heroTop}>
          <BackButton
            onPress={() => {
              if (router.canGoBack && router.canGoBack()) router.back();
              else router.replace("/(tabs)/feed" as never);
            }}
          />
          <View style={styles.heroTopSpacer} />
          <NetworkChip style={styles.heroChip} />
          {myBlocked.length > 0 ? (
            <Pressable
              onPress={() => {
                vibrate();
                setBlockedSheet(true);
              }}
              style={styles.heroBlockedButton}
              accessibilityRole="button"
              accessibilityLabel="Blocked accounts"
            >
              <Ionicons name="ban-outline" size={17} color={COLORS.textSoft} />
              <View style={styles.blockedBadge}>
                <Text style={styles.blockedBadgeText}>{myBlocked.length}</Text>
              </View>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.heroIdentity}>
          <LinearGradient
            colors={GRADIENT_COLORS}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={styles.heroIcon}
          >
            <Ionicons name="people" size={21} color={COLORS.contrast} />
          </LinearGradient>
          <View style={styles.heroCopy}>
            <Text style={styles.heroTitle}>Friends</Text>
            <Text style={styles.heroSubtitle} numberOfLines={2}>Meet Whisper users anonymously.</Text>
          </View>
            <Pressable
            onPress={() => {
              vibrate();
              void invite();
            }}
            style={({ pressed }) => [styles.inviteButton, pressed && { opacity: 0.75 }]}
            accessibilityRole="button"
            accessibilityLabel="Invite someone to Whisper"
          >
            {/* `.friends-invite`: the icon inherits the flat theme text colour. */}
            <Ionicons name="person-add-outline" size={15} color={COLORS.text} />
            <Text style={styles.inviteText}>Invite</Text>
          </Pressable>
        </View>

        <View style={styles.statsRow} accessibilityRole="tablist">
          {[
            { value: liveFriends.length, label: liveFriends.length === 1 ? "friend" : "friends", color: COLORS.purple, tab: "friends" as Tab },
            { value: liveFriends.filter((row) => onlineIds.has(row.friend_id)).length, label: "online", color: COLORS.success, tab: "active" as Tab },
            { value: requestCount, label: requestCount === 1 ? "request" : "requests", color: COLORS.warning, tab: "requests" as Tab },
          ].map((stat) => (
            <Pressable
              key={stat.tab}
              onPress={() => setTab(stat.tab)}
              style={[styles.statChip, tab === stat.tab && styles.statChipActive]}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === stat.tab }}
            >
              <View style={[styles.statDot, { backgroundColor: stat.color }]} />
              <Text style={styles.statValue}>{String(stat.value)}</Text>
              <Text style={styles.statLabel} numberOfLines={1}>{stat.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={styles.controlDeck}>
        {/* The deck is one glass surface at the app's shared `subtle` level.
            It used to hardcode a 0.82 white fill over its blur, which read as a
            painted white slab in light mode — the same wash the screenshots
            caught — and a 0.72 near-black one in dark mode. The level's own
            alpha is the recipe; it is translucent in both themes. */}
        
        <SearchField
          value={tab === "friends" ? friendQuery : searchQuery}
          onChangeText={tab === "friends" ? setFriendQuery : setSearchQuery}
          placeholder={tab === "friends" ? "Search friends..." : tab === "requests" ? "Search requests..." : "Search people..."}
          style={styles.friendSearch}
          rightAccessory={
            (tab === "friends" ? friendQuery : searchQuery).length > 0 ? (
              <Pressable
                onPress={() => (tab === "friends" ? setFriendQuery("") : setSearchQuery(""))}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Clear search"
              >
                <Ionicons name="close-circle" size={18} color={COLORS.muted} />
              </Pressable>
            ) : null
          }
        />
        {/* THE SEGMENTED CONTROL, EXACTLY THE WEB'S (2026-11-19) —
            `components/SegmentedTabs.tsx`, `bare`, inside `.friends-deck`.
            Four 56pt gradient tiles stacked icon-over-label used to sit here:
            they read as four unrelated buttons, they made the deck twice the
            height of the site's, and the active one was a slab of colour the
            page never shows. The web's control is one 16pt-radius track with
            4pt of padding, and the brand ramp only under the *selected*
            segment, inline with a 14pt glyph and a 12pt label. */}
        <View style={styles.segmented} accessibilityRole="tablist">
          {TABS.map(({ key, label, icon }) => {
            const on = tab === key;
            const badge = key === "requests" ? requestCount : 0;
            return (
              <Pressable
                key={key}
                onPress={() => {
                  vibrate();
                  setTab(key);
                }}
                style={styles.segment}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={label}
              >
                {on ? (
                  <LinearGradient
                    colors={GRADIENT_COLORS}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={StyleSheet.absoluteFill}
                    pointerEvents="none"
                  />
                ) : null}
                <Ionicons name={icon} size={14} color={on ? COLORS.contrast : COLORS.muted} />
                <Text style={[styles.tabLabel, on && styles.tabLabelOn]} numberOfLines={1}>{label}</Text>
                {badge > 0 ? (
                  <View style={[styles.tabBadge, on && styles.tabBadgeOn]}>
                    <Text style={[styles.tabBadgeText, on && styles.tabBadgeTextOn]}>{badge}</Text>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </View>

      {tab === "friends" ? (
        <ScrollView
          style={styles.friendScroll}
          contentContainerStyle={styles.friendScrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleWrap}>
              <Text style={styles.sectionTitle}>All friends</Text>
              <Text style={styles.sectionCount}>
                {visibleFriends.length} {visibleFriends.length === 1 ? "friend" : "friends"}
              </Text>
            </View>
            {liveFriends.length > 0 ? (
              <Pressable
                onPress={() => {
                  vibrate();
                  setManageMode((current) => !current);
                }}
                style={styles.manageButton}
                accessibilityRole="button"
                accessibilityLabel={manageMode ? "Done managing friends" : "Manage friends"}
              >
                <Text style={styles.manageText}>{manageMode ? "Done" : "Manage"}</Text>
              </Pressable>
            ) : null}
          </View>

          <View style={styles.filterRow}>
            {([
              { key: "online" as const, label: "Online first" },
              { key: "recent" as const, label: "Recently added" },
              { key: "name" as const, label: "A–Z" },
            ]).map((option) => {
              const selected = friendSort === option.key;
              return (
                <Pressable
                  key={option.key}
                  onPress={() => {
                    vibrate();
                    setFriendSort(option.key);
                  }}
                  style={[styles.filterPill, selected && styles.filterPillOn]}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.filterText, selected && styles.filterTextOn]}>{option.label}</Text>
                </Pressable>
              );
            })}
          </View>
          {manageMode ? (
            <Text style={styles.manageHint}>
              Removing someone ends the friendship on both sides. Your chat history stays.
            </Text>
          ) : null}

          <View style={styles.friendListCard}>
            
            {loading ? (
              <FriendsSkeleton />
            ) : !online && friends.length === 0 ? (
              <EmptyState icon="cloud-offline-outline" title="You're offline" body="Connect to the internet to load this content." />
            ) : visibleFriends.length === 0 ? (
              /* The web renders this roster's empty case through the same
                 `EmptyState` every other list uses — medallion, headline, one
                 line, one action — rather than a bespoke block with its own
                 icon treatment and button pair. */
              friendQuery.trim() ? (
                <EmptyState
                  icon="search-outline"
                  title={`No friends match “${friendQuery.trim()}”`}
                  body="Try a shorter name, or clear the search to see everyone again."
                  actionLabel="Clear search"
                  onAction={() => setFriendQuery("")}
                />
              ) : (
                <EmptyState
                  icon="people-outline"
                  title="No friends yet"
                  body="Add someone from Discover and you can chat privately, without either of you giving up a name."
                  actionLabel="Open Discover"
                  onAction={() => setTab("discover")}
                />
              )
            ) : (
              visibleFriends.map((item, index) => {
                const online = onlineIds.has(item.friend_id);
                return (
                  <View key={item.id} style={[styles.friendRow, index === visibleFriends.length - 1 && styles.friendRowLast]}>
                    <Pressable
                      onPress={() => {
                        if (!manageMode) void message(item.friend_id);
                      }}
                      style={styles.friendRowMain}
                      disabled={manageMode}
                      accessibilityRole="button"
                      accessibilityLabel={`Open your chat with ${anonNameFor(item.friend_id)}${verifiedIds.has(item.friend_id) ? ", verified" : ""}`}
                    >
                      <View>
                        <Avatar authorId={item.friend_id} size={40} />
                        {online ? <View style={styles.onlineDot} /> : null}
                      </View>
                      <View style={styles.friendRowText}>
                        <View style={styles.friendNameRow}>
                          <AnonName userId={item.friend_id} style={styles.friendRowName} />
                          {verifiedIds.has(item.friend_id) ? <VerifiedBadge size={14} userId={item.friend_id} /> : null}
                        </View>
                        <Text style={[styles.friendRowSub, online && styles.friendRowOnline]} numberOfLines={1}>
                          {online ? "Active now" : friendsSince(item.created_at)}
                        </Text>
                        {online ? <Text style={styles.friendRowDate}>{friendsSince(item.created_at)}</Text> : null}
                      </View>
                    </Pressable>
                    {manageMode ? (
                      <Pressable
                        onPress={() => setConfirmRemove(item.friend_id)}
                        style={styles.removeFriendButton}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${anonNameFor(item.friend_id)}`}
                      >
                        <Ionicons name="person-remove-outline" size={15} color={COLORS.danger} />
                        <Text style={styles.removeFriendText}>Remove</Text>
                      </Pressable>
                    ) : (
                      <View style={styles.friendRowActions}>
                        <Pressable
                          onPress={() => void message(item.friend_id)}
                          style={styles.messageCircle}
                          disabled={busyId === item.friend_id}
                          accessibilityRole="button"
                          accessibilityLabel={`Message ${anonNameFor(item.friend_id)}`}
                        >
                          <LinearGradient
                            colors={GRADIENT_COLORS}
                            start={{ x: 0, y: 0.5 }}
                            end={{ x: 1, y: 0.5 }}
                            style={styles.messageCircleGradient}
                          >
                            <Ionicons name="chatbubble" size={16} color={COLORS.contrast} />
                          </LinearGradient>
                        </Pressable>
                        <Pressable
                          onPress={() => setMenuTarget({ kind: "friend", id: item.friend_id })}
                          style={styles.menuCircle}
                          accessibilityRole="button"
                          accessibilityLabel={`More options for ${anonNameFor(item.friend_id)}`}
                        >
                          <Ionicons name="ellipsis-vertical" size={16} color={COLORS.muted} />
                        </Pressable>
                      </View>
                    )}
                  </View>
                );
              })
            )}
          </View>
        </ScrollView>
      ) : null}

      {tab === "requests" ? (
        <FlashList<RequestListEntry>

          drawDistance={600}
          data={requestItems}
          keyExtractor={(entry) => entry.kind === "heading" || entry.kind === "empty" ? entry.id : entry.row.id}
          contentContainerStyle={styles.requestList}
          ListEmptyComponent={
            loading ? (
              <View style={styles.discoverLoading}>
                <Spinner color={COLORS.cyan} />
              </View>
            ) : !online ? (
              <EmptyState panel icon="cloud-offline-outline" title="You're offline" body="Connect to the internet to load this content." />
            ) : searchQuery.trim() ? (
              <EmptyState
                panel
                icon="search-outline"
                title={`No requests match “${searchQuery.trim()}”`}
                body="Try a shorter name, or clear the search to see everyone again."
                actionLabel="Clear search"
                onAction={() => setSearchQuery("")}
              />
            ) : (
              <EmptyState
                panel
                icon="mail-outline"
                title="No incoming requests"
                body="When someone asks to be friends, their request lands here with the two buttons that answer it."
                actionLabel="Discover people"
                onAction={() => setTab("discover")}
              />
            )
          }
          renderItem={({ item, index }) => {
            if (item.kind === "empty") {
              return (
                <EmptyState
                  panel
                  icon={item.id === "incoming-empty" ? "person-add-outline" : "time-outline"}
                  title={item.title}
                  body={item.body}
                  actionLabel={item.actionLabel}
                  onAction={() => setTab("discover")}
                />
              );
            }
            if (item.kind === "heading") {
              /* `.friend-section-head` + `.friend-section-count`: the eyebrow
                 carries the label, the count sits beside it in the same muted
                 register. The label used to arrive pre-joined ("Wants to be
                 friends  0 requests") so the two read as one run-on string. */
              const [label, count] = item.label.split(/\s{2,}/);
              return (
                <View style={styles.requestSectionHeader}>
                  <Text style={styles.requestSectionTitle}>{label}</Text>
                  {count ? <Text style={styles.requestSectionCount}>{count}</Text> : null}
                  <View style={styles.sectionSpacer} />
                </View>
              );
            }
            const busy = busyId === item.row.id;
            const personId = item.kind === "in" ? item.row.sender_id : item.row.receiver_id;
            /* ONE SECTION = ONE PANEL, as on the web: each heading owns a
               `.person-list` of its own, so the first row of a section carries
               the top hairline and its corners, the last carries the bottom
               ones, and the rows between are just hairlines. Avatar 44 (the
               web's 2.75rem), not 54 — a 54pt face in a 76pt row left no air. */
            const startsSection = index === 0 || requestItems[index - 1]?.kind === "heading";
            const endsSection = !requestItems[index + 1] || requestItems[index + 1]?.kind === "heading";
            return (
              <View
                style={[
                  styles.requestRow,
                  item.kind === "in" && styles.requestRowIncoming,
                  startsSection && styles.requestRowFirst,
                  endsSection && styles.requestRowLast,
                ]}
              >
                <Avatar timeline authorId={personId} size={44} />
                <View style={styles.personText}>
                  <View style={styles.personNameRow}>
                    <AnonName userId={personId} style={styles.personName} />
                    {verifiedIds.has(personId) ? <VerifiedBadge size={14} userId={personId} /> : null}
                  </View>
                  <Text style={styles.personSub} numberOfLines={1}>{item.kind === "in" ? "Wants to be friends" : "Waiting for an answer"}</Text>
                  {item.kind === "out" ? <View style={styles.pendingRow}>
                    <Text style={styles.pendingChip}>◷ Pending</Text>
                    <Text style={styles.sentDate}>Sent {new Date(item.row.created_at).toLocaleDateString(undefined, { month: "short", year: "numeric" })}</Text>
                  </View> : null}
                </View>
                <View style={styles.requestActions}>
                  {item.kind === "in" ? <>
                    <IconButton icon="checkmark" gradient size={38} disabled={busy} onPress={() => void accept(item.row.id)} accessibilityLabel="Accept friend request" />
                    <IconButton icon="close" size={38} disabled={busy} onPress={() => void decline(item.row.id)} accessibilityLabel="Decline friend request" />
                  </> : <IconButton icon="chatbubble-outline" size={38} disabled={busy} onPress={() => void openThread(personId)} accessibilityLabel="Open pending chat" />}
                  <IconButton icon="ellipsis-vertical" size={36} onPress={() => setMenuTarget({ kind: item.kind === "in" ? "incoming" : "outgoing", id: personId, requestId: item.row.id })} accessibilityLabel="Request options" />
                </View>
              </View>
            );
          }}
        />
      ) : null}

      {tab === "active" ? (
        <FlashList

          drawDistance={600}
          data={visibleActive}
          keyExtractor={(id) => id}
          contentContainerStyle={[styles.activePanel, { paddingBottom: 28 }]}
          /* `.friend-section-head`: an uppercase eyebrow, the count beside it
             in the same muted register, then ONE text action pushed to the
             right edge. This was an 18pt/900 headline with a sub-line and a
             cyan-tinted pill button — three weights and two colours for what
             the web renders as a single quiet row. */
          ListHeaderComponent={
            <View style={styles.activeHeader}>
              <View style={styles.sectionTitleRow}>
                {/* `.friend-live-dot` — presence is the section's subject, so it
                    gets a dot, not another word. */}
                <View style={styles.liveDot} />
                <Text style={styles.sectionTitle}>Online right now</Text>
              </View>
              <Text style={styles.sectionCount}>
                {visibleActive.length} {visibleActive.length === 1 ? "person" : "people"}
              </Text>
              <View style={styles.sectionSpacer} />
              <Pressable
                onPress={() => {
                  vibrate("tap");
                  setTab("discover");
                  void runMatchScan(0);
                }}
                style={styles.sectionAction}
                accessibilityRole="button"
                accessibilityLabel="Find a Match"
              >
                <Text style={styles.sectionActionText}>Find a Match</Text>
              </Pressable>
            </View>
          }
          ListEmptyComponent={
            loading ? (
              <View style={styles.discoverLoading}>
                <Spinner color={COLORS.cyan} />
              </View>
            ) : !online && activeNow.length === 0 ? (
              <EmptyState icon="cloud-offline-outline" title="You're offline" body="Connect to the internet to load this content." />
            ) : searchQuery.trim() ? (
              <EmptyState
                icon="search-outline"
                title={`No people match “${searchQuery.trim()}”`}
                body="Try a shorter name, or clear the search to see everyone again."
                actionLabel="Clear search"
                onAction={() => setSearchQuery("")}
              />
            ) : (
              <EmptyState
                panel
                icon="flash-outline"
                title="No one else is online"
                body="Active people appear here the moment they open Whisper. Check back soon — or sweep for someone new."
                actionLabel="Open Find a Match"
                onAction={() => {
                  setTab("discover");
                  void runMatchScan(0);
                }}
              />
            )
          }
          /* ONE ROW OF THE SHARED LIST, LIKE THE WEB (2026-11-19).
             Each live person used to be a self-contained card with a 40pt
             "Message" / "Add Friend" gradient bar stacked under their name —
             two cards per screen height, and a wall of saturated buttons where
             the site shows a quiet list with ONE 38pt circular action per row
             (`.friend-ico`, gradient only on the primary). */
          renderItem={({ item: id, index }) => {
            const isFriend = friendIdSet.has(id);
            const isPending = pendingIdSet.has(id);
            const last = index === visibleActive.length - 1;
            return (
              <View
                style={[
                  styles.personListRow,
                  index === 0 && styles.personListRowFirst,
                  last && styles.personListRowLast,
                ]}
              >
                <Pressable
                  style={styles.personRowMain}
                  onPress={() => {
                    if (isFriend) {
                      vibrate("tap");
                      void message(id);
                    }
                  }}
                  disabled={!isFriend}
                  accessibilityRole={isFriend ? "button" : undefined}
                  accessibilityLabel={isFriend ? `Open your chat with ${anonNameFor(id)}` : undefined}
                >
                  <View>
                    <Avatar timeline authorId={id} size={44} />
                    <View style={styles.onlineDot} />
                  </View>
                  <View style={styles.personText}>
                    <View style={styles.personNameRow}>
                      <AnonName userId={id} style={styles.personName} />
                      {verifiedIds.has(id) ? <VerifiedBadge size={14} userId={id} /> : null}
                    </View>
                    <Text style={styles.personSub} numberOfLines={1}>Active now</Text>
                  </View>
                </Pressable>
                <View style={styles.rowActions}>
                  {isFriend ? (
                    <Pressable
                      onPress={() => void message(id)}
                      style={styles.friendIcoPrimary}
                      disabled={busyId === id}
                      accessibilityRole="button"
                      accessibilityLabel={`Message ${anonNameFor(id)}`}
                    >
                      <LinearGradient
                        colors={GRADIENT_COLORS}
                        start={{ x: 0, y: 0.5 }}
                        end={{ x: 1, y: 0.5 }}
                        style={StyleSheet.absoluteFill}
                      />
                      <Ionicons name="chatbubble" size={17} color={COLORS.contrast} />
                    </Pressable>
                  ) : isPending ? (
                    /* Requested already — shown, not hidden, so the row doesn't
                       vanish the moment you tap it (the web's own reasoning). */
                    <View style={styles.friendChipStatic} accessibilityLabel="Request pending">
                      <Ionicons name="time-outline" size={12} color={COLORS.warning} />
                      <Text style={styles.friendChipStaticText}>Pending</Text>
                    </View>
                  ) : (
                    <Pressable
                      onPress={() => void addFriend(id)}
                      style={styles.friendIcoPrimary}
                      disabled={busyId === id}
                      accessibilityRole="button"
                      accessibilityLabel={`Add ${anonNameFor(id)} as a friend`}
                    >
                      <LinearGradient
                        colors={GRADIENT_COLORS}
                        start={{ x: 0, y: 0.5 }}
                        end={{ x: 1, y: 0.5 }}
                        style={StyleSheet.absoluteFill}
                      />
                      <Ionicons name="person-add" size={16} color={COLORS.contrast} />
                    </Pressable>
                  )}
                  <Pressable
                    onPress={() =>
                      setMenuTarget({
                        kind: isFriend ? "friend" : isPending ? "outgoing" : "suggested",
                        id: id,
                      })
                    }
                    style={styles.friendIco}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={`More options for ${anonNameFor(id)}`}
                  >
                    <Ionicons name="ellipsis-vertical" size={16} color={COLORS.muted} />
                  </Pressable>
                </View>
              </View>
            );
          }}
        />
      ) : null}

      {tab === "discover" ? (
        <FlashList

          drawDistance={600}
          data={visiblePeople}
          keyExtractor={(row) => row.id}
          contentContainerStyle={[styles.discoverList, { paddingBottom: 28 }]}
          ListHeaderComponent={
            <View style={styles.discoverHeader}>
              {!searching ? (
                <>
                  <OnlineNowRail
                    people={railPeople}
                    verifiedIds={verifiedIds}
                    moreCount={railMoreCount}
                    onOpen={(id) => void message(id)}
                    onSeeAll={() => setTab("active")}
                    busyId={busyId}
                  />
                  {requestCount > 0 ? (
                    <FriendRequestsCard
                      count={requestCount}
                      names={incoming.filter((row) => !blockedIds.has(row.sender_id)).slice(0, 3).map((row) => anonNameFor(row.sender_id))}
                      ids={incoming.filter((row) => !blockedIds.has(row.sender_id)).slice(0, 3).map((row) => row.sender_id)}
                      verifiedIds={verifiedIds}
                      onOpen={() => setTab("requests")}
                    />
                  ) : null}
                  <View style={styles.findPeopleHeader}>
                    <Text style={styles.discoverSectionTitle}>Find people</Text>
                  </View>
                  <FindMatchSection
                    state={matchState}
                    candidates={matchCandidates}
                    onScan={() => void runMatchScan(0)}
                    onScanAgain={() => void runMatchScan(matchPage + 1)}
                    onClose={() => {
                      setMatchState("idle");
                      setMatchCandidates([]);
                    }}
                    onAddFriend={addFriend}
                    busyId={busyId}
                    requestedIds={pendingIdSet}
                    onlineIds={onlineIds}
                    myCountryCode={myCountryCode}
                    verifiedIds={verifiedIds}
                    hasMore={matchHasMore}
                  />
                </>
              ) : null}
              <View style={styles.discoverSectionHeader}>
                <Text style={styles.discoverSectionTitle}>People you may know</Text>
                <Text style={styles.discoverSectionCount}>{visiblePeople.length} {visiblePeople.length === 1 ? "person" : "people"}</Text>
              </View>
            </View>
          }
          ListEmptyComponent={
            loading || discoverLoading ? (
              <View style={styles.discoverLoading}>
                <Spinner color={COLORS.cyan} />
              </View>
            ) : !online && people.length === 0 ? (
              <EmptyState icon="cloud-offline-outline" title="You're offline" body="Connect to the internet to load this content." />
            ) : searchQuery.trim() ? (
              <EmptyState
                icon="search-outline"
                title={`No people match “${searchQuery.trim()}”`}
                body="Try a shorter name, or clear the search to see everyone again."
                actionLabel="Clear search"
                onAction={() => setSearchQuery("")}
              />
            ) : (
              <EmptyState
                panel
                icon="compass-outline"
                title="No one new right now"
                body="You have reached everyone on Whisper for now. New people show up here as they join — or bring someone yourself."
                actionLabel="Invite a friend"
                onAction={() => void invite()}
              />
            )
          }
          ListFooterComponent={
            hasMorePeople ? (
              <View style={styles.discoverFooter}>
                <GradientButton
                  label="Show more people"
                  variant="glass"
                  loading={discoverLoading}
                  onPress={() => {
                    if (related) void loadPeople(discoverPage + 1, related);
                  }}
                  style={styles.moreBtn}
                />
              </View>
            ) : null
          }
          renderItem={({ item, index }) => {
            const online = onlineIds.has(item.id);
            return (
              <View style={[styles.discoverPersonRow, index === 0 && styles.discoverPersonRowFirst, index === visiblePeople.length - 1 && styles.discoverPersonRowLast]}>
                <View>
                  <Avatar timeline authorId={item.id} size={40} />
                  {online ? <View style={styles.discoverOnlineDot} /> : null}
                </View>
                <View style={styles.personText}>
                  <View style={styles.personNameRow}>
                    <AnonName userId={item.id} style={styles.personName} />
                    {verifiedIds.has(item.id) ? <VerifiedBadge size={14} userId={item.id} /> : null}
                  </View>
                  <Text style={styles.personSub} numberOfLines={1}>
                    {online ? "Active now" : "New on Whisper"}
                  </Text>
                </View>
                <View style={styles.discoverRowActions}>
                  <Pressable
                    onPress={() => void addFriend(item.id)}
                    disabled={pendingIdSet.has(item.id) || busyId === item.id}
                    style={styles.discoverAddButton}
                    accessibilityRole="button"
                    accessibilityLabel={pendingIdSet.has(item.id) ? `Request pending for ${anonNameFor(item.id)}` : `Add ${anonNameFor(item.id)} as a friend`}
                  >
                    <LinearGradient
                      colors={GRADIENT_COLORS}
                      start={{ x: 0, y: 0.5 }}
                      end={{ x: 1, y: 0.5 }}
                      style={StyleSheet.absoluteFill}
                    />
                    {pendingIdSet.has(item.id) ? (
                      <Ionicons name="checkmark" size={18} color={COLORS.contrast} />
                    ) : busyId === item.id ? (
                      <Spinner color={COLORS.contrast} size="small" />
                    ) : (
                      <Ionicons name="person-add-outline" size={18} color={COLORS.contrast} />
                    )}
                  </Pressable>
                  <Pressable
                    onPress={() => setMenuTarget({ kind: "suggested", id: item.id })}
                    style={styles.discoverMenuButton}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`More options for ${anonNameFor(item.id)}`}
                  >
                    <Ionicons name="ellipsis-vertical" size={16} color={COLORS.muted} />
                  </Pressable>
                </View>
              </View>
            );
          }}
        />
      ) : null}

      {/* NO PRIVATE DOCK. This screen used to render its own six-item bar
          (the retired design with a Coins tab, Discover hard-coded active).
          Friends is a root-stack screen: the real dock lives in (tabs)
          below, and this copy (a) resurfaced the old UI over the new one
          and (b) pushed the (tabs) group as a new stack screen, stacking a
          SECOND copy of the tab navigator — two docks, two highlights,
          and a Back that revealed a stale scene. The bar below is the
          one true dock; this screen returns to it with Back, like every
          other pushed screen. */}

      {/* Sheets */}
      <Sheet
        visible={!!menuTarget}
        onClose={() => setMenuTarget(null)}
        title={menuTarget ? menuName : "Options"}
        showClose={false}
      >
        {menuTarget ? (
          <>
            {/* The web action sheet repeats the identity below its modal title:
                it keeps the person, relationship and badge in view while the
                destructive rows are being considered. */}
            <View style={borderlessPopupStyle(styles.menuIdentity)}>
              <View style={borderlessPopupStyle(styles.menuAvatarWrap)}>
                <Avatar authorId={menuTarget.id} size={52} />
                {onlineIds.has(menuTarget.id) ? <View style={borderlessPopupStyle(styles.menuOnlineDot)} /> : null}
              </View>
              <View style={borderlessPopupStyle(styles.menuIdentityCopy)}>
                <View style={borderlessPopupStyle(styles.menuNameRow)}>
                  <Text style={styles.menuIdentityName} numberOfLines={1}>
                    {menuName}
                  </Text>
                  {menuVerified ? <VerifiedBadge size={16} userId={menuTarget?.id} /> : null}
                </View>
                <Text style={styles.menuIdentitySubtitle} numberOfLines={1}>
                  {menuSubtitle}
                </Text>
              </View>
            </View>

            {menuTarget.kind === "friend" && (
              <>
                <SheetRow
                  icon="chatbubble-outline"
                  label="Message"
                  detail="Open your private thread"
                  neutral
                  showChevron={false}
                  onPress={() => {
                    setMenuTarget(null);
                    void message(menuTarget.id);
                  }}
                />
                <SheetRow
                  icon="person-remove-outline"
                  label="Remove friend"
                  detail="Keeps your chat history, ends the friendship"
                  danger
                  showChevron={false}
                  onPress={() => {
                    setMenuTarget(null);
                    setConfirmRemove(menuTarget.id);
                  }}
                />
                <SheetRow
                  icon="ban-outline"
                  label="Block"
                  detail="No whispers, calls or requests from them"
                  danger
                  showChevron={false}
                  onPress={() => {
                    setMenuTarget(null);
                    setConfirmBlock(menuTarget.id);
                  }}
                />
              </>
            )}
            {menuTarget.kind === "suggested" && (
              <>
                <SheetRow
                  icon="person-add-outline"
                  label="Add friend"
                  detail="Sends an anonymous request"
                  neutral
                  showChevron={false}
                  onPress={() => {
                    setMenuTarget(null);
                    void addFriend(menuTarget.id);
                  }}
                />
                <SheetRow
                  icon="ban-outline"
                  label="Block"
                  danger
                  showChevron={false}
                  onPress={() => {
                    setMenuTarget(null);
                    setConfirmBlock(menuTarget.id);
                  }}
                />
              </>
            )}
            {menuTarget.kind === "incoming" && (
              <>
                <SheetRow
                  icon="checkmark-outline"
                  label="Accept request"
                  detail="You can message each other privately"
                  neutral
                  showChevron={false}
                  onPress={() => {
                    setMenuTarget(null);
                    if (menuTarget.requestId) void accept(menuTarget.requestId);
                  }}
                />
                <SheetRow
                  icon="close-outline"
                  label="Decline"
                  danger
                  showChevron={false}
                  onPress={() => {
                    setMenuTarget(null);
                    if (menuTarget.requestId) void decline(menuTarget.requestId);
                  }}
                />
                <SheetRow
                  icon="ban-outline"
                  label="Block"
                  danger
                  showChevron={false}
                  onPress={() => {
                    setMenuTarget(null);
                    setConfirmBlock(menuTarget.id);
                  }}
                />
              </>
            )}
            {menuTarget.kind === "outgoing" && (
              <>
                <SheetRow
                  icon="chatbubble-outline"
                  label="Message"
                  detail="They can read it once they accept"
                  neutral
                  showChevron={false}
                  onPress={() => {
                    setMenuTarget(null);
                    void openThread(menuTarget.id);
                  }}
                />
                <SheetRow
                  icon="close-outline"
                  label="Cancel request"
                  danger
                  showChevron={false}
                  onPress={() => {
                    setMenuTarget(null);
                    if (menuTarget.requestId) void cancel(menuTarget.requestId);
                  }}
                />
                <SheetRow
                  icon="ban-outline"
                  label="Block"
                  danger
                  showChevron={false}
                  onPress={() => {
                    setMenuTarget(null);
                    setConfirmBlock(menuTarget.id);
                  }}
                />
              </>
            )}

            <Pressable
              style={borderlessPopupStyle(styles.menuFooter)}
              onPress={() => {
                setMenuTarget(null);
                setBlockedSheet(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Manage blocked users"
            >
              <Ionicons name="shield-outline" size={15} color={COLORS.muted} />
              <Text style={styles.menuFooterText}>Manage blocked users</Text>
            </Pressable>
          </>
        ) : null}
      </Sheet>

      <ConfirmSheet
        visible={!!confirmRemove}
        title="Remove friend?"
        message="You'll both drop off each other's friends list. Your chat history stays."
        confirmLabel="Remove"
        destructive
        busy={!!busyId}
        onConfirm={() => confirmRemove && void unfriend(confirmRemove).then(() => setConfirmRemove(null))}
        onCancel={() => setConfirmRemove(null)}
      />

      <ConfirmSheet
        visible={!!confirmBlock}
        title="Block user?"
        message="They can't whisper, call or request you while it stands. Your friendship is paused, not deleted — unblocking brings it straight back."
        confirmLabel="Block"
        destructive
        busy={!!busyId}
        onConfirm={() => confirmBlock && void blockPerson(confirmBlock)}
        onCancel={() => setConfirmBlock(null)}
      />

      <Sheet
        visible={blockedSheet}
        onClose={() => setBlockedSheet(false)}
        title="Blocked accounts"
        subtitle="A block pauses messages and calls. Unblock to resume the friendship."
        scroll
        maxHeightRatio={0.6}
        showHandle
      >
        <View style={borderlessPopupStyle({ paddingBottom: 12 })}>

          {myBlocked.length === 0 ? (
            <Text style={styles.blockedHint}>No blocked accounts.</Text>
          ) : (
            myBlocked.map((id) => (
              <View key={id} style={borderlessPopupStyle(styles.blockedRow)}>
                <Avatar authorId={id} size={48} />
                <View style={borderlessPopupStyle({ flex: 1 })}>
                  <View style={borderlessPopupStyle(styles.personNameRow)}>
                    <AnonName userId={id} style={styles.personName} />
                    {verifiedIds.has(id) ? <VerifiedBadge size={14} userId={id} /> : null}
                  </View>
                  <Text style={styles.personSub}>Friendship paused</Text>
                </View>
                <GradientButton
                  label={unblockBusy === id ? "…" : "Unblock"}
                  size="sm"
                  fullWidth={false}
                  onPress={() => void doUnblock(id)}
                  style={{ width: 90, minWidth: 90, height: 36, paddingHorizontal: 0, borderRadius: 10 }}
                />
              </View>
            ))
          )}
        </View>
      </Sheet>
    </Screen>
  );
}

/* ---------------------------------------------------------------------------
 * Radar
 * ------------------------------------------------------------------------ */

function NativeRadarSweep() {
  const styles = useStyles(makeStyles);
  const rotation = useSharedValue(0);

  useEffect(() => {
    rotation.value = withRepeat(
      withTiming(360, { duration: MIN_RADAR_SWEEP_MS, easing: Easing.linear }),
      -1,
      false
    );
  
return () => { cancelAnimation(rotation); };
}, [rotation]);

  const sweepStyle = useAnimatedStyle(() => ({
    transform: [{ rotateZ: `${rotation.value}deg` }],
  }));

  return (
    <View style={styles.radarSweepWrap}>
      <View style={styles.radarSweep}>
        <View style={[styles.radarRing, styles.radarRingOuter]} />
        <View style={[styles.radarRing, styles.radarRingMiddle]} />
        <View style={[styles.radarRing, styles.radarRingInner]} />
        <Animated.View style={[styles.radarSweepArm, sweepStyle]} />
        <View style={styles.radarSweepCenter} />
      </View>
      <Text style={styles.radarTitle}>Sweeping your region…</Text>
      <Text style={styles.radarSub}>Looking for people active recently</Text>
    </View>
  );
}

function FindMatchSection({
  state,
  candidates,
  onScan,
  onScanAgain,
  onClose,
  onAddFriend,
  busyId,
  requestedIds,
  onlineIds,
  myCountryCode,
  verifiedIds,
  hasMore,
}: {
  state: "idle" | "scanning" | "results";
  candidates: MatchCandidate[];
  onScan: () => void;
  onScanAgain: () => void;
  onClose: () => void;
  onAddFriend: (id: string) => void;
  busyId: string | null;
  requestedIds: ReadonlySet<string>;
  onlineIds: Set<string>;
  myCountryCode: string | null;
  verifiedIds: ReadonlySet<string>;
  hasMore: boolean;
}) {
  const styles = useStyles(makeStyles);

  if (state === "idle") {
    return (
      <View style={styles.radarCard}>
        <View style={styles.radarIcon}>
          <Ionicons name="scan-outline" size={24} color={COLORS.cyan} />
        </View>
        <View style={styles.radarCopy}>
          <Text style={styles.radarTitle}>Find a Match</Text>
          <Text style={styles.radarSub}>Sweep for people active in your region — your chosen country only, never a location.</Text>
        </View>
        <GradientButton
          label="Scan"
          icon="sparkles-outline"
          size="sm"
          fullWidth={false}
          onPress={onScan}
          style={styles.radarScanButton}
        />
      </View>
    );
  }

  if (state === "scanning") {
    return (
      <View style={[styles.radarCard, { minHeight: 185, justifyContent: "center" }]}>
        <NativeRadarSweep />
      </View>
    );
  }

  return (
    <View style={styles.resultsCard}>
      <View style={styles.resultsHeader}>
        <View style={styles.resultsTitleRow}>
          <Text style={styles.resultsTitle}>Matches on this sweep</Text>
          <View style={styles.countPill}>
            <Text style={styles.countPillText}>{candidates.length}</Text>
          </View>
        </View>
        <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close match results">
          <Ionicons name="close" size={20} color={COLORS.muted} />
        </Pressable>
      </View>

      {candidates.length === 0 ? (
        <View style={styles.matchEmpty}>
          <Ionicons name="scan-outline" size={21} color={COLORS.cyan} />
          <Text style={styles.radarSub}>No matches on this sweep</Text>
          <Text style={styles.matchEmptyDetail}>New people appear as they join and set their country.</Text>
        </View>
      ) : (
        <View style={styles.matchGrid}>
          {candidates.map((c) => {
            const sameRegion = Boolean(myCountryCode) && c.country_code === myCountryCode;
            const region = c.country_code ? countryNameFromCode(c.country_code) : "Nearby";
            return (
              <View key={c.profile_id} style={styles.matchTile}>
                <View>
                  <Avatar authorId={c.profile_id} size={56} />
                  {onlineIds.has(c.profile_id) && <View style={styles.onlineDot} />}
                </View>
                <View style={styles.matchTileName}>
                  <AnonName userId={c.profile_id} style={styles.matchTileNameText} />
                  {verifiedIds.has(c.profile_id) ? <VerifiedBadge size={14} userId={c.profile_id} /> : null}
                </View>
                <Text style={[styles.matchTileRegion, sameRegion && styles.matchTileRegionSame]} numberOfLines={1}>
                  {sameRegion ? "Your region" : region}
                </Text>
                {c.active_recent ? <Text style={styles.resultActive}>Active recently</Text> : null}
                <GradientButton
                  label={requestedIds.has(c.profile_id) ? "Requested" : busyId === c.profile_id ? "…" : "Add"}
                  disabled={requestedIds.has(c.profile_id)}
                  icon={busyId === c.profile_id ? undefined : "person-add-outline"}
                  size="sm"
                  onPress={() => onAddFriend(c.profile_id)}
                  style={styles.matchTileAdd}
                />
              </View>
            );
          })}
        </View>
      )}

      {hasMore ? (
        <Pressable onPress={onScanAgain} style={styles.scanAgain} accessibilityRole="button">
          <Ionicons name="scan-outline" size={15} color={COLORS.cyan} />
          <Text style={styles.scanAgainText}>Scan again</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const makeStyles = () => {
  const isDark = GLASS.tint === "dark";
  return StyleSheet.create({
  hero: {
    paddingTop: 4,
    paddingBottom: 2,
  },
  heroChip: { marginRight: 2 },
  heroGlowLeft: {
    position: "absolute",
    left: -82,
    bottom: -115,
    width: 260,
    height: 260,
    borderRadius: 130,
    backgroundColor: "transparent",
  },
  heroGlowRight: {
    position: "absolute",
    right: -100,
    top: -95,
    width: 280,
    height: 280,
    borderRadius: 140,
    backgroundColor: "transparent",
  },
  heroTop: { flexDirection: "row", alignItems: "center", minHeight: 40, gap: 9 },
  heroTopSpacer: { flex: 1 },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  inviteButton: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 999,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    // 12% purple tint, 32% purple hairline, `color: var(--theme-text)`.
    backgroundColor: "rgba(139,92,246,0.12)",
    borderWidth: 1,
    borderColor: "rgba(139,92,246,0.32)",
  },
  inviteText: { fontSize: 12.5, fontWeight: "800", color: COLORS.text },
  heroBlockedButton: {
    width: 39,
    height: 39,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: GLASS.buttonSecondary.bg,
    borderWidth: 1,
    borderColor: GLASS.buttonSecondary.border,
  },
  /* `.friends-tile` — 2.9rem (46pt), radius-lg (16), the brand ramp. It was a
     58pt rounded-18 slab, which made the header read as an app icon rather
     than the site's small identity tile. */
  heroIdentity: { flexDirection: "row", alignItems: "center", gap: 14, marginTop: 16 },
  heroIcon: {
    width: 46,
    height: 46,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  heroCopy: { flex: 1, gap: 2 },
  /* `.page-title` — text-2xl (24pt) / 2.6 tracking -0.019em, weight 800. */
  heroTitle: { color: COLORS.text, fontSize: 24, lineHeight: 31, fontWeight: "800", letterSpacing: -0.46 },
  /* `.friends-tagline` — text-sm (13pt) / 19 leading, muted. */
  heroSubtitle: { color: COLORS.muted, fontSize: 13, lineHeight: 19, fontWeight: "400" },
  statsRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 7, marginTop: 16 },
  statChip: {
    flexGrow: 0,
    flexShrink: 0,
    height: 32,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 11,
    borderRadius: 999,
    backgroundColor: isDark ? "rgba(255,255,255,0.05)" : GLASS.buttonSecondary.bg,
    borderWidth: 1,
    borderColor: isDark ? "rgba(255,255,255,0.08)" : GLASS.border,
  },
  statChipActive: { backgroundColor: "rgba(139,92,246,0.14)", borderColor: "rgba(168,85,247,0.45)" },
  statDot: { width: 7, height: 7, borderRadius: 4 },
  statValue: { color: COLORS.text, fontSize: 13.5, lineHeight: 16, fontWeight: "800" },
  statLabel: { color: COLORS.muted, fontSize: 12, fontWeight: "600" },
  /* `.friends-deck` — search and tabs travel as one control block, separated
     from the list by a single bottom hairline (the site never draws a line
     above it; the hero's own spacing does that job). */
  /* `.friends-deck` on a wide web column, brought to the phone: one curved
     card, not a square white slab fused to the list. The page behind it is
     the theme canvas, so light mode stays light and dark mode stays dark. */
  controlDeck: {
    gap: 10,
    marginTop: 18,
    marginBottom: 14,
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 12,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceSolid,
    overflow: "hidden",
  },
  friendSearch: { minHeight: 46, borderRadius: 999 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14, gap: 12 },
  title: { color: COLORS.text, fontSize: 22, fontWeight: "900" },
  subtitle: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },

  /* The Friends hub passes `bare` to the web control, so the track has NO fill
     and NO hairline — the deck is the surface and only the selected pill is
     painted. (`rounded-2xl p-1 gap-1` still set the geometry.) */
  segmented: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 4,
    padding: 4,
    borderRadius: 16,
  },
  /* Web `.segmented-tab`: icon and label sit on one line inside the pill,
     not stacked into four tall tiles. */
  segment: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    minHeight: 40,
    paddingHorizontal: 6,
    paddingVertical: 8,
    borderRadius: 12,
    overflow: "hidden",
  },
  tabLabel: { color: COLORS.muted, fontSize: 12, fontWeight: "700", flexShrink: 1 },
  tabLabelOn: { color: COLORS.contrast },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 16, marginBottom: 10, paddingHorizontal: 2 },
  sectionTitleWrap: { flexDirection: "row", alignItems: "baseline", gap: 8, flex: 1, minWidth: 0 },
  /* `.eyebrow`: text-2xs (11pt), 0.12em tracking, 700. */
  sectionTitle: { color: COLORS.muted, fontSize: 11, fontWeight: "700", letterSpacing: 1.32, textTransform: "uppercase" },
  /* `.friend-section-count`: 0.68rem, 650, 0.02em. */
  sectionCount: { color: COLORS.muted, fontSize: 10.9, fontWeight: "600", letterSpacing: 0.22, textTransform: "uppercase" },
  sectionTitleRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  /* `.friend-live-dot` — 0.42rem success dot. */
  liveDot: { width: 6.7, height: 6.7, borderRadius: 3.35, backgroundColor: COLORS.success },
  countPill: { minWidth: 25, height: 23, paddingHorizontal: 7, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.cyanSoft, borderWidth: 1, borderColor: GLASS.borderStrong },
  countPillText: { color: COLORS.text, fontSize: 12, fontWeight: "900" },
  manageButton: { paddingVertical: 4, paddingHorizontal: 8, borderRadius: 999 },
  manageText: { color: COLORS.purple, fontSize: 13, fontWeight: "800" },
  manageHint: { color: COLORS.muted, fontSize: 12, lineHeight: 17, marginHorizontal: 4, marginBottom: 10 },
  filterRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 12 },
  filterPill: {
    height: 28,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: GLASS.buttonSecondary.bg,
    borderWidth: 1,
    borderColor: GLASS.buttonSecondary.border,
  },
  filterPillOn: { borderColor: COLORS.purple },
  /* A Text with no `color` paints with the platform default, which is BLACK on
     Android — invisible on the dark ground. This is the whole of the "the Friends
     nav text renders black" report: the dock and the sort pills were the only two
     places in the app whose labels never asked the palette for anything. */
  filterText: { color: COLORS.muted, fontSize: 11, fontWeight: "700" },
  filterTextOn: { color: COLORS.purple },
  filterDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: COLORS.subtle },
  filterDotOn: { backgroundColor: COLORS.success },
  friendScroll: { flex: 1, minHeight: 0 },
  friendScrollContent: { paddingBottom: 28 },
  /* `.person-list`: radius-2xl, one hairline between rows, rows paint none of
     their own corners. */
  friendListCard: {
    overflow: "hidden",
    borderRadius: 24,
    backgroundColor: COLORS.surfaceSolid,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  /* `.friend-row` — 40pt avatar + 0.75rem vertical padding ≈ 64pt, not 86. */
  friendRow: { minHeight: 64, flexDirection: "row", alignItems: "center", gap: 8, paddingRight: 13, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: COLORS.border },
  friendRowLast: { borderBottomWidth: 0 },
  friendRowMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingLeft: 14, paddingRight: 4 },
  friendRowText: { flex: 1, minWidth: 0, gap: 3 },
  friendRowName: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
  friendNameRow: { flexDirection: "row", alignItems: "center", gap: 5, minWidth: 0 },
  friendMetaLine: { flexDirection: "row", alignItems: "center", gap: 5 },
  friendRowSub: { color: COLORS.muted, fontSize: 12, fontWeight: "600" },
  friendRowOnline: { color: COLORS.success },
  friendRowDate: { color: COLORS.subtle, fontSize: 10.5, fontWeight: "600" },
  friendOnlineDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: COLORS.success },
  friendRowActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  menuIdentity: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: GLASS.border,
  },
  menuAvatarWrap: { position: "relative" },
  menuOnlineDot: {
    position: "absolute",
    right: 0,
    bottom: 0,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: COLORS.success,
    borderWidth: 2,
    borderColor: COLORS.background,
  },
  menuIdentityCopy: { flex: 1, minWidth: 0, gap: 2 },
  menuNameRow: { flexDirection: "row", alignItems: "center", gap: 5, minWidth: 0 },
  menuIdentityName: { flexShrink: 1, color: COLORS.text, fontSize: 16, fontWeight: "800" },
  menuIdentitySubtitle: { color: COLORS.muted, fontSize: 12, fontWeight: "600" },
  menuFooter: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingTop: 14,
    paddingBottom: 5,
  },
  menuFooterText: { color: COLORS.muted, fontSize: 12.5, fontWeight: "700" },
  messageCircle: { width: 38, height: 38, borderRadius: 19, overflow: "hidden" },
  messageCircleGradient: { flex: 1, alignItems: "center", justifyContent: "center" },
  menuCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: GLASS.buttonSecondary.bg,
    borderWidth: 1,
    borderColor: GLASS.buttonSecondary.border,
  },
  removeFriendButton: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 9, borderRadius: 14, borderWidth: 1, borderColor: COLORS.danger, backgroundColor: GLASS.buttonSecondary.bg },
  removeFriendText: { color: COLORS.danger, fontSize: 11.5, fontWeight: "800" },
  /* Paired exactly like the real dock (app/(tabs)/_layout.tsx): the active item
     takes the accent, the resting items take muted text — not an opacity wash on
     black text, which is what made both states unreadable in dark. */
  // `.app-tabbar-count` / count chips: solid accent-pink, white digits.
  /* `.segmented-tab` badge: 16pt pill, accent on the resting track and a
     translucent ink-on-brand when its segment is selected. */
  tabBadge: {
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(139,92,246,0.26)",
  },
  tabBadgeOn: { backgroundColor: "rgba(255,255,255,0.20)" },
  tabBadgeText: { color: COLORS.purple, fontSize: 10, fontWeight: "900" },
  tabBadgeTextOn: { color: COLORS.contrast },

  /* The Active list is one surface like the others; rows supply their own
     hairlines and the first/last supply the corners. */
  activePanel: { gap: 0 },
  /* `.person-list` + `.friend-row`: one continuous surface. Only the first and
     last rows carry the panel's corners; the rest are separated by a hairline,
     so the list reads as a list and not as a stack of cards. */
  personListRow: {
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingRight: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
    backgroundColor: COLORS.surfaceSolid,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
  },
  personListRowFirst: { borderTopWidth: StyleSheet.hairlineWidth, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  personListRowLast: { borderBottomWidth: 0, borderBottomLeftRadius: 24, borderBottomRightRadius: 24 },
  personRowMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 14, paddingVertical: 12 },
  rowActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  /* `.friend-ico` — 2.35rem circular control on `fill-1` with its hairline. */
  friendIco: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.card,
  },
  /* `.friend-ico[data-primary]` — the one saturated control on the row. */
  friendIcoPrimary: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  /* `.friend-chip-static[data-warning]`. */
  friendChipStatic: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 26,
    paddingHorizontal: 9,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(245,158,11,0.30)",
    backgroundColor: "rgba(245,158,11,0.10)",
  },
  friendChipStaticText: { color: COLORS.warning, fontSize: 11.5, fontWeight: "700" },

  blockedButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: GLASS.background,
  },
  blockedBadge: {
    position: "absolute",
    top: 2,
    right: 2,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.danger,
  },
  blockedBadgeText: { color: COLORS.contrast, fontSize: 9, fontWeight: "900" },
  blockedHint: { color: COLORS.muted, fontSize: 13, lineHeight: 19 },
  blockedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  onlineDot: {
    position: "absolute",
    right: 1,
    bottom: 1,
    width: 13,
    height: 13,
    borderRadius: 7,
    backgroundColor: COLORS.success,
    borderWidth: 2.5,
    borderColor: COLORS.background,
  },
  personText: { flex: 1, gap: 1 },
  personNameRow: { flexDirection: "row", alignItems: "center", gap: 5, minWidth: 0 },
  personName: { color: COLORS.text, fontSize: 16, fontWeight: "700", flexShrink: 1 },
  personSub: { color: COLORS.muted, fontSize: 12, fontWeight: "600" },


  addRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 14 },
  addBtn: { width: 82 },
  moreBtn: { marginTop: 6 },
  /* `.friend-section-head` — `min-height 1.6rem`, `margin-bottom .7rem`,
     `gap .5rem`, `padding-inline .15rem`. */
  activeHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 26,
    marginBottom: 11,
    paddingHorizontal: 2,
  },
  sectionSpacer: { flex: 1 },
  /* `.friend-section-action` — a text button in the accent, not a filled pill. */
  sectionAction: { paddingHorizontal: 6, paddingVertical: 4, borderRadius: 999 },
  sectionActionText: { color: COLORS.purple, fontSize: 12, fontWeight: "800" },
  findPeopleHeader: { paddingHorizontal: 2, marginBottom: 2 },
  /* `.friend-section` (margin-top 1.6rem) + `.friend-section-head`. */
  requestSectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 26,
    marginTop: 18,
    marginBottom: 10,
    paddingHorizontal: 2,
  },
  requestSectionTitle: { color: COLORS.muted, fontSize: 11, fontWeight: "700", letterSpacing: 1.32, textTransform: "uppercase" },
  requestSectionCount: { color: COLORS.muted, fontSize: 10.9, fontWeight: "600", letterSpacing: 0.22, textTransform: "uppercase" },
  /* `.person-list` + `.friend-row`: one surface, a hairline under each row, an
     accent rail on an incoming ask, and no per-row corners. */
  requestList: { paddingBottom: 28 },
  requestRow: {
    minHeight: 76,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    backgroundColor: COLORS.surfaceSolid,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
  },
  requestRowFirst: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  requestRowLast: { borderBottomLeftRadius: 24, borderBottomRightRadius: 24 },
  requestRowIncoming: { backgroundColor: "rgba(139,92,246,0.07)", borderLeftWidth: 2, borderLeftColor: COLORS.purple },
  requestActions: { flexDirection: "row", alignItems: "center", gap: 3 },
  pendingRow: { flexDirection: "row", flexWrap: "wrap", gap: 5, marginTop: 7 },
  pendingChip: { color: COLORS.warning, fontSize: 10, fontWeight: "700", backgroundColor: "rgba(245,158,11,0.1)", borderRadius: 10, paddingHorizontal: 7, paddingVertical: 4 },
  sentDate: { color: COLORS.muted, fontSize: 10, paddingVertical: 4 },
  discoverHeader: { gap: 14, marginBottom: 8 },
  discoverList: { paddingTop: 8 },
  discoverSectionHeader: { flexDirection: "row", alignItems: "baseline", gap: 8, paddingHorizontal: 2, marginTop: 4 },
  discoverSectionTitle: { color: COLORS.muted, fontSize: 11, fontWeight: "700", letterSpacing: 1.32, textTransform: "uppercase" },
  discoverSectionCount: { color: COLORS.muted, fontSize: 10.9, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.22 },
  discoverLoading: { padding: 30, alignItems: "center" },
  discoverFooter: { paddingBottom: 28 },
  discoverPersonRow: {
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceSolid,
  },
  discoverPersonRowFirst: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  discoverPersonRowLast: {
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  discoverRowActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  discoverAddButton: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  discoverMenuButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: GLASS.buttonSecondary.bg,
    borderWidth: 1,
    borderColor: GLASS.buttonSecondary.border,
  },
  discoverOnlineDot: { position: "absolute", right: 0, bottom: 0, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: COLORS.background, backgroundColor: COLORS.success },

  radarCard: {
    minHeight: 84,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: isDark ? "rgba(255,255,255,0.08)" : GLASS.border,
    backgroundColor: isDark ? "rgba(18,18,24,0.88)" : GLASS.card.bg,
    gap: 12,
    overflow: "hidden",
  },
  radarGlow: { position: "absolute", right: -50, bottom: -56, width: 140, height: 140, borderRadius: 70, backgroundColor: "transparent" },
  radarIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: "rgba(34,211,238,0.12)",
    borderWidth: 1,
    borderColor: "rgba(34,211,238,0.28)",
    alignItems: "center",
    justifyContent: "center",
  },
  radarCopy: { flex: 1, minWidth: 0, gap: 3 },
  radarTitle: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
  radarSub: { color: COLORS.muted, fontSize: 12, lineHeight: 16 },
  radarScanButton: { minWidth: 78, height: 36 },
  radarSweepWrap: { alignItems: "center", justifyContent: "center", gap: 7 },
  radarSweep: { width: 106, height: 106, borderRadius: 53, alignItems: "center", justifyContent: "center", overflow: "hidden", backgroundColor: "rgba(34,211,238,0.06)", borderWidth: 1, borderColor: "rgba(34,211,238,0.35)" },
  radarRing: { position: "absolute", borderRadius: 999, borderWidth: 1, borderColor: "rgba(34,211,238,0.22)" },
  radarRingOuter: { width: 86, height: 86, borderRadius: 43 },
  radarRingMiddle: { width: 58, height: 58, borderRadius: 29 },
  radarRingInner: { width: 29, height: 29, borderRadius: 15 },
  radarSweepArm: { position: "absolute", width: 1, height: 49, top: 3, backgroundColor: COLORS.cyan },
  radarSweepCenter: { width: 8, height: 8, borderRadius: 4, backgroundColor: COLORS.cyan },


  resultsCard: {
    padding: 16,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderColor: GLASS.border,
  },
  resultsHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 },
  resultsTitleRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  resultsTitle: { color: COLORS.cyan, fontSize: 14, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.5 },
  matchGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 10 },
  matchTile: {
    width: "48.5%",
    alignItems: "center",
    gap: 5,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: GLASS.card.bg,
    paddingTop: 14,
    paddingHorizontal: 10,
    paddingBottom: 12,
  },
  matchTileName: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, maxWidth: "100%" },
  matchTileNameText: { color: COLORS.text, fontSize: 13, fontWeight: "700", textAlign: "center", flexShrink: 1 },
  matchTileRegion: {
    color: COLORS.muted,
    fontSize: 10,
    fontWeight: "700",
    textAlign: "center",
    overflow: "hidden",
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
    backgroundColor: FILLS[2],
  },
  matchTileRegionSame: { color: COLORS.cyan, backgroundColor: "rgba(34,211,238,0.16)" },
  matchTileAdd: { alignSelf: "stretch", marginTop: 4 },
  resultActive: { color: COLORS.success, fontSize: 9.5, fontWeight: "800", textAlign: "center" },
  matchEmpty: { alignItems: "center", justifyContent: "center", minWidth: 220, gap: 5, paddingVertical: 10 },
  matchEmptyDetail: { color: COLORS.muted, fontSize: 11, lineHeight: 16, textAlign: "center", maxWidth: 240 },
  scanAgain: { alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 6, marginTop: 14, paddingVertical: 8, paddingHorizontal: 16 },
  scanAgainText: { color: COLORS.cyan, fontSize: 13, fontWeight: "700" },
  });
};

