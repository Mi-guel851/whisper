import Ionicons from "@expo/vector-icons/Ionicons";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import { useLocalSearchParams, router, useFocusEffect } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, Share as RNShare, StyleSheet, Text, View, ScrollView } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming, Easing } from "react-native-reanimated";

import { Avatar } from "@/components/Avatar";
import { GradientButton } from "@/components/GradientButton";
import { SearchField } from "@/components/Input";
import { EmptyState, LoadingScreen, Screen } from "@/components/Screen";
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
import { useAnonName } from "@/lib/identity";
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

const TABS: { key: Tab; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: "discover", label: "Discover", icon: "compass-outline" },
  { key: "active", label: "Active", icon: "flash-outline" },
  { key: "requests", label: "Requests", icon: "mail-outline" },
  { key: "friends", label: "Friends", icon: "people-outline" },
];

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
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Discover People</Text>
          <Text style={styles.subtitle}>Meet registered Whisper users anonymously.</Text>
        </View>
        <GradientButton
          label="Invite"
          icon="share-outline"
          variant="glass"
          size="sm"
          onPress={() => void invite()}
        />
        <Pressable
          onPress={() => {
            vibrate();
            setBlockedSheet(true);
          }}
          style={styles.blockedButton}
          accessibilityRole="button"
          accessibilityLabel="Blocked accounts"
        >
          <Ionicons name="ban-outline" size={18} color={COLORS.muted} />
          {myBlocked.length > 0 ? (
            <View style={styles.blockedBadge}>
              <Text style={styles.blockedBadgeText}>{myBlocked.length}</Text>
            </View>
          ) : null}
        </Pressable>
      </View>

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
            >
              <Ionicons name={icon} size={15} color={on ? COLORS.text : COLORS.subtle} />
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

      {tab === "friends" ? (
        <FlatList
          data={liveFriends}
          keyExtractor={(row) => row.id}
          contentContainerStyle={[styles.list, { paddingBottom: TAB_BAR_SPACE + 24 }]}
          ListEmptyComponent={
            <EmptyState
              icon="people-outline"
              title="No friends yet"
              body="Add someone from Discover and you can chat privately, without either of you giving up a name."
            />
          }
          renderItem={({ item }) => (
            <View style={styles.card}>
              <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
              <View style={styles.personRow}>
                <View>
                  <Avatar authorId={item.friend_id} size={44} imageUrl={item.friend?.avatar_url} />
                  {onlineIds.has(item.friend_id) ? <View style={styles.onlineDot} /> : null}
                </View>
                <View style={styles.personText}>
                  <AnonName userId={item.friend_id} style={styles.personName} />
                  <Text style={styles.personSub} numberOfLines={1}>
                    {onlineIds.has(item.friend_id) ? "Active now" : "Friend"}
                  </Text>
                </View>
                <Pressable onPress={() => setMenuTarget({ kind: "friend", id: item.friend_id })} hitSlop={10}>
                  <Ionicons name="ellipsis-vertical" size={20} color={COLORS.muted} />
                </Pressable>
              </View>
              <View style={styles.actions}>
                <GradientButton
                  label={busyId === item.friend_id ? "…" : "Message"}
                  icon="chatbubble-ellipses-outline"
                  size="sm"
                  onPress={() => void message(item.friend_id)}
                  style={styles.actionBtn}
                />
                <GradientButton
                  label="Unfriend"
                  variant="glass"
                  size="sm"
                  onPress={() => setConfirmRemove(item.friend_id)}
                  style={styles.actionBtn}
                />
              </View>
            </View>
          )}
        />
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
          data={people}
          keyExtractor={(row) => row.id}
          contentContainerStyle={[styles.list, { paddingBottom: TAB_BAR_SPACE + 24 }]}
          ListHeaderComponent={
            <View style={{ gap: 12, marginBottom: 12 }}>
              {/* Radar Section */}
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
            hasMorePeople ? (
              <GradientButton
                label="Show more"
                variant="glass"
                loading={discoverLoading}
                onPress={() => {
                  if (related) void loadPeople(discoverPage + 1, related);
                }}
                style={styles.moreBtn}
              />
            ) : null
          }
          renderItem={({ item }) => {
            return (
              <View style={styles.card}>
                <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
                <View style={styles.personRow}>
                  <Avatar authorId={item.id} size={44} imageUrl={item.avatar_url} />
                  <View style={styles.personText}>
                    <AnonName userId={item.id} style={styles.personName} />
                    <Text style={styles.personSub} numberOfLines={1}>
                      {onlineIds.has(item.id) ? "Active now" : "Anonymous Whisper user"}
                    </Text>
                  </View>
                  <Pressable onPress={() => setMenuTarget({ kind: "suggested", id: item.id })} hitSlop={10}>
                    <Ionicons name="ellipsis-vertical" size={20} color={COLORS.muted} />
                  </Pressable>
                </View>
                <View style={styles.actions}>
                  <GradientButton
                    label="Add friend"
                    icon="person-add-outline"
                    size="sm"
                    onPress={() => void addFriend(item.id)}
                    style={styles.actionBtn}
                  />
                  <GradientButton
                    label="Profile"
                    variant="glass"
                    size="sm"
                    onPress={() =>
                      item.username
                        ? router.push({ pathname: "/u", params: { username: item.username } })
                        : undefined
                    }
                    style={styles.actionBtn}
                  />
                </View>
              </View>
            );
          }}
        />
      ) : null}

      {/* Sheets */}
      <Sheet
        visible={!!menuTarget}
        onClose={() => setMenuTarget(null)}
        title={menuTarget ? useAnonName(menuTarget.id) : "Options"}
      >
        {menuTarget?.kind === "friend" && (
          <>
            <SheetRow icon="chatbubble-outline" label="Message" onPress={() => { setMenuTarget(null); void message(menuTarget.id); }} />
            <SheetRow icon="person-remove-outline" label="Remove Friend" danger onPress={() => { setMenuTarget(null); setConfirmRemove(menuTarget.id); }} />
            <SheetRow icon="ban-outline" label="Block" danger onPress={() => { setMenuTarget(null); setConfirmBlock(menuTarget.id); }} />
          </>
        )}
        {menuTarget?.kind === "suggested" && (
          <>
            <SheetRow icon="person-add-outline" label="Add Friend" onPress={() => { setMenuTarget(null); void addFriend(menuTarget.id); }} />
            <SheetRow icon="ban-outline" label="Block" danger onPress={() => { setMenuTarget(null); setConfirmBlock(menuTarget.id); }} />
          </>
        )}
        {menuTarget?.kind === "incoming" && (
          <>
            <SheetRow icon="checkmark-outline" label="Accept Request" onPress={() => { setMenuTarget(null); menuTarget.requestId && void accept(menuTarget.requestId); }} />
            <SheetRow icon="close-outline" label="Decline Request" danger onPress={() => { setMenuTarget(null); menuTarget.requestId && void decline(menuTarget.requestId); }} />
            <SheetRow icon="ban-outline" label="Block" danger onPress={() => { setMenuTarget(null); setConfirmBlock(menuTarget.id); }} />
          </>
        )}
        {menuTarget?.kind === "outgoing" && (
          <>
            <SheetRow icon="chatbubble-outline" label="Open Chat" onPress={() => { setMenuTarget(null); void openThread(menuTarget.id); }} />
            <SheetRow icon="close-outline" label="Cancel Request" danger onPress={() => { setMenuTarget(null); menuTarget.requestId && void cancel(menuTarget.requestId); }} />
            <SheetRow icon="ban-outline" label="Block" danger onPress={() => { setMenuTarget(null); setConfirmBlock(menuTarget.id); }} />
          </>
        )}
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
      <Pressable onPress={onScan}>
        <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.radarCard}>
          <View style={styles.radarIcon}>
            <Ionicons name="scan-outline" size={28} color={COLORS.cyan} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.radarTitle}>Find a Match</Text>
            <Text style={styles.radarSub}>Scan for anonymous users in your region</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={COLORS.muted} />
        </BlurView>
      </Pressable>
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

