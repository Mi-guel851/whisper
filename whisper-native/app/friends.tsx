import Ionicons from "@expo/vector-icons/Ionicons";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { safeErrorMessage } from "@/lib/errors";
import { BLUR_METHOD } from "@/lib/blur";
import { useLocalSearchParams, router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, Share as RNShare, StyleSheet, Text, View, ScrollView } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming, Easing } from "react-native-reanimated";

import { Avatar } from "@/components/Avatar";
import FriendRequestsCard from "@/components/friends/FriendRequestsCard";
import OnlineNowRail from "@/components/friends/OnlineNowRail";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { GradientButton } from "@/components/GradientButton";
import { SearchField } from "@/components/Input";
import { EmptyState, Screen } from "@/components/Screen";
import { GhostMark } from "@/components/Logo";
import { ConfirmSheet, Sheet, SheetRow } from "@/components/Sheet";
import {
  acceptRequest,
  cancelRequest,
  declineRequest,
  fetchDiscoverPage,
  fetchFriendRows,
  fetchProfileByUsername,
  fetchRelatedUserIds,
  fetchOwnCountryCode,
  fetchRequestRows,
  findMatchCandidates,
  openPendingThread,
  removeFriend,
  sendFriendRequest,
  startChatWithFriend,
  type FriendProfile,
  type FriendRequestRow,
  type FriendRow,
  type RelatedUserIds,
  type MatchCandidate,
} from "@/lib/friends";
import { blockUser, fetchBlockedIds, unblockUser } from "@/lib/blocks";
import { BackButton } from "@/components/ui/BackButton";
import { countryNameFromCode } from "@/lib/countries";
import { useBadges } from "@/lib/badges";
import { useAnonName, anonymousDisplayName } from "@/lib/identity";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { subscriptionTopic } from "@/lib/realtime";
import { presenceManager } from "@/lib/presence";
import { useToast } from "@/lib/toast";
import { CARD_SHADOW, COLORS, GLASS, GLASS_LEVELS, GRADIENT_COLORS, RADIUS, TAB_BAR_SPACE, useStyles } from "@/lib/theme";
import type { Profile } from "@/lib/types";
import { Spinner } from "@/components/Spinner";
import { NetworkChip } from "@/components/NetworkChip";
import { asIdArray, asIdSet } from "@/lib/cacheIds";
import { cacheKey, useCacheHydrate, writeCache } from "@/lib/offlineCache";
import { isTransportError, useReconnect } from "@/lib/net";
import { shouldRevalidate } from "@/lib/freshness";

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

/** Soft header light on a near-black canvas — the web hub's aurora, not a painted slab. */
function FriendsAurora() {
  if (GLASS.tint !== "dark") return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: "#050508" }]} />
      <View style={aurora.cyan} />
      <View style={aurora.purple} />
      <View style={aurora.pink} />
      <BlurView intensity={46} tint="dark" blurMethod={BLUR_METHOD} style={aurora.veil} />
    </View>
  );
}

