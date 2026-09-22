import Ionicons from "@expo/vector-icons/Ionicons";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { BLUR_METHOD } from "@/lib/blur";
import { useLocalSearchParams, router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, Share as RNShare, StyleSheet, Text, View, ScrollView } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming, Easing } from "react-native-reanimated";

import { Avatar } from "@/components/Avatar";
import { VerifiedBadge } from "@/components/profile/CoverBanner";
import { GradientButton } from "@/components/GradientButton";
import { SearchField } from "@/components/Input";
import { EmptyState, LoadingScreen, Screen } from "@/components/Screen";
import { WhispersAi } from "@/components/WhispersAi";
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
import { useBadges } from "@/lib/badges";
import { useAnonName, anonymousDisplayName } from "@/lib/identity";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { presenceManager } from "@/lib/presence";
import { useToast } from "@/lib/toast";
import { CARD_SHADOW, COLORS, GLASS, RADIUS, TAB_BAR_SPACE, useStyles } from "@/lib/theme";
import type { Profile } from "@/lib/types";

const PAGE_SIZE = 12;

type Tab = "discover" | "active" | "requests" | "friends";

type RequestEntry = { kind: "in" | "out"; row: FriendRequestRow };
type FriendSort = "online" | "recent" | "name";

const TABS: { key: Tab; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: "discover", label: "Discover", icon: "compass-outline" },
  { key: "active", label: "Active", icon: "flash-outline" },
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

  const [tab, setTab] = useState<Tab>(
    TABS.some((entry) => entry.key === params.tab) ? (params.tab as Tab) : "discover"
  );

  const [loading, setLoading] = useState(true);
  const [friends, setFriends] = useState<FriendRow[]>([]);
  /* Who is online right now — the web friends page's presence dots. */
  const [onlineIds, setOnlineIds] = useState<Set<string>>(new Set());
  const [incoming, setIncoming] = useState<FriendRequestRow[]>([]);
  const [outgoing, setOutgoing] = useState<FriendRequestRow[]>([]);
  const [people, setPeople] = useState<FriendProfile[]>([]);
  const [discoverPage, setDiscoverPage] = useState(0);
  const [hasMorePeople, setHasMorePeople] = useState(false);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [related, setRelated] = useState<RelatedUserIds | null>(null);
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
  const blockedIds = related?.blockedUserIds ?? new Set<string>();
  const activeNow = useMemo(
    () => [...onlineIds].filter((id) => id !== userId && !blockedIds.has(id)),
    [onlineIds, userId, blockedIds]
  );
  const liveFriends = useMemo(
    () => friends.filter((row) => !blockedIds.has(row.friend_id)),
    [friends, blockedIds]
  );
  const visibleFriends = useMemo(() => {
    const needle = friendQuery.trim().toLowerCase();
    const rows = liveFriends.filter((row) => {
      if (!needle) return true;
      const profile = row.friend;
      return [
        anonymousDisplayName(row.friend_id),
        profile?.display_name ?? "",
        profile?.username ?? "",
      ].some((value) => value.toLowerCase().includes(needle));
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
      [anonymousDisplayName(person.id), person.display_name ?? "", person.username ?? ""]
        .some((value) => value.toLowerCase().includes(needle))
    );
  }, [people, searchQuery]);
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

  /* Action Menu state */
  const [menuTarget, setMenuTarget] = useState<{ kind: "friend" | "incoming" | "outgoing" | "suggested"; id: string; requestId?: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [confirmBlock, setConfirmBlock] = useState<string | null>(null);

  /* Blocked accounts — the hub keeps its own list, so a pause can be lifted
     without leaving the screen that just showed the friendship disappear. */
  const [myBlocked, setMyBlocked] = useState<string[]>([]);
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
        showToast(error instanceof Error ? error.message : "Could not discover people.", { variant: "error" });
      } finally {
        setDiscoverLoading(false);
      }
    },
    [showToast, userId]
  );

  const refreshAll = useCallback(async () => {
    if (!userId) return;
    try {
      const [friendRows, requests, relatedIds] = await Promise.all([
        fetchFriendRows(userId),
        fetchRequestRows(userId),
        fetchRelatedUserIds(userId),
      ]);
      setFriends(friendRows);
      setIncoming(requests.incoming);
      setOutgoing(requests.outgoing);
      setRelated(relatedIds);
      setMyBlocked([...(await fetchBlockedIds(userId))]);
      await loadPeople(discoverPage, relatedIds);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not load friends.", { variant: "error" });
    } finally {
      setLoading(false);
    }
  }, [discoverPage, loadPeople, showToast, userId]);

  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      void refreshAll();
      /* Presence: subscribe before the handshake, like the web friends page. */
      const unsubscribePresence = presenceManager.subscribe((users) => {
        setOnlineIds(new Set(users.map((user) => user.id)));
      });
      void presenceManager.connect(userId);

      /* Listener first, then the refresh lands whenever data arrives — the
         same ordering the web page uses for its channels. */
      const requestChannel = supabase
        .channel(`friend-requests-${userId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "friend_requests" }, () => {
          void refreshAll();
        })
        .subscribe();

      const friendsChannel = supabase
        .channel(`friends-${userId}`)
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
        if (result.error) showToast(result.error, { variant: result.duplicate ? "subtle" : "error" });
        else showToast("Friend request sent.", { variant: "success" });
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
        if (result.error) showToast(result.error, { variant: result.gone ? "subtle" : "error" });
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
        if (result.error) showToast(result.error, { variant: "error" });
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
        if (result.error) showToast(result.error, { variant: "error" });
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
        if (result.error) showToast(result.error, { variant: "error" });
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
          if (result.error) showToast(result.error, { variant: "error" });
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
          showToast(result.error || "Couldn't open the pending thread.", {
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
    setMatchState("scanning");
    vibrate();

    try {
      const { candidates, error } = await findMatchCandidates(page);
      if (error) {
        showToast(error, { variant: "error" });
        setMatchState("idle");
        return;
      }

      setMatchCandidates(candidates);
      setMatchHasMore(candidates.length === 20);
      setMatchPage(page);
      setMatchState("results");
    } catch (err) {
      showToast("Could not complete the scan.", { variant: "error" });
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
        showToast(result.error, { variant: "error" });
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

  if (loading) return <LoadingScreen label="Finding people" />;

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
      showToast(result.error, { variant: "error" });
    }
    setUnblockBusy(null);
  };

  return (
    <Screen edges={["top", "left", "right"]}>
      <View style={styles.hero}>
        <LinearGradient
          colors={["rgba(13, 81, 111, 0.92)", "rgba(37, 31, 91, 0.95)", "rgba(9, 10, 34, 0.98)"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        <BlurView
          intensity={GLASS.blurIntensity}
          tint={GLASS.tint}
          experimentalBlurMethod={BLUR_METHOD}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.heroGlowLeft} />
        <View style={styles.heroGlowRight} />
        <View style={styles.heroTop}>
          <Pressable
            onPress={() => {
              vibrate();
              if (router.canGoBack()) router.back();
              else router.replace("/(tabs)/feed" as never);
            }}
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <Ionicons name="chevron-back" size={22} color={COLORS.text} />
          </Pressable>
          <View style={styles.heroTopSpacer} />
          <GradientButton
            label="Invite"
            icon="share-outline"
            variant="glass"
            size="sm"
            onPress={() => void invite()}
            style={styles.inviteButton}
          />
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
            colors={["#20D9F4", "#7D5CFF", "#E84BA7"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.heroIcon}
          >
            <Ionicons name="people" size={31} color={COLORS.contrast} />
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
              <View style={[styles.statDot, { backgroundColor: stat.color, shadowColor: stat.color }]} />
              <Text style={styles.statValue}>{stat.value}</Text>
              <Text style={styles.statLabel} numberOfLines={1}>{stat.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={styles.controlDeck}>
        <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
        <SearchField
          value={tab === "friends" ? friendQuery : searchQuery}
          onChangeText={tab === "friends" ? setFriendQuery : setSearchQuery}
          placeholder={tab === "friends" ? "Search friends..." : "Search people..."}
          style={styles.friendSearch}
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
                style={styles.tab}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
              >
                {on ? (
                  <LinearGradient
                    colors={["#A34DEB", "#E044A8"]}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={styles.tabGradient}
                  />
                ) : null}
                <Ionicons name={icon} size={15} color={on ? "#ffffff" : COLORS.subtle} />
                <Text style={[styles.tabLabel, on && styles.tabLabelOn]}>{label}</Text>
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
              <View style={styles.countPill}>
                <Text style={styles.countPillText}>{visibleFriends.length}</Text>
              </View>
            </View>
            <Pressable
              onPress={() => {
                vibrate();
                setManageMode((current) => !current);
              }}
              style={styles.manageButton}
              accessibilityRole="button"
              accessibilityLabel={manageMode ? "Done managing friends" : "Manage friends"}
            >
              <Ionicons name={manageMode ? "checkmark" : "options-outline"} size={16} color={COLORS.cyan} />
              <Text style={styles.manageText}>{manageMode ? "Done" : "Manage"}</Text>
            </Pressable>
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
                  {option.key === "online" ? <View style={[styles.filterDot, selected && styles.filterDotOn]} /> : null}
                  <Text style={[styles.filterText, selected && styles.filterTextOn]}>{option.label}</Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.friendListCard}>
            <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
            {visibleFriends.length === 0 ? (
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
                {!friendQuery.trim() ? (
                  <GradientButton label="Open Discover" size="sm" onPress={() => setTab("discover")} />
                ) : null}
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
                      accessibilityLabel={`Open your chat with ${anonymousDisplayName(item.friend_id)}`}
                    >
                      <View>
                        <Avatar authorId={item.friend_id} size={52} imageUrl={item.friend?.avatar_url} />
                        {online ? <View style={styles.onlineDot} /> : null}
                      </View>
                      <View style={styles.friendRowText}>
                        <AnonName userId={item.friend_id} style={styles.friendRowName} />
                        <View style={styles.friendMetaLine}>
                          {online ? <View style={styles.friendOnlineDot} /> : null}
                          <Text style={[styles.friendRowSub, online && styles.friendRowOnline]} numberOfLines={1}>
                            {online ? "Active now" : friendsSince(item.created_at)}
                          </Text>
                        </View>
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
                            colors={["#24D8F0", "#7962F7"]}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 1 }}
                            style={styles.messageCircleGradient}
                          >
                            <Ionicons name="chatbubble-ellipses-outline" size={19} color={COLORS.contrast} />
                          </LinearGradient>
                        </Pressable>
                        <Pressable
                          onPress={() => setMenuTarget({ kind: "friend", id: item.friend_id })}
                          style={styles.menuCircle}
                          accessibilityRole="button"
                          accessibilityLabel={`More options for ${anonymousDisplayName(item.friend_id)}`}
                        >
                          <Ionicons name="ellipsis-horizontal" size={19} color={COLORS.muted} />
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
        <FlatList<RequestEntry>
          data={liveRequests}
          keyExtractor={(entry) => entry.row.id}
          contentContainerStyle={[styles.list, { paddingBottom: TAB_BAR_SPACE + 24 }]}
          ListEmptyComponent={
            <EmptyState
              icon="mail-outline"
              title="No requests"
              body="Friend requests you receive — and ones you send — will show up here."
            />
          }
          renderItem={({ item }) => {
            const them = item.kind === "in" ? item.row.sender : item.row.receiver;
            const busy = busyId === item.row.id;
            return (
              <View style={styles.card}>
                <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
                <View style={styles.personRow}>
                  <Avatar
                    authorId={item.kind === "in" ? item.row.sender_id : item.row.receiver_id}
                    size={44}
                    imageUrl={them?.avatar_url}
                  />
                  <View style={styles.personText}>
                    <AnonName
                    userId={item.kind === "in" ? item.row.sender_id : item.row.receiver_id}
                    style={styles.personName}
                  />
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
          data={activeNow}
          keyExtractor={(id) => id}
          contentContainerStyle={[styles.list, { paddingBottom: TAB_BAR_SPACE + 24 }]}
          ListEmptyComponent={
            <EmptyState
              icon="flash-outline"
              title="No one else is online"
              body="Active friends appear here the moment they open Whisper. Check back soon."
            />
          }
          renderItem={({ item: id }) => {
            const isFriend = friendIdSet.has(id);
            const isPending = pendingIdSet.has(id);
            return (
              <View style={styles.card}>
                <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
                <View style={styles.personRow}>
                  <View>
                    <Avatar authorId={id} size={44} />
                    <View style={styles.onlineDot} />
                  </View>
                  <View style={styles.personText}>
                    <AnonName userId={id} style={styles.personName} />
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
          contentContainerStyle={[styles.list, { paddingBottom: TAB_BAR_SPACE + 24 }]}
          ListHeaderComponent={
            <View style={styles.discoverHeader}>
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
              />
              <View style={styles.discoverSectionHeader}>
                <Text style={styles.discoverSectionTitle}>People you may know</Text>
                <Text style={styles.discoverSectionCount}>{visiblePeople.length} {visiblePeople.length === 1 ? "person" : "people"}</Text>
              </View>
            </View>
          }
          ListEmptyComponent={
            discoverLoading ? (
              <View style={styles.discoverLoading}>
                <ActivityIndicator color={COLORS.cyan} />
              </View>
            ) : (
              <EmptyState
                icon="compass-outline"
                title="Nobody new here yet"
                body="You've seen everyone this scan can reach. Check back as more people join."
              />
            )
          }
          ListFooterComponent={
            <View style={styles.discoverFooter}>
              {hasMorePeople ? (
                <GradientButton
                  label="Show more"
                  variant="glass"
                  loading={discoverLoading}
                  onPress={() => {
                    if (related) void loadPeople(discoverPage + 1, related);
                  }}
                  style={styles.moreBtn}
                />
              ) : null}
              <View style={styles.addRow}>
                <SearchField
                  value={handle}
                  onChangeText={setHandle}
                  placeholder="Add by @username"
                />
                <GradientButton
                  label="Add"
                  icon="person-add-outline"
                  size="sm"
                  disabled={!handle.trim()}
                  onPress={() => void addByHandle()}
                  style={styles.addBtn}
                />
              </View>
            </View>
          }
          renderItem={({ item, index }) => {
            const online = onlineIds.has(item.id);
            return (
              <View style={[styles.discoverPersonRow, index === 0 && styles.discoverPersonRowFirst, index === visiblePeople.length - 1 && styles.discoverPersonRowLast]}>
                <View>
                  <Avatar authorId={item.id} size={48} imageUrl={item.avatar_url} />
                  {online ? <View style={styles.discoverOnlineDot} /> : null}
                </View>
                <View style={styles.personText}>
                  <AnonName userId={item.id} style={styles.personName} />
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
                      colors={["#C54AF2", "#6B68F6"]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={StyleSheet.absoluteFill}
                    />
                    {busyId === item.id ? (
                      <ActivityIndicator color={COLORS.contrast} size="small" />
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
                    <Ionicons name="ellipsis-vertical" size={18} color={COLORS.muted} />
                  </Pressable>
                </View>
              </View>
            );
          }}
        />
      ) : null}

      <FriendsDock />
      <WhispersAi bottomOffset={TAB_BAR_SPACE + 16} />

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

      <Sheet visible={blockedSheet} onClose={() => setBlockedSheet(false)} title="Blocked accounts">
        <View style={{ paddingBottom: 12, gap: 12 }}>
          <Text style={styles.blockedHint}>
            A block pauses messages and calls — it doesn&apos;t erase the friendship. Unblock and it
            picks up where it left off.
          </Text>
          {myBlocked.length === 0 ? (
            <Text style={styles.blockedHint}>No blocked accounts.</Text>
          ) : (
            myBlocked.map((id) => (
              <View key={id} style={styles.blockedRow}>
                <Avatar authorId={id} size={40} />
                <View style={{ flex: 1 }}>
                  <AnonName userId={id} style={styles.personName} />
                  <Text style={styles.personSub}>Friendship paused</Text>
                </View>
                <GradientButton
                  label={unblockBusy === id ? "…" : "Unblock"}
                  variant="glass"
                  size="sm"
                  onPress={() => void doUnblock(id)}
                  style={{ minWidth: 96 }}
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

function FindMatchSection({
  state,
  candidates,
  onScan,
  onScanAgain,
  onClose,
  onAddFriend,
  busyId,
  onlineIds,
}: {
  state: "idle" | "scanning" | "results";
  candidates: MatchCandidate[];
  onScan: () => void;
  onScanAgain: () => void;
  onClose: () => void;
  onAddFriend: (id: string) => void;
  busyId: string | null;
  onlineIds: Set<string>;
}) {
  const styles = useStyles(makeStyles);

  if (state === "idle") {
    return (
      <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.radarCard}>
        <View style={styles.radarGlow} />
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
      <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={[styles.radarCard, { height: 120, justifyContent: "center" }]}>
        <View style={{ alignItems: "center", gap: 12 }}>
          <ActivityIndicator color={COLORS.cyan} />
          <Text style={styles.radarTitle}>Scanning radar…</Text>
        </View>
      </BlurView>
    );
  }

  return (
    <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.resultsCard}>
      <View style={styles.resultsHeader}>
        <Text style={styles.resultsTitle}>Radar Results</Text>
        <Pressable onPress={onClose} hitSlop={10}>
          <Ionicons name="close" size={20} color={COLORS.muted} />
        </Pressable>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.resultsScroll}>
        {candidates.map((c) => (
          <View key={c.profile_id} style={styles.resultItem}>
            <View>
              <Avatar authorId={c.profile_id} size={50} />
              {onlineIds.has(c.profile_id) && <View style={styles.onlineDot} />}
            </View>
            <AnonName userId={c.profile_id} style={styles.resultName} />
            <GradientButton
              label={busyId === c.profile_id ? "…" : "Add"}
              size="sm"
              onPress={() => onAddFriend(c.profile_id)}
            />
          </View>
        ))}
        {candidates.length === 0 && (
          <Text style={styles.radarSub}>No matches found in this sweep.</Text>
        )}
      </ScrollView>

      <Pressable onPress={onScanAgain} style={styles.scanAgain}>
        <Text style={styles.scanAgainText}>Scan again</Text>
      </Pressable>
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
        experimentalBlurMethod={BLUR_METHOD}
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
            <Text style={[styles.dockLabel, item.active && styles.dockLabelActive]}>{item.label}</Text>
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
    minHeight: 219,
    marginHorizontal: -16,
    marginBottom: 0,
    padding: 17,
    borderRadius: 0,
    borderBottomWidth: 1,
    borderBottomColor: GLASS.border,
    overflow: "hidden",
  },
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
    width: 39,
    height: 39,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: GLASS.buttonSecondary.bg,
    borderWidth: 1,
    borderColor: GLASS.buttonSecondary.border,
  },
  inviteButton: { minWidth: 91 },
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
  heroIdentity: { flexDirection: "row", alignItems: "center", gap: 14, marginTop: 20 },
  heroIcon: {
    width: 62,
    height: 62,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    ...CARD_SHADOW,
  },
  heroCopy: { flex: 1, gap: 4 },
  heroTitle: { color: COLORS.text, fontSize: 31, lineHeight: 36, fontWeight: "900", letterSpacing: -0.7 },
  heroSubtitle: { color: COLORS.muted, fontSize: 13.5, fontWeight: "600" },
  statsRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 23 },
  statChip: {
    flexGrow: 0,
    flexShrink: 0,
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: isDark ? "rgba(255,255,255,0.06)" : GLASS.buttonSecondary.bg,
    borderWidth: 1,
    borderColor: GLASS.border,
  },
  statChipActive: { backgroundColor: "rgba(139,92,246,0.14)", borderColor: "rgba(168,85,247,0.45)" },
  statDot: { width: 7, height: 7, borderRadius: 4, shadowOpacity: 0.9, shadowRadius: 6, shadowOffset: { width: 0, height: 0 } },
  statValue: { color: COLORS.text, fontSize: 15, lineHeight: 18, fontWeight: "900" },
  statLabel: { color: COLORS.muted, fontSize: 12.5, fontWeight: "700" },
  controlDeck: {
    gap: 10,
    marginHorizontal: -16,
    marginBottom: 0,
    paddingHorizontal: 30,
    paddingTop: 16,
    paddingBottom: 20,
    borderRadius: 0,
    backgroundColor: isDark ? "rgba(24,25,31,0.96)" : GLASS.header.bg,
    borderBottomWidth: 1,
    borderBottomColor: GLASS.border,
    overflow: "hidden",
  },
  friendSearch: { minHeight: 47, borderRadius: 999 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14, gap: 12 },
  title: { color: COLORS.text, fontSize: 22, fontWeight: "900" },
  subtitle: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },

  tabs: {
    flexDirection: "row",
    gap: 3,
    padding: 3,
    borderRadius: RADIUS.md,
    backgroundColor: isDark ? "rgba(10,11,15,0.34)" : GLASS.buttonSecondary.bg,
    borderWidth: 1,
    borderColor: isDark ? "rgba(255,255,255,0.04)" : GLASS.border,
    marginBottom: 0,
  },
  tab: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    minHeight: 42,
    paddingVertical: 5,
    paddingHorizontal: 0,
    borderRadius: RADIUS.xl,
    overflow: "hidden",
  },
  tabGradient: { ...StyleSheet.absoluteFillObject, borderRadius: RADIUS.xl },
  tabOn: { backgroundColor: COLORS.cyanSoft, borderWidth: 1, borderColor: GLASS.borderStrong },
  tabLabel: { color: COLORS.subtle, fontSize: 10.5, fontWeight: "800" },
  tabLabelOn: { color: COLORS.text },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 7, marginBottom: 11, paddingHorizontal: 3 },
  sectionTitleWrap: { flexDirection: "row", alignItems: "center", gap: 8 },
  sectionTitle: { color: COLORS.text, fontSize: 18, fontWeight: "900", letterSpacing: -0.2 },
  countPill: { minWidth: 25, height: 23, paddingHorizontal: 7, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.cyanSoft, borderWidth: 1, borderColor: GLASS.borderStrong },
  countPillText: { color: COLORS.text, fontSize: 12, fontWeight: "900" },
  manageButton: { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 5, paddingHorizontal: 5 },
  manageText: { color: COLORS.cyan, fontSize: 13, fontWeight: "800" },
  filterRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 12 },
  filterPill: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 11, paddingVertical: 8, borderRadius: 14, backgroundColor: GLASS.buttonSecondary.bg, borderWidth: 1, borderColor: GLASS.buttonSecondary.border },
  filterPillOn: { backgroundColor: COLORS.cyanSoft, borderColor: GLASS.borderStrong },
  filterText: { color: COLORS.muted, fontSize: 11.5, fontWeight: "800" },
  filterTextOn: { color: COLORS.text },
  filterDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: COLORS.subtle },
  filterDotOn: { backgroundColor: COLORS.success, shadowColor: COLORS.success, shadowOpacity: 0.85, shadowRadius: 5, shadowOffset: { width: 0, height: 0 } },
  friendScroll: { flex: 1, minHeight: 0 },
  friendScrollContent: { paddingBottom: TAB_BAR_SPACE + 26 },
  friendListCard: { overflow: "hidden", borderRadius: 22, backgroundColor: GLASS.card.bg, borderWidth: 1, borderColor: GLASS.card.border, ...CARD_SHADOW },
  friendRow: { minHeight: 98, flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 13, borderBottomWidth: 1, borderBottomColor: GLASS.border },
  friendRowLast: { borderBottomWidth: 0 },
  friendRowMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14 },
  friendRowText: { flex: 1, minWidth: 0, gap: 3 },
  friendRowName: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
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
  messageCircle: { width: 43, height: 43, borderRadius: 22, overflow: "hidden" },
  messageCircleGradient: { flex: 1, alignItems: "center", justifyContent: "center" },
  menuCircle: { width: 43, height: 43, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: GLASS.buttonSecondary.bg, borderWidth: 1, borderColor: GLASS.buttonSecondary.border },
  removeFriendButton: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 9, borderRadius: 14, borderWidth: 1, borderColor: COLORS.danger, backgroundColor: COLORS.dangerSoft },
  removeFriendText: { color: COLORS.danger, fontSize: 11.5, fontWeight: "800" },
  rosterEmpty: { alignItems: "center", paddingHorizontal: 24, paddingVertical: 32, gap: 9 },
  rosterEmptyIcon: { width: 49, height: 49, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.cyanSoft, borderWidth: 1, borderColor: GLASS.borderStrong },
  rosterEmptyTitle: { color: COLORS.text, fontSize: 16, fontWeight: "900" },
  rosterEmptyBody: { color: COLORS.muted, fontSize: 12.5, lineHeight: 18, textAlign: "center" },
  friendsDockWrap: { position: "absolute", left: -16, right: -16, bottom: 0, zIndex: 100 },
  friendsDockBar: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "space-around", overflow: "hidden", borderTopWidth: 1, borderTopColor: GLASS.border },
  friendsDockOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: GLASS.tabBar.bg },
  dockItem: { flex: 1, height: "100%", alignItems: "center", justifyContent: "center", position: "relative" },
  dockItemActive: { backgroundColor: "rgba(139,92,246,0.05)" },
  dockIconSlot: { width: 22, height: 22, position: "relative", alignItems: "center", justifyContent: "center" },
  dockLabel: { marginTop: 2, color: COLORS.muted, fontSize: 9.5, fontWeight: "700" },
  dockLabelActive: { color: COLORS.purple },
  dockActiveLine: { position: "absolute", bottom: 5, width: 27, height: 3, borderRadius: 2, backgroundColor: COLORS.cyan },
  dockPersistentDot: { position: "absolute", top: -1, right: -2, width: 6, height: 6, borderRadius: 3, backgroundColor: COLORS.pink },
  dockBadge: { position: "absolute", top: -7, right: -8, minWidth: 15, height: 15, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.pink, borderWidth: 1, borderColor: COLORS.background },
  dockBadgeText: { color: COLORS.text, fontSize: 8, fontWeight: "900" },
  tabBadge: {
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.cyan,
  },
  tabBadgeText: { color: COLORS.contrast, fontSize: 9.5, fontWeight: "900" },

  list: { gap: 10 },
  card: {
    padding: 12,
    gap: 10,
    borderRadius: RADIUS.lg,
    backgroundColor: GLASS.background,
    borderWidth: 1,
    borderColor: GLASS.border,
    overflow: "hidden",
    ...CARD_SHADOW,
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
    gap: 11,
    paddingVertical: 8,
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
  personName: { color: COLORS.text, fontSize: 14.5, fontWeight: "800" },
  personSub: { color: COLORS.muted, fontSize: 12, fontWeight: "600" },

  actions: { flexDirection: "row", gap: 8 },
  actionBtn: { flex: 1 },

  addRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 14 },
  addBtn: { width: 82 },
  moreBtn: { marginTop: 6 },
  discoverHeader: { gap: 18, marginBottom: 10 },
  discoverSectionHeader: { flexDirection: "row", alignItems: "baseline", gap: 7, paddingHorizontal: 3 },
  discoverSectionTitle: { color: COLORS.muted, fontSize: 13, fontWeight: "900", letterSpacing: 1.1, textTransform: "uppercase" },
  discoverSectionCount: { color: COLORS.muted, fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.8 },
  discoverLoading: { padding: 30, alignItems: "center" },
  discoverFooter: { paddingBottom: TAB_BAR_SPACE + 24 },
  discoverPeopleList: { overflow: "hidden", borderRadius: RADIUS.xl, borderWidth: 1, borderColor: GLASS.border, backgroundColor: GLASS.card.bg },
  discoverPersonRow: {
    minHeight: 82,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 13,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: GLASS.border,
    borderBottomWidth: 1,
    borderBottomColor: GLASS.border,
    backgroundColor: GLASS.card.bg,
  },
  discoverPersonRowFirst: { borderTopWidth: 1, borderTopColor: GLASS.border, borderTopLeftRadius: RADIUS.xl, borderTopRightRadius: RADIUS.xl },
  discoverPersonRowLast: { borderBottomLeftRadius: RADIUS.xl, borderBottomRightRadius: RADIUS.xl },
  discoverRowActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  discoverAddButton: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  discoverMenuButton: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: isDark ? "rgba(255,255,255,0.04)" : GLASS.buttonSecondary.bg, borderWidth: 1, borderColor: GLASS.border },
  discoverOnlineDot: { position: "absolute", right: 0, bottom: 0, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: COLORS.background, backgroundColor: COLORS.success },

  radarCard: {
    minHeight: 92,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: GLASS.background,
    gap: 12,
    overflow: "hidden",
  },
  radarGlow: { position: "absolute", right: -65, bottom: -65, width: 170, height: 170, borderRadius: 85, backgroundColor: "rgba(34,211,238,0.18)" },
  radarIcon: {
    width: 48,
    height: 48,
    borderRadius: 15,
    backgroundColor: "rgba(34,211,238,0.12)",
    borderWidth: 1,
    borderColor: "rgba(34,211,238,0.3)",
    alignItems: "center",
    justifyContent: "center",
  },
  radarCopy: { flex: 1, minWidth: 0, gap: 3 },
  radarTitle: { color: COLORS.text, fontSize: 16, fontWeight: "800" },
  radarSub: { color: COLORS.muted, fontSize: 11.5, lineHeight: 16 },
  radarScanButton: { minWidth: 78 },


  resultsCard: {
    padding: 16,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderColor: GLASS.border,
  },
  resultsHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 },
  resultsTitle: { color: COLORS.cyan, fontSize: 14, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.5 },
  resultsScroll: { gap: 16, paddingRight: 16 },
  resultItem: { alignItems: "center", gap: 8, width: 70 },
  resultName: { color: COLORS.text, fontSize: 11, fontWeight: "700", textAlign: "center" },
  scanAgain: { alignSelf: "center", marginTop: 14, paddingVertical: 8, paddingHorizontal: 16 },
  scanAgainText: { color: COLORS.cyan, fontSize: 13, fontWeight: "700" },
  });
};