const makeStyles = () => StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14, gap: 12 },
  title: { color: COLORS.text, fontSize: 22, fontWeight: "900" },
  subtitle: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },

  tabs: {
    flexDirection: "row",
    gap: 6,
    padding: 4,
    borderRadius: RADIUS.md,
    backgroundColor: "rgba(23,18,42,0.55)",
    borderWidth: 1,
    borderColor: GLASS.border,
    marginBottom: 12,
  },
  tab: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 9,
    borderRadius: RADIUS.sm,
  },
  tabOn: { backgroundColor: "rgba(34,211,238,0.14)", borderWidth: 1, borderColor: "rgba(34,211,238,0.3)" },
  tabLabel: { color: COLORS.subtle, fontSize: 12.5, fontWeight: "800" },
  tabLabelOn: { color: COLORS.text },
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
  blockedBadgeText: { color: "#FFFFFF", fontSize: 9, fontWeight: "900" },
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

  addRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  addBtn: {},
  moreBtn: { marginTop: 6 },
  discoverLoading: { padding: 30, alignItems: "center" },

  radarCard: {
    flexDirection: "row",
    alignItems: "center",
    padding: 16,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderColor: GLASS.border,
    gap: 14,
  },
  radarIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "rgba(34,211,238,0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  radarTitle: { color: COLORS.text, fontSize: 16, fontWeight: "800" },
  radarSub: { color: COLORS.muted, fontSize: 12.5, marginTop: 2 },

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
