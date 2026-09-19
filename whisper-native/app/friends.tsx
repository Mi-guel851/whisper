import Ionicons from "@expo/vector-icons/Ionicons";
import { useLocalSearchParams, router, useFocusEffect } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Sheet } from "@/components/Sheet";
import { fetchBlockedIds, unblockUser } from "@/lib/blocks";
import { GradientButton } from "@/components/GradientButton";
import { SearchField } from "@/components/Input";
import { EmptyState, LoadingScreen, Screen } from "@/components/Screen";
import {
  acceptRequest,
  cancelRequest,
  declineRequest,
  fetchDiscoverPage,
  fetchFriendRows,
  fetchProfileByUsername,
  fetchRelatedUserIds,
  fetchRequestRows,
  openPendingThread,
  removeFriend,
  sendFriendRequest,
  startChatWithFriend,
  type FriendProfile,
  type FriendRequestRow,
  type FriendRow,
  type RelatedUserIds,
} from "@/lib/friends";
import { useAnonName } from "@/lib/identity";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { presenceManager } from "@/lib/presence";
import { useToast } from "@/lib/toast";
import { CARD_SHADOW, COLORS, GLASS, RADIUS, TAB_BAR_SPACE, useStyles } from "@/lib/theme";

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
  const blockedIds = related?.blockedUserIds ?? new Set<string>();
  const activeNow = useMemo(
    () => [...onlineIds].filter((id) => id !== userId && !blockedIds.has(id)),
    [onlineIds, userId, related]
  );
  /* The roster minus paused friendships: the rows survive a block on purpose
     (202609190003); rendering them here would show a blocked person as a
     friend you can message, which is the one thing a block must not do. */
  const liveFriends = useMemo(
    () => friends.filter((row) => !blockedIds.has(row.friend_id)),
    [friends, related]
  );
  const liveRequests = useMemo(
    () => [
      ...incoming.map((row) => ({ kind: "in" as const, row })),
      ...outgoing.map((row) => ({ kind: "out" as const, row })),
    ].filter((entry) => !blockedIds.has(entry.kind === "in" ? entry.row.sender_id : entry.row.receiver_id)),
    [incoming, outgoing, related]
  );
  const friendIdSet = useMemo(() => new Set(friends.map((row) => row.friend_id)), [friends]);
  const pendingIdSet = useMemo(
    () => new Set([...incoming.map((row) => row.sender_id), ...outgoing.map((row) => row.receiver_id)]),
    [incoming, outgoing]
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  /* My own blocks, one direction (the rows I placed). The hub hides paused
     friendships from every tab — they live in the Blocked sheet, which is
     this screen's /blocklist: the one place with an Unblock button. */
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

  if (!userId) {
    return (
      <Screen>
        <EmptyState icon="person-circle-outline" title="Sign in" body="Sign in to see your friends." />
      </Screen>
    );
  }

  if (loading) return <LoadingScreen label="Finding people" />;

  const requestCount = liveRequests.filter((entry) => entry.kind === "in").length;

  const doUnblock = async (id: string) => {
    if (!userId || unblockBusy) return;
    setUnblockBusy(id);
    const result = await unblockUser(id);
    if (result.ok) {
      showToast(
        result.friendshipRestored
          ? "Unblocked — your friendship is live again."
          : "Unblocked.",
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
      <View style={[styles.header, styles.headerRow]}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Discover People</Text>
          <Text style={styles.subtitle}>Meet registered Whisper users anonymously.</Text>
        </View>
        <Pressable
          onPress={() => {
            vibrate();
            setBlockedSheet(true);
          }}
          style={styles.blockedButton}
          accessibilityRole="button"
          accessibilityLabel="Blocked accounts"
        >
          <Ionicons name="shield-off-outline" size={18} color={COLORS.muted} />
          {myBlocked.length > 0 ? (
            <View style={styles.tabBadge}>
              <Text style={styles.tabBadgeText}>{myBlocked.length}</Text>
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
                  onPress={() => void unfriend(item.friend_id)}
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
                <View style={styles.personRow}>
                  <Avatar authorId={item.id} size={44} imageUrl={item.avatar_url} />
                  <View style={styles.personText}>
                    <AnonName userId={item.id} style={styles.personName} />
                    <Text style={styles.personSub} numberOfLines={1}>
                      {onlineIds.has(item.id) ? "Active now" : "Anonymous Whisper user"}
                    </Text>
                  </View>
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
      <Sheet visible={blockedSheet} onClose={() => setBlockedSheet(false)} title="Blocked accounts">
        <View style={{ paddingBottom: 12, gap: 12 }}>
          <Text style={styles.blockedHint}>
            A block pauses messages and calls — it doesn&apos;t erase the friendship. Unblock and
            it picks up where it left off.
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

const makeStyles = () => StyleSheet.create({
  header: { gap: 3, marginBottom: 14 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  blockedButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: "rgba(255,255,255,0.06)",
  },
  blockedRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  blockedHint: { color: COLORS.muted, fontSize: 12.5, lineHeight: 18 },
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
    ...CARD_SHADOW,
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

  addRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10 },
  addBtn: {},
  moreBtn: { marginTop: 6 },
  discoverLoading: { padding: 30, alignItems: "center" },
});