const aurora = StyleSheet.create({
  cyan: {
    position: "absolute",
    top: -96,
    left: -80,
    width: 340,
    height: 250,
    borderRadius: 170,
    backgroundColor: "rgba(34,211,238,0.22)",
  },
  purple: {
    position: "absolute",
    top: -70,
    right: -50,
    width: 320,
    height: 230,
    borderRadius: 160,
    backgroundColor: "rgba(168,85,247,0.26)",
  },
  pink: {
    position: "absolute",
    top: 36,
    left: "28%",
    width: 180,
    height: 130,
    borderRadius: 90,
    backgroundColor: "rgba(236,72,153,0.12)",
  },
  veil: { position: "absolute", top: 0, left: 0, right: 0, height: 340 },
});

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
  const [verifiedIds, setVerifiedIds] = useState<Set<string>>(new Set());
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
  const railPeople = useMemo(
    () =>
      liveFriends
        .filter((row) => onlineIds.has(row.friend_id))
        .slice(0, RAIL_MAX)
        .map((row) => ({
          id: row.friend_id,
          name: anonymousDisplayName(row.friend_id),
          avatarUrl: null,
        })),
    [liveFriends, onlineIds]
  );
  const railMoreCount = Math.max(0, activeNow.length - railPeople.length);
  const searching = searchQuery.trim().length > 0;
  const visibleFriends = useMemo(() => {
    const needle = friendQuery.trim().toLowerCase();
    const rows = liveFriends.filter((row) => {
      if (!needle) return true;
      return anonymousDisplayName(row.friend_id).toLowerCase().includes(needle);
    });
    const recency = (row: FriendRow) => Date.parse(row.created_at) || 0;

    if (friendSort === "name") {
      return [...rows].sort((a, b) => anonymousDisplayName(a.friend_id).localeCompare(anonymousDisplayName(b.friend_id)));
    }
    if (friendSort === "recent") {
      return [...rows].sort((a, b) => recency(b) - recency(a));
    }
    return [...rows].sort(
      (a, b) => Number(onlineIds.has(b.friend_id)) - Number(onlineIds.has(a.friend_id)) || recency(b) - recency(a)
    );
  }, [friendQuery, friendSort, liveFriends, onlineIds]);
  const visiblePeople = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    if (!needle) return people;
    return people.filter((person) =>
      [anonymousDisplayName(person.id)]
        .some((value) => value.toLowerCase().includes(needle))
    );
  }, [people, searchQuery]);
  const visibleActive = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    if (!needle) return activeNow;
    return activeNow.filter((id) => anonymousDisplayName(id).toLowerCase().includes(needle));
  }, [activeNow, searchQuery]);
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
    const needle = searchQuery.trim().toLowerCase();
    const visibleRequests = needle
      ? liveRequests.filter((entry) => {
          const id = entry.kind === "in" ? entry.row.sender_id : entry.row.receiver_id;
          return [anonymousDisplayName(id), id].some((value) => value.toLowerCase().includes(needle));
        })
      : liveRequests;
    if (needle && visibleRequests.length === 0) return [];
    const incomingItems: RequestListEntry[] = visibleRequests.filter((entry) => entry.kind === "in");
    const outgoingItems: RequestListEntry[] = visibleRequests.filter((entry) => entry.kind === "out");
    return [
      { kind: "heading" as const, id: "incoming-heading", label: "Incoming" },
      ...(incomingItems.length
        ? incomingItems
        : [{
            kind: "empty" as const,
            id: "incoming-empty",
            title: "No incoming requests",
            body: "When someone asks to be friends, their request lands here with the two buttons that answer it.",
            actionLabel: "Discover people",
          }]),
      { kind: "heading" as const, id: "outgoing-heading", label: "You asked" },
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
  }, [liveRequests, loading, searchQuery]);
  const friendIdSet = useMemo(() => new Set(friends.map((row) => row.friend_id)), [friends]);
  const pendingIdSet = useMemo(
    () => new Set([...incoming.map((row) => row.sender_id), ...outgoing.map((row) => row.receiver_id)]),
    [incoming, outgoing]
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

  useEffect(() => {
    if (verifiedLookupIds.length === 0) return;
    let alive = true;
    void supabase.rpc("verified_author_ids", { ids: verifiedLookupIds }).then(({ data, error }) => {
      if (!alive || error) return;
      const ids = Array.isArray(data) ? data.filter((id): id is string => typeof id === "string") : [];
      setVerifiedIds(new Set(ids));
    });
    return () => {
      alive = false;
    };
  }, [verifiedLookupIds]);

  /* Action Menu state */
  const [menuTarget, setMenuTarget] = useState<{ kind: "friend" | "incoming" | "outgoing" | "suggested"; id: string; requestId?: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [confirmBlock, setConfirmBlock] = useState<string | null>(null);

  /* Blocked accounts — the hub keeps its own list, so a pause can be lifted
     without leaving the screen that just showed the friendship disappear. */
  const [blockedSheet, setBlockedSheet] = useState(false);
  const [unblockBusy, setUnblockBusy] = useState<string | null>(null);
  const menuName = useAnonName(menuTarget?.id);
  const [menuVerified, setMenuVerified] = useState(false);

  useEffect(() => {
    if (!menuTarget) {
      setMenuVerified(false);
      return;
    }

    let alive = true;
    setMenuVerified(false);
    void supabase.rpc("verified_author_ids", { ids: [menuTarget.id] }).then(({ data, error }) => {
      if (!alive) return;
      const ids = Array.isArray(data) ? (data as string[]) : [];
      setMenuVerified(!error && ids.includes(menuTarget.id));
    });

    return () => {
      alive = false;
    };
  }, [menuTarget]);

  const loadPeople = useCallback(
    async (page: number, current: RelatedUserIds | null) => {
      if (!userId || !current) return;
      setDiscoverLoading(true);
      try {
        const result = await fetchDiscoverPage(userId, page, PAGE_SIZE, current);
        setPeople(result.people);
        setHasMorePeople(result.hasMore);
        setDiscoverPage(page);
      } catch (error) {
        showToast(safeErrorMessage(error, "Could not discover people."), { variant: "error" });
      } finally {
        setDiscoverLoading(false);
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

  const refreshAll = useCallback(async () => {
    if (!userId) return;
    setDiscoverLoading(true);
    try {
      const [friendRows, requests, relatedIds, countryCode, blockedRows] = await Promise.all([
        fetchFriendRows(userId),
        fetchRequestRows(userId),
        fetchRelatedUserIds(userId),
        fetchOwnCountryCode(userId),
        fetchBlockedIds(userId),
      ]);
      setFriends(friendRows);
      setIncoming(requests.incoming);
      setOutgoing(requests.outgoing);
      setRelated(relatedIds);
      setMyCountryCode(countryCode);
      const blocked = [...blockedRows];
      setMyBlocked(blocked);
      /* The roster is ready now. Discover suggestions are a separate, slower
         page request; waiting for it kept the whole Friends screen on its
         loading surface when entered from Discover. */
      setLoading(false);
      await loadPeople(discoverPage, relatedIds);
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
    } catch (error) {
      /* Keep whatever is on screen. Only a first load with nothing cached — or
         a genuine server refusal — is worth a toast. */
      if (friends.length === 0 && incoming.length === 0 && !isTransportError(error)) {
        showToast(safeErrorMessage(error, "Could not load friends."), { variant: "error" });
      }
    } finally {
      setLoading(false);
      setDiscoverLoading(false);
    }
  }, [discoverPage, friendsKey, friends.length, incoming.length, loadPeople, showToast, userId]);

  useReconnect(
    useCallback(() => {
      void refreshAll();
    }, [refreshAll])
  );

  const friendsLoadedAt = useRef(0);
  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      /* Presence is cheap and always reconnects; the roster read is throttled. */
      if (shouldRevalidate(friendsLoadedAt.current, 20_000)) {
        friendsLoadedAt.current = Date.now();
        void refreshAll();
      }
      /* Presence: subscribe before the handshake, like the web friends page. */
      const unsubscribePresence = presenceManager.subscribe((users) => {
        setOnlineIds(new Set(users.map((user) => user.id)));
      });
      void presenceManager.connect(userId);

      /* Listener first, then the refresh lands whenever data arrives — the
         same ordering the web page uses for its channels. */
      const requestChannel = supabase
        .channel(subscriptionTopic(`friend-requests-${userId}`))
        .on("postgres_changes", { event: "*", schema: "public", table: "friend_requests" }, () => {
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
        supabase.removeChannel(requestChannel);
        supabase.removeChannel(friendsChannel);
        unsubscribePresence();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userId])
  );

  const addFriend = useCallback(
    async (profileId: string) => {
      if (!userId) return;
      setBusyId(profileId);
      try {
        const result = await sendFriendRequest(userId, profileId);
        if (result.ok) {
          showToast("Friend request sent.", { variant: "success" });
        } else if (result.rateLimited) {
          showToast("Slow down — you're sending friend requests too quickly.", { variant: "warning" });
        } else {
          showToast(safeErrorMessage(result.error), { variant: result.duplicate ? "subtle" : "error" });
        }
        await refreshAll();
      } finally {
        setBusyId(null);
      }
    },
    [refreshAll, showToast, userId]
  );

  const accept = useCallback(
    async (requestId: string) => {
      if (!userId) return;
      vibrate();
      setBusyId(requestId);
      try {
        const result = await acceptRequest(userId, requestId);
        if (result.error) showToast(safeErrorMessage(result.error), { variant: result.gone ? "subtle" : "error" });
        else showToast("Friend added.", { variant: "success" });
        await refreshAll();
      } finally {
        setBusyId(null);
      }
    },
    [refreshAll, showToast, userId]
  );

  const decline = useCallback(
    async (requestId: string) => {
      if (!userId) return;
      setBusyId(requestId);
      try {
        const result = await declineRequest(userId, requestId);
        if (result.error) showToast(safeErrorMessage(result.error), { variant: "error" });
        else showToast("Request declined.", { variant: "subtle" });
        await refreshAll();
      } finally {
        setBusyId(null);
      }
    },
    [refreshAll, showToast, userId]
  );

  const cancel = useCallback(
    async (requestId: string) => {
      if (!userId) return;
      setBusyId(requestId);
      try {
        const result = await cancelRequest(userId, requestId);
        if (result.error) showToast(safeErrorMessage(result.error), { variant: "error" });
        else showToast("Request cancelled.", { variant: "subtle" });
        await refreshAll();
      } finally {
        setBusyId(null);
      }
    },
    [refreshAll, showToast, userId]
  );

  const unfriend = useCallback(
    async (friendId: string) => {
      if (!userId) return;
      setBusyId(friendId);
      try {
        const result = await removeFriend(userId, friendId);
        if (result.error) showToast(safeErrorMessage(result.error), { variant: result.gone ? "subtle" : "error" });
        else showToast("Removed.", { variant: "subtle" });
        await refreshAll();
      } finally {
        setBusyId(null);
      }
    },
    [refreshAll, showToast, userId]
  );

  const message = useCallback(
    async (friendId: string) => {
      if (!userId) return;
      setBusyId(friendId);
      try {
        const result = await startChatWithFriend(userId, friendId);
        if (!result.ok || !result.conversationId) {
          if (result.error) showToast(safeErrorMessage(result.error), { variant: "error" });
          return;
        }
        router.push({ pathname: "/conversation", params: { conversationId: result.conversationId } });
      } finally {
        setBusyId(null);
      }
    },
    [showToast, userId]
  );

  const openThread = useCallback(
    async (profileId: string) => {
      setBusyId(profileId);
      try {
        const result = await openPendingThread(profileId);
        if (!result.ok || !result.conversationId) {
          showToast(safeErrorMessage(result.error, "Couldn't open the pending thread."), {
            variant: result.unsupported ? "subtle" : "error",
          });
          return;
        }
        router.push({ pathname: "/conversation", params: { conversationId: result.conversationId } });
      } finally {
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
    try {
      const result = await blockUser(id);
      if (result.ok) {
        showToast("Blocked. They can't whisper, call or request you.", { variant: "success" });
        await refreshAll();
      } else {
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
        message: "I'm on Whisper — you get an anonymous name, no numbers, no profile photos. Pull up a ghost and message me. https://whisper-anonymous.vercel.app",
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
    const result = await unblockUser(id);
    if (result.ok) {
      showToast(
        result.friendshipRestored ? "Unblocked — your friendship is live again." : "Unblocked.",
        { variant: "success" }
      );
      await refreshAll();
    } else {
      showToast(safeErrorMessage(result.error), { variant: "error" });
    }
    setUnblockBusy(null);
  };

  return (
    <Screen edges={["top", "left", "right"]} ambient={<FriendsAurora />}>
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
            <Ionicons name="people" size={21} color="#ffffff" />
          </LinearGradient>
          <View style={styles.heroCopy}>
            <Text style={styles.heroTitle}>Friends</Text>
            <Text style={styles.heroSubtitle} numberOfLines={2}>Meet Whisper users anonymously.</Text>
          </View>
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
        <BlurView
          intensity={GLASS_LEVELS.subtle.blurIntensity}
          tint={GLASS.tint}
          blurMethod={BLUR_METHOD}
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor:
                GLASS.tint === "dark" ? GLASS_LEVELS.subtle.backgroundDark : GLASS_LEVELS.subtle.backgroundLight,
            },
          ]}
        />
        <SearchField
          value={tab === "friends" ? friendQuery : searchQuery}
          onChangeText={tab === "friends" ? setFriendQuery : setSearchQuery}
          placeholder={tab === "friends" ? "Search friends..." : "Search people..."}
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
        <View style={styles.tabs}>
          {TABS.map(({ key, label, icon }) => {
            const on = tab === key;
            return (
              <Pressable
                key={key}
                onPress={() => {
                  vibrate();
                  setTab(key);
                }}
                style={[styles.tab, on && styles.tabOn]}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
              >
                {/* `.friends-stat[data-active]`: a 14% purple tint and a 44%
                    hairline, with the label lifted to the theme's own text. The
                    web paints nothing here — a gradient belongs to buttons. */}
                <Ionicons name={icon} size={14} color={on ? COLORS.text : COLORS.subtle} />
                <Text style={[styles.tabLabel, on && styles.tabLabelOn]} numberOfLines={1}>{label}</Text>
                {key === "requests" && requestCount > 0 ? (
                  <View style={styles.tabBadge}>
                    <Text style={styles.tabBadgeText}>{requestCount}</Text>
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
            <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} blurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
            {loading ? (
              <View style={styles.discoverLoading}>
                <Spinner color={COLORS.cyan} />
              </View>
            ) : visibleFriends.length === 0 ? (
              <View style={styles.rosterEmpty}>
                <View style={styles.rosterEmptyIcon}>
                  <Ionicons name={friendQuery.trim() ? "search-outline" : "people-outline"} size={24} color={COLORS.cyan} />
                </View>
                <Text style={styles.rosterEmptyTitle}>{friendQuery.trim() ? "No friends found" : "No friends yet"}</Text>
                <Text style={styles.rosterEmptyBody}>
                  {friendQuery.trim()
                    ? "Try another name or clear your search."
                    : "Add someone from Discover and you can chat privately, without either of you giving up a name."}
                </Text>
                {friendQuery.trim() ? (
                  <GradientButton label="Clear search" variant="glass" size="sm" onPress={() => setFriendQuery("")} />
                ) : (
                  <GradientButton label="Open Discover" size="sm" onPress={() => setTab("discover")} />
                )}
              </View>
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
                      accessibilityLabel={`Open your chat with ${anonymousDisplayName(item.friend_id)}${verifiedIds.has(item.friend_id) ? ", verified" : ""}`}
                    >
                      <View>
                        <Avatar authorId={item.friend_id} size={40} />
                        {online ? <View style={styles.onlineDot} /> : null}
                      </View>
                      <View style={styles.friendRowText}>
                        <View style={styles.friendNameRow}>
                          <AnonName userId={item.friend_id} style={styles.friendRowName} />
                          {verifiedIds.has(item.friend_id) ? <VerifiedBadge size={14} /> : null}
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
                        accessibilityLabel={`Remove ${anonymousDisplayName(item.friend_id)}`}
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
                          accessibilityLabel={`Message ${anonymousDisplayName(item.friend_id)}`}
                        >
                          <LinearGradient
                            colors={GRADIENT_COLORS}
                            start={{ x: 0, y: 0.5 }}
                            end={{ x: 1, y: 0.5 }}
                            style={styles.messageCircleGradient}
                          >
                            <Ionicons name="chatbubble" size={16} color="#ffffff" />
                          </LinearGradient>
                        </Pressable>
                        <Pressable
                          onPress={() => setMenuTarget({ kind: "friend", id: item.friend_id })}
                          style={styles.menuCircle}
                          accessibilityRole="button"
                          accessibilityLabel={`More options for ${anonymousDisplayName(item.friend_id)}`}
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
        <FlatList<RequestListEntry>
          data={requestItems}
          keyExtractor={(entry) => entry.kind === "heading" || entry.kind === "empty" ? entry.id : entry.row.id}
          contentContainerStyle={[styles.list, { paddingBottom: TAB_BAR_SPACE + 24 }]}
          ListEmptyComponent={
            loading ? (
              <View style={styles.discoverLoading}>
                <Spinner color={COLORS.cyan} />
              </View>
            ) : searchQuery.trim() ? (
              <EmptyState
                icon="search-outline"
                title="No requests found"
                body="Try another name or clear your search."
                actionLabel="Clear search"
                onAction={() => setSearchQuery("")}
              />
            ) : (
              <EmptyState
                icon="mail-outline"
                title="No incoming requests"
                body="When someone asks to be friends, their request lands here with the two buttons that answer it."
                actionLabel="Discover people"
                onAction={() => setTab("discover")}
              />
            )
          }
          renderItem={({ item }) => {
            if (item.kind === "empty") {
              return (
                <EmptyState
                  icon={item.id === "incoming-empty" ? "person-add-outline" : "time-outline"}
                  title={item.title}
                  body={item.body}
                  actionLabel={item.actionLabel}
                  onAction={() => setTab("discover")}
                />
              );
            }
            if (item.kind === "heading") {
              return (
                <View style={styles.requestSectionHeader}>
                  <Text style={styles.requestSectionTitle}>{item.label}</Text>
                  <View style={styles.requestSectionLine} />
                </View>
              );
            }
            const busy = busyId === item.row.id;
            return (
              <View style={styles.card}>
                <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} blurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
                <View style={styles.personRow}>
                  <Avatar
                    authorId={item.kind === "in" ? item.row.sender_id : item.row.receiver_id}
                    size={44}
                  />
                  <View style={styles.personText}>
                    <View style={styles.personNameRow}>
                      <AnonName
                        userId={item.kind === "in" ? item.row.sender_id : item.row.receiver_id}
                        style={styles.personName}
                      />
                      {verifiedIds.has(item.kind === "in" ? item.row.sender_id : item.row.receiver_id) ? <VerifiedBadge size={14} /> : null}
                    </View>
                    <Text style={styles.personSub} numberOfLines={1}>
                      {item.kind === "in" ? "Wants to be friends" : "Request pending"}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() =>
                      setMenuTarget({
                        kind: item.kind === "in" ? "incoming" : "outgoing",
                        id: item.kind === "in" ? item.row.sender_id : item.row.receiver_id,
                        requestId: item.row.id,
                      })
                    }
                    hitSlop={10}
                  >
                    <Ionicons name="ellipsis-vertical" size={20} color={COLORS.muted} />
                  </Pressable>
                </View>
                <View style={styles.actions}>
                  {item.kind === "in" ? (
                    <>
                      <GradientButton
                        label={busy ? "…" : "Accept"}
                        icon="checkmark"
                        size="sm"
                        onPress={() => void accept(item.row.id)}
                        style={styles.actionBtn}
                      />
                      <GradientButton
                        label="Decline"
                        variant="glass"
                        size="sm"
                        onPress={() => void decline(item.row.id)}
                        style={styles.actionBtn}
                      />
                    </>
                  ) : (
                    <>
                      <GradientButton
                        label="Open chat"
                        icon="chatbubble-outline"
                        size="sm"
                        onPress={() => void openThread(item.kind === "out" ? item.row.receiver_id : item.row.sender_id)}
                        style={styles.actionBtn}
                      />
                      <GradientButton
                        label="Cancel"
                        variant="glass"
                        size="sm"
                        onPress={() => void cancel(item.row.id)}
                        style={styles.actionBtn}
                      />
                    </>
                  )}
                </View>
              </View>
            );
          }}
        />
      ) : null}

      {tab === "active" ? (
        <FlatList
          data={visibleActive}
          keyExtractor={(id) => id}
          contentContainerStyle={[styles.list, { paddingBottom: TAB_BAR_SPACE + 24 }]}
          ListHeaderComponent={
            <View style={styles.activeHeader}>
              <View>
                <Text style={styles.activeHeaderTitle}>Online right now</Text>
                <Text style={styles.activeHeaderSub}>{visibleActive.length} {visibleActive.length === 1 ? "person" : "people"}</Text>
              </View>
              <Pressable
                onPress={() => {
                  vibrate("tap");
                  setTab("discover");
                  void runMatchScan(0);
                }}
                style={styles.findMatchLink}
                accessibilityRole="button"
                accessibilityLabel="Find a Match"
              >
                <Ionicons name="scan-outline" size={15} color={COLORS.cyan} />
                <Text style={styles.findMatchLinkText}>Find a Match</Text>
              </Pressable>
            </View>
          }
          ListEmptyComponent={
            loading ? (
              <View style={styles.discoverLoading}>
                <Spinner color={COLORS.cyan} />
              </View>
            ) : searchQuery.trim() ? (
              <EmptyState
                icon="search-outline"
                title="No people found"
                body="Try another name or clear your search."
                actionLabel="Clear search"
                onAction={() => setSearchQuery("")}
              />
            ) : (
              <EmptyState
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
          renderItem={({ item: id }) => {
            const isFriend = friendIdSet.has(id);
            const isPending = pendingIdSet.has(id);
            return (
              <View style={styles.card}>
                <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} blurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
                <View style={styles.personRow}>
                  <View>
                    <Avatar authorId={id} size={44} />
                    <View style={styles.onlineDot} />
                  </View>
                  <View style={styles.personText}>
                    <View style={styles.personNameRow}>
                      <AnonName userId={id} style={styles.personName} />
                      {verifiedIds.has(id) ? <VerifiedBadge size={14} /> : null}
                    </View>
                    <Text style={styles.personSub} numberOfLines={1}>
                      Active now
                    </Text>
                  </View>
                  <Pressable
                    onPress={() =>
                      setMenuTarget({
                        kind: isFriend ? "friend" : isPending ? "outgoing" : "suggested",
                        id: id,
                      })
                    }
                    hitSlop={10}
                  >
                    <Ionicons name="ellipsis-vertical" size={20} color={COLORS.muted} />
                  </Pressable>
                </View>
                <View style={styles.actions}>
                  {isFriend ? (
                    <GradientButton
                      label={busyId === id ? "…" : "Message"}
                      icon="chatbubble-ellipses-outline"
                      size="sm"
                      onPress={() => void message(id)}
                      style={styles.actionBtn}
                    />
                  ) : isPending ? (
                    /* Requested already — shown disabled rather than hidden, so
                       the row doesn't vanish the moment you tap it (the web's
                       exact reasoning on its Active tab). */
                    <GradientButton label="Requested" variant="glass" size="sm" disabled onPress={() => {}} style={styles.actionBtn} />
                  ) : (
                    <GradientButton
                      label={busyId === id ? "…" : "Add Friend"}
                      icon="person-add-outline"
                      size="sm"
                      onPress={() => void addFriend(id)}
                      style={styles.actionBtn}
                    />
                  )}
                </View>
              </View>
            );
          }}
        />
      ) : null}

      {tab === "discover" ? (
        <FlatList
          data={visiblePeople}
          keyExtractor={(row) => row.id}
          contentContainerStyle={[styles.discoverList, { paddingBottom: TAB_BAR_SPACE + 24 }]}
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
                      names={incoming.filter((row) => !blockedIds.has(row.sender_id)).slice(0, 3).map((row) => anonymousDisplayName(row.sender_id))}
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
            ) : searchQuery.trim() ? (
              <EmptyState
                icon="search-outline"
                title="No people found"
                body="Try another name or clear your search."
                actionLabel="Clear search"
                onAction={() => setSearchQuery("")}
              />
            ) : (
              <EmptyState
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
                  <Avatar authorId={item.id} size={40} />
                  {online ? <View style={styles.discoverOnlineDot} /> : null}
                </View>
                <View style={styles.personText}>
                  <View style={styles.personNameRow}>
                    <AnonName userId={item.id} style={styles.personName} />
                    {verifiedIds.has(item.id) ? <VerifiedBadge size={14} /> : null}
                  </View>
                  <Text style={styles.personSub} numberOfLines={1}>
                    {online ? "Active now" : "New on Whisper"}
                  </Text>
                </View>
                <View style={styles.discoverRowActions}>
                  <Pressable
                    onPress={() => void addFriend(item.id)}
                    disabled={busyId === item.id}
                    style={styles.discoverAddButton}
                    accessibilityRole="button"
                    accessibilityLabel={`Add ${anonymousDisplayName(item.id)} as a friend`}
                  >
                    <LinearGradient
                      colors={GRADIENT_COLORS}
                      start={{ x: 0, y: 0.5 }}
                      end={{ x: 1, y: 0.5 }}
                      style={StyleSheet.absoluteFill}
                    />
                    {busyId === item.id ? (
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
                    accessibilityLabel={`More options for ${anonymousDisplayName(item.id)}`}
                  >
                    <Ionicons name="ellipsis-vertical" size={16} color={COLORS.muted} />
                  </Pressable>
                </View>
              </View>
            );
          }}
        />
      ) : null}

      <FriendsDock />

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
            <View style={styles.menuIdentity}>
              <View style={styles.menuAvatarWrap}>
                <Avatar authorId={menuTarget.id} size={52} />
                {onlineIds.has(menuTarget.id) ? <View style={styles.menuOnlineDot} /> : null}
              </View>
              <View style={styles.menuIdentityCopy}>
                <View style={styles.menuNameRow}>
                  <Text style={styles.menuIdentityName} numberOfLines={1}>
                    {menuName}
                  </Text>
                  {menuVerified ? <VerifiedBadge size={16} /> : null}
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
              style={styles.menuFooter}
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
        <View style={{ paddingBottom: 12 }}>

          {myBlocked.length === 0 ? (
            <Text style={styles.blockedHint}>No blocked accounts.</Text>
          ) : (
            myBlocked.map((id) => (
              <View key={id} style={styles.blockedRow}>
                <Avatar authorId={id} size={48} />
                <View style={{ flex: 1 }}>
                  <View style={styles.personNameRow}>
                    <AnonName userId={id} style={styles.personName} />
                    {verifiedIds.has(id) ? <VerifiedBadge size={14} /> : null}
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
  onlineIds: Set<string>;
  myCountryCode: string | null;
  verifiedIds: ReadonlySet<string>;
  hasMore: boolean;
}) {
  const styles = useStyles(makeStyles);

  if (state === "idle") {
    return (
      <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} blurMethod={BLUR_METHOD} style={styles.radarCard}>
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
      </BlurView>
    );
  }

  if (state === "scanning") {
    return (
      <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} blurMethod={BLUR_METHOD} style={[styles.radarCard, { minHeight: 185, justifyContent: "center" }]}>
        <NativeRadarSweep />
      </BlurView>
    );
  }

  return (
    <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} blurMethod={BLUR_METHOD} style={styles.resultsCard}>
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

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.resultsScroll}>
        {candidates.map((c) => {
          const sameRegion = Boolean(myCountryCode) && c.country_code === myCountryCode;
          const region = c.country_code ? countryNameFromCode(c.country_code) : "Nearby";
          return (
            <View key={c.profile_id} style={styles.resultItem}>
              <View>
                <Avatar authorId={c.profile_id} size={50} />
                {onlineIds.has(c.profile_id) && <View style={styles.onlineDot} />}
              </View>
              <View style={styles.resultNameRow}>
                <AnonName userId={c.profile_id} style={styles.resultName} />
                {verifiedIds.has(c.profile_id) ? <VerifiedBadge size={14} /> : null}
              </View>
              <Text style={[styles.resultRegion, sameRegion && styles.resultRegionSame]} numberOfLines={1}>
                {sameRegion ? "Your region" : region}
              </Text>
              {c.active_recent ? <Text style={styles.resultActive}>Active recently</Text> : null}
              <GradientButton
                label={busyId === c.profile_id ? "…" : "Add"}
                size="sm"
                onPress={() => onAddFriend(c.profile_id)}
              />
            </View>
          );
        })}
        {candidates.length === 0 && (
          <View style={styles.matchEmpty}>
            <Ionicons name="scan-outline" size={21} color={COLORS.cyan} />
            <Text style={styles.radarSub}>No matches on this sweep</Text>
            <Text style={styles.matchEmptyDetail}>New people appear as they join and set their country.</Text>
          </View>
        )}
      </ScrollView>

      {hasMore ? (
        <Pressable onPress={onScanAgain} style={styles.scanAgain} accessibilityRole="button">
          <Ionicons name="scan-outline" size={15} color={COLORS.cyan} />
          <Text style={styles.scanAgainText}>Scan again</Text>
        </Pressable>
      ) : null}
    </BlurView>
  );
}

function FriendsDock() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const badges = useBadges();
  const items: {
    label: string;
    icon: keyof typeof Ionicons.glyphMap;
    destination: string;
    badge?: number;
    ghost?: boolean;
    active?: boolean;
  }[] = [
    { label: "Home", icon: "home-outline", destination: "/(tabs)/feed" },
    { label: "Discover", icon: "compass-outline", destination: "/(tabs)/discover", active: true },
    { label: "Inbox", icon: "chatbubble-ellipses-outline", destination: "/(tabs)/dms", badge: badges.unreadMessages },
    { label: "Whispers", icon: "notifications-outline", destination: "/(tabs)/notifications", badge: badges.unreadWhispers + badges.unreadAlerts, ghost: true },
    { label: "Profile", icon: "person-outline", destination: "/(tabs)/profile" },
    { label: "Coins", icon: "diamond-outline", destination: "/coins" },
  ];

  return (
    <View style={[styles.friendsDockWrap, { height: 64 + insets.bottom }]} pointerEvents="box-none">
      <BlurView
        intensity={GLASS.tabBar.intensity}
        tint={GLASS.tint}
        blurMethod={BLUR_METHOD}
        style={[styles.friendsDockBar, { paddingBottom: insets.bottom }]}
      >
        <View style={styles.friendsDockOverlay} />
        {items.map((item) => (
          <Pressable
            key={item.label}
            onPress={() => {
              vibrate();
              router.push(item.destination as never);
            }}
            style={[styles.dockItem, item.active && styles.dockItemActive]}
            accessibilityRole="button"
            accessibilityLabel={item.label}
          >
            <View style={styles.dockIconSlot}>
              {item.ghost ? <GhostMark size={21} /> : <Ionicons name={item.icon} size={21} color={item.active ? COLORS.purple : COLORS.muted} />}
              {item.label === "Whispers" && !item.badge ? <View style={styles.dockPersistentDot} /> : null}
              {item.badge ? (
                <View style={styles.dockBadge}>
                  <Text style={styles.dockBadgeText}>{item.badge > 9 ? "9+" : item.badge}</Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.dockLabel, !item.active && styles.dockLabelIdle]}>{item.label}</Text>
            {item.active ? <View style={styles.dockActiveLine} /> : null}
          </Pressable>
        ))}
      </BlurView>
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
    backgroundColor: "rgba(0, 220, 255, 0.15)",
  },
  heroGlowRight: {
    position: "absolute",
    right: -100,
    top: -95,
    width: 280,
    height: 280,
    borderRadius: 140,
    backgroundColor: "rgba(172, 75, 255, 0.18)",
  },
  heroTop: { flexDirection: "row", alignItems: "center", minHeight: 40, gap: 9 },
  heroTopSpacer: { flex: 1 },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: GLASS.buttonSecondary.bg,
    borderWidth: 1,
    borderColor: GLASS.buttonSecondary.border,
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
  heroIdentity: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 16 },
  heroIcon: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  heroCopy: { flex: 1, gap: 2 },
  heroTitle: { color: COLORS.text, fontSize: 30, lineHeight: 34, fontWeight: "800", letterSpacing: -0.6 },
  heroSubtitle: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },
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
  controlDeck: {
    gap: 10,
    marginTop: 16,
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: isDark ? "rgba(255,255,255,0.08)" : GLASS.border,
    overflow: "hidden",
  },
  friendSearch: { minHeight: 46, borderRadius: 999 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14, gap: 12 },
  title: { color: COLORS.text, fontSize: 22, fontWeight: "900" },
  subtitle: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },

  tabs: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 4,
  },
  tab: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    minHeight: 36,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 999,
    overflow: "hidden",
  },
  tabOn: {
    paddingHorizontal: 14,
    backgroundColor: "rgba(139,92,246,0.14)",
    borderColor: "rgba(139,92,246,0.44)",
  },
  tabLabel: { color: COLORS.subtle, fontSize: 12, fontWeight: "700" },
  tabLabelOn: { color: COLORS.text },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 16, marginBottom: 10, paddingHorizontal: 2 },
  sectionTitleWrap: { flexDirection: "row", alignItems: "baseline", gap: 8, flex: 1, minWidth: 0 },
  sectionTitle: { color: COLORS.muted, fontSize: 11, fontWeight: "800", letterSpacing: 1.2, textTransform: "uppercase" },
  sectionCount: { color: COLORS.subtle, fontSize: 11, fontWeight: "700", letterSpacing: 0.8, textTransform: "uppercase" },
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
  friendScrollContent: { paddingBottom: TAB_BAR_SPACE + 26 },
  friendListCard: {
    overflow: "hidden",
    borderRadius: 22,
    backgroundColor: isDark ? "rgba(18,18,24,0.92)" : GLASS.card.bg,
    borderWidth: 1,
    borderColor: isDark ? "rgba(255,255,255,0.08)" : GLASS.card.border,
  },
  friendRow: { minHeight: 98, flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 13, borderBottomWidth: 1, borderBottomColor: GLASS.border },
  friendRowLast: { borderBottomWidth: 0 },
  friendRowMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14 },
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
  rosterEmpty: { alignItems: "center", paddingHorizontal: 24, paddingVertical: 32, gap: 9 },
  rosterEmptyIcon: { width: 49, height: 49, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.cyanSoft, borderWidth: 1, borderColor: GLASS.borderStrong },
  rosterEmptyTitle: { color: COLORS.text, fontSize: 16, fontWeight: "900" },
  rosterEmptyBody: { color: COLORS.muted, fontSize: 12.5, lineHeight: 18, textAlign: "center" },
  friendsDockWrap: { position: "absolute", left: -16, right: -16, bottom: 0, zIndex: 100 },
  friendsDockBar: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "space-around", overflow: "hidden", borderTopWidth: 1, borderTopColor: GLASS.border },
  friendsDockOverlay: { ...StyleSheet.absoluteFill, backgroundColor: GLASS.tabBar.bg },
  dockItem: { flex: 1, height: "100%", alignItems: "center", justifyContent: "center", position: "relative" },
  dockItemActive: { backgroundColor: "rgba(139,92,246,0.05)" },
  dockIconSlot: { width: 22, height: 22, position: "relative", alignItems: "center", justifyContent: "center" },
  /* Paired exactly like the real dock (app/(tabs)/_layout.tsx): the active item
     takes the accent, the resting items take muted text — not an opacity wash on
     black text, which is what made both states unreadable in dark. */
  dockLabel: { color: COLORS.purple, marginTop: 2, fontSize: 9.5, fontWeight: "700" },
  dockLabelIdle: { color: COLORS.muted, opacity: 1 },
  dockActiveLine: { position: "absolute", bottom: 5, width: 27, height: 3, borderRadius: 2, backgroundColor: COLORS.purple },
  dockPersistentDot: { position: "absolute", top: -1, right: -2, width: 6, height: 6, borderRadius: 3, backgroundColor: COLORS.pink },
  dockBadge: { position: "absolute", top: -7, right: -8, minWidth: 15, height: 15, borderRadius: 8, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: COLORS.background },
  dockBadgeText: { color: COLORS.contrast, fontSize: 8, fontWeight: "900" },
  // `.app-tabbar-count` / count chips: solid accent-pink, white digits.
  tabBadge: {
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.pink,
  },
  tabBadgeText: { color: COLORS.contrast, fontSize: 9.5, fontWeight: "900" },

  list: { gap: 8 },
  card: {
    padding: 12,
    gap: 10,
    borderRadius: 18,
    backgroundColor: isDark ? "rgba(18,18,24,0.92)" : GLASS.card.bg,
    borderWidth: 1,
    borderColor: isDark ? "rgba(255,255,255,0.08)" : GLASS.border,
    overflow: "hidden",
  },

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
  personRow: { flexDirection: "row", alignItems: "center", gap: 11 },
  personText: { flex: 1, gap: 1 },
  personNameRow: { flexDirection: "row", alignItems: "center", gap: 5, minWidth: 0 },
  personName: { color: COLORS.text, fontSize: 14.5, fontWeight: "800", flexShrink: 1 },
  personSub: { color: COLORS.muted, fontSize: 12, fontWeight: "600" },

  actions: { flexDirection: "row", gap: 8 },
  actionBtn: { flex: 1 },

  addRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 14 },
  addBtn: { width: 82 },
  moreBtn: { marginTop: 6 },
  activeHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 3, paddingBottom: 4 },
  activeHeaderTitle: { color: COLORS.text, fontSize: 18, fontWeight: "900" },
  activeHeaderSub: { color: COLORS.muted, fontSize: 12, fontWeight: "700", marginTop: 2 },
  findMatchLink: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 9, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: GLASS.borderStrong, backgroundColor: COLORS.cyanSoft },
  findMatchLinkText: { color: COLORS.cyan, fontSize: 12, fontWeight: "800" },
  findPeopleHeader: { paddingHorizontal: 2, marginBottom: 2 },
  requestSectionHeader: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 9, marginBottom: 1, paddingHorizontal: 3 },
  requestSectionTitle: { color: COLORS.text, fontSize: 15, fontWeight: "900" },
  requestSectionLine: { flex: 1, height: 1, backgroundColor: GLASS.border },
  discoverHeader: { gap: 14, marginBottom: 8 },
  discoverList: { paddingTop: 8 },
  discoverSectionHeader: { flexDirection: "row", alignItems: "baseline", gap: 8, paddingHorizontal: 2, marginTop: 4 },
  discoverSectionTitle: { color: COLORS.muted, fontSize: 11, fontWeight: "800", letterSpacing: 1.2, textTransform: "uppercase" },
  discoverSectionCount: { color: COLORS.subtle, fontSize: 11, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.8 },
  discoverLoading: { padding: 30, alignItems: "center" },
  discoverFooter: { paddingBottom: TAB_BAR_SPACE + 24 },
  discoverPeopleList: { overflow: "hidden", borderRadius: RADIUS.xl, borderWidth: 1, borderColor: GLASS.border, backgroundColor: GLASS.card.bg },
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
    borderColor: isDark ? "rgba(255,255,255,0.08)" : GLASS.border,
    backgroundColor: isDark ? "rgba(18,18,24,0.92)" : GLASS.card.bg,
  },
  discoverPersonRowFirst: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
  },
  discoverPersonRowLast: {
    borderBottomLeftRadius: 22,
    borderBottomRightRadius: 22,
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
  radarGlow: { position: "absolute", right: -50, bottom: -56, width: 140, height: 140, borderRadius: 70, backgroundColor: "rgba(34,211,238,0.12)" },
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
  resultsScroll: { gap: 16, paddingRight: 16 },
  resultItem: { alignItems: "center", gap: 6, width: 92 },
  resultNameRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, maxWidth: 92 },
  resultName: { color: COLORS.text, fontSize: 11, fontWeight: "700", textAlign: "center" },
  resultRegion: { color: COLORS.muted, fontSize: 10, fontWeight: "700", textAlign: "center" },
  resultRegionSame: { color: COLORS.cyan },
  resultActive: { color: COLORS.success, fontSize: 9.5, fontWeight: "800", textAlign: "center" },
  matchEmpty: { alignItems: "center", justifyContent: "center", minWidth: 220, gap: 5, paddingVertical: 10 },
  matchEmptyDetail: { color: COLORS.muted, fontSize: 11, lineHeight: 16, textAlign: "center", maxWidth: 240 },
  scanAgain: { alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 6, marginTop: 14, paddingVertical: 8, paddingHorizontal: 16 },
  scanAgainText: { color: COLORS.cyan, fontSize: 13, fontWeight: "700" },
  });
};
