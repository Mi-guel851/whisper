import Ionicons from "@expo/vector-icons/Ionicons";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Avatar } from "@/components/Avatar";
import { VerifiedBadge } from "@/components/profile/CoverBanner";
import { SearchField } from "@/components/Input";
import { ConfirmSheet } from "@/components/Sheet";
import { EmptyState, Screen } from "@/components/Screen";
import { Shimmer } from "@/components/ui/Shimmer";
import { WhispersAi } from "@/components/WhispersAi";
import { blockUser, fetchBlockedIds, unblockUser } from "@/lib/blocks";
import { refreshBadges } from "@/lib/badges";
import { BLUR_METHOD } from "@/lib/blur";
import { useChatListActions } from "@/lib/chatListActions";
import { UNLOCK_CHAT_COST } from "@/lib/coins";
import { fetchConversations, fetchPreviews, fetchUnreadCounts, otherParticipant } from "@/lib/dms";
import { chatListTime } from "@/lib/format";
import { startChatWithFriend } from "@/lib/friends";
import { vibrate } from "@/lib/haptics";
import { useAnonName } from "@/lib/identity";
import { presenceManager } from "@/lib/presence";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import {
  COLORS,
  GLASS,
  GLASS_LEVELS,
  GRADIENT_COLORS,
  TAB_BAR_SPACE,
  useStyles,
} from "@/lib/theme";
import type { ConversationRow, DirectMessage } from "@/lib/types";

/**
 * INBOX — the native port of the web app's `/inbox` (`app/inbox/page.tsx`,
 * `components/inbox/ChatRow.tsx`, `components/FriendsHeader.tsx`).
 *
 * WHAT THE WEB PAGE IS, TOP TO BOTTOM
 *
 *   1. Heading — `.inbox-page-heading`: a 44pt rounded-square well holding a
 *      message glyph, tinted with the accent purple at 13% and bordered at 24%,
 *      then the page title and "Your anonymous conversations" under it.
 *   2. Search — a `.glass-subtle` well, rounded-2xl, leading search glyph, and
 *      a clear button once there is something to clear.
 *   3. Friends — `.friends-strip`: a gradient panel
 *      (`linear-gradient(135deg, #4a3fa8, #2f5fc0)`, 1px `rgba(139,145,255,.35)`
 *      border, radius 24) headed "Friends" with an "N friends" count, then a
 *      rail of 56pt faces with 16pt presence rings and truncated names. Tapping
 *      a face finds-or-creates that 1:1 chat.
 *   4. The list — WhatsApp's chat list, and deliberately *not* a stack of cards:
 *      a 48pt face with a presence ring, then the name with the timestamp on the
 *      line opposite it, then a second line carrying the delivery ticks and the
 *      preview, ending in the unread pill. No panel, no dividers — the row's own
 *      press fill is the only thing that moves.
 *
 * WHAT THIS PASS CHANGES
 *
 * The screen used to be one frosted *card* per conversation, "Inbox" in the
 * chrome, and a gradient "Whispers" pill in the header. It now follows the
 * reference: the heading is the accent well + title the web draws, the friends
 * strip is here at all (it was missing), and the list is flat rows at the
 * reference's measures — 48pt faces, 15pt names, 11pt stamps, 13pt previews —
 * instead of 54pt faces inside 20px-radius glass boxes.
 *
 * THE FROSTED GLASS IS KEPT, WHERE IT BELONGS
 *
 * `Screen`'s ambient canvas and the pinned header (`BlurView`, 80) are unchanged
 * in kind, and the search is the app's own `SearchField` — the same
 * `GLASS_LEVELS.subtle` blur frame every field in the app wears. The rows are
 * the one place the blur is deliberately *not* used: `globals.css` spells out
 * why ("a long feed of `.glass-elevated` rows would pay a full-strength backdrop
 * readback per row per frame — lists keep using … plain fills"), and the web's
 * own chat rows carry no backdrop filter either. A row keeps a translucent press
 * fill and the glass unread pill; the frosted material stays in the chrome above
 * the list.
 *
 * The coin gate is untouched: a conversation with a non-friend that has not been
 * unlocked still says so on the preview line. (The reference shows "Tap to open
 * the conversation" on those three rows; the native app has a real
 * `chat_unlocks` gate behind the same rows, so its copy — and the purple lock —
 * is kept rather than replaced with a lie.)
 */

/** The reference's measures, one place: `--radius-2xl` is 24, `.chat-row` is
    `px-4 py-3` with a 48pt face, the strip's faces are 56 with 16pt rings. */
const PAGE_INSET = 16;

type MenuAnchor = { x: number; y: number; width: number; height: number };
const ROW_AVATAR = 48;
const STRIP_AVATAR = 56;
const STRIP_ITEM = 80;

/** `#4a3fa8 → #2f5fc0` straight off `.friends-strip`. */
const STRIP_GRADIENT = ["#4A3FA8", "#2F5FC0"] as const;

type BlockPrompt = {
  userId: string;
  name: string;
  unblock: boolean;
};

export default function Dms() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { userId } = useSession();
  const { showToast } = useToast();

  const [rows, setRows] = useState<ConversationRow[]>([]);
  const [previews, setPreviews] = useState<Record<string, DirectMessage>>({});
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [locked, setLocked] = useState<Set<string>>(new Set());
  const [friendIds, setFriendIds] = useState<string[]>([]);
  const [onlineIds, setOnlineIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set());
  const [verifiedIds, setVerifiedIds] = useState<Set<string>>(new Set());
  const [menuConversation, setMenuConversation] = useState<ConversationRow | null>(null);
  const [menuPoint, setMenuPoint] = useState<MenuAnchor | null>(null);
  const [blockPrompt, setBlockPrompt] = useState<BlockPrompt | null>(null);
  const [blocking, setBlocking] = useState(false);
  const {
    pinned,
    forcedUnread,
    togglePinned,
    markUnread,
    clearUnread,
  } = useChatListActions(userId);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      const [conversations, blocked] = await Promise.all([
        fetchConversations(userId),
        fetchBlockedIds(userId),
      ]);
      setRows(conversations);
      setBlockedIds(blocked);
      const ids = conversations.map((row) => row.id);
      const [previewMap, unreadMap] = await Promise.all([
        fetchPreviews(ids),
        fetchUnreadCounts(ids, userId),
      ]);
      setPreviews(previewMap);
      setUnread(unreadMap);

      /* One read of `friends` answers both questions the screen has: which faces
         belong in the strip, and which conversations are still behind the coin
         gate (a non-friend thread nobody has unlocked). */
      const [{ data: unlocks }, { data: friendships }] = await Promise.all([
        supabase.from("chat_unlocks").select("conversation_id").eq("user_id", userId),
        supabase.from("friends").select("friend_id").eq("user_id", userId),
      ]);
      const unlockedIds = new Set((unlocks ?? []).map((row) => (row as any).conversation_id));
      const roster = (friendships ?? []).map((row) => (row as any).friend_id as string);
      const friendSet = new Set(roster);
      setFriendIds(roster);

      const gated = new Set<string>();
      for (const conversation of conversations) {
        const other = otherParticipant(conversation, userId);
        if (!other || unlockedIds.has(conversation.id) || friendSet.has(other)) continue;
        gated.add(conversation.id);
      }
      setLocked(gated);
    } catch {
      showToast("Couldn't load conversations.", { variant: "error" });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [showToast, userId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!userId || rows.length === 0) return;
    const ids = Array.from(
      new Set(rows.map((row) => otherParticipant(row, userId)).filter((id): id is string => Boolean(id)))
    ).slice(0, 200);
    if (!ids.length) return;
    let cancelled = false;
    void supabase.rpc("verified_author_ids", { ids }).then(({ data, error }) => {
      if (cancelled || error || !Array.isArray(data)) return;
      setVerifiedIds(new Set(data as string[]));
    });
    return () => {
      cancelled = true;
    };
  }, [rows, userId]);

  useEffect(() => {
    if (!userId) {
      setOnlineIds(new Set());
      return;
    }
    const unsubscribe = presenceManager.subscribe((users) => {
      setOnlineIds(new Set(users.map((user) => user.id)));
    });
    void presenceManager.connect(userId);
    return unsubscribe;
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      if (userId) {
        void load();
        void refreshBadges(userId);
      }
    }, [userId])
  );

  const filtered = search.trim()
    ? rows.filter((row) => {
        const other = userId ? otherParticipant(row, userId) : null;
        const preview = previews[row.id];
        const haystack = `${other ?? ""} ${preview?.content ?? ""}`.toLowerCase();
        return haystack.includes(search.trim().toLowerCase());
      })
    : rows;

  /* Pinned chats stay above the rest of the inbox, while preserving the
     server's latest-message order inside each group. */
  const visibleRows = useMemo(
    () => [...filtered].sort((a, b) => Number(pinned.has(b.id)) - Number(pinned.has(a.id))),
    [filtered, pinned]
  );

  /* The strip's order is the web's: whoever is online first, everyone else in
     roster order (deduped, since `friends` stores both directions of a pair). */
  const stripFriends = useMemo(() => {
    const unique = Array.from(new Set(friendIds));
    return unique.sort((a, b) => Number(onlineIds.has(b)) - Number(onlineIds.has(a)));
  }, [friendIds, onlineIds]);

  /** Web `openFriend` — find-or-create the 1:1 conversation, then open it. */
  const openFriend = useCallback(
    async (friendId: string) => {
      if (!userId || openingId) return;
      vibrate("tap");
      setOpeningId(friendId);
      try {
        const result = await startChatWithFriend(userId, friendId);
        if (!result.ok || !result.conversationId) {
          showToast(result.error ?? "Couldn't open that chat.", { variant: "error" });
          return;
        }
        router.push({
          pathname: "/conversation",
          params: { conversationId: result.conversationId },
        });
      } finally {
        setOpeningId(null);
      }
    },
    [openingId, showToast, userId]
  );

  const openConversation = useCallback(
    (conversation: ConversationRow) => {
      vibrate("tap");
      clearUnread(conversation.id);
      setUnread((current) => (current[conversation.id] ? { ...current, [conversation.id]: 0 } : current));
      const other = userId ? otherParticipant(conversation, userId) : null;
      router.push({
        pathname: "/conversation",
        params: { conversationId: conversation.id, ...(other ? { otherId: other } : {}) },
      });
    },
    [clearUnread, userId]
  );

  const closeMenu = useCallback(() => {
    setMenuConversation(null);
    setMenuPoint(null);
  }, []);

  const openMenu = useCallback((conversation: ConversationRow, anchor: MenuAnchor) => {
    vibrate("select");
    setMenuPoint(anchor);
    setMenuConversation(conversation);
  }, []);

  const selectedOtherId = menuConversation && userId ? otherParticipant(menuConversation, userId) : null;
  const selectedDisplayName = useAnonName(selectedOtherId ?? "");
  const selectedName = selectedOtherId ? selectedDisplayName : "Chat options";
  const selectedIsUnread = menuConversation
    ? (unread[menuConversation.id] ?? 0) > 0 || forcedUnread.has(menuConversation.id)
    : false;

  const chooseBlockAction = useCallback(() => {
    if (!menuConversation || !selectedOtherId) return;
    const name = selectedName;
    const unblock = blockedIds.has(selectedOtherId);
    closeMenu();
    setBlockPrompt({ userId: selectedOtherId, name, unblock });
  }, [blockedIds, closeMenu, menuConversation, selectedName, selectedOtherId]);

  const confirmBlockAction = useCallback(async () => {
    if (!blockPrompt || blocking) return;
    setBlocking(true);
    const result = blockPrompt.unblock
      ? await unblockUser(blockPrompt.userId)
      : await blockUser(blockPrompt.userId);

    if (result.ok) {
      setBlockPrompt(null);
      setBlockedIds((current) => {
        const next = new Set(current);
        if (blockPrompt.unblock) next.delete(blockPrompt.userId);
        else next.add(blockPrompt.userId);
        return next;
      });
      showToast(
        blockPrompt.unblock
          ? result.friendshipRestored
            ? "Unblocked. Your friendship is live again."
            : "Account unblocked."
          : "Account blocked. Messages and calls are paused.",
        { variant: "success" }
      );
      void load();
    } else {
      showToast(result.error, { variant: "error" });
    }
    setBlocking(false);
  }, [blockPrompt, blocking, load, showToast]);

  return (
    <Screen padded={false} edges={["left", "right"]}>
      {/* The pinned frosted chrome: the page's heading and its search well never
          scroll away, which is what the web pins with `sticky` on the phone. */}
      <BlurView
        intensity={80}
        tint={GLASS.tint}
        experimentalBlurMethod={BLUR_METHOD}
        style={[styles.header, { paddingTop: insets.top + 8 }]}
      >
        {/* `.inbox-page-heading` — the accent well, then the title block. The
            gradient "Whispers" pill that used to sit on this row is gone: the
            reference has no header action, and the destination it reached is the
            Whispers tab in the bar below, badge and all. */}
        <View style={styles.heading}>
          <View style={styles.headingWell}>
            <View pointerEvents="none" style={styles.wellSheen} />
            <Ionicons name="chatbubbles-outline" size={20} color={COLORS.purple} />
          </View>
          <View style={styles.headingText}>
            <Text style={styles.title} numberOfLines={1}>
              Chats
            </Text>
            <Text style={styles.subtitle} numberOfLines={1}>
              Your anonymous conversations
            </Text>
          </View>
        </View>

        <View style={styles.searchWrap}>
          <SearchField
            value={search}
            onChangeText={setSearch}
            placeholder="Search chats..."
            /* `.glass-subtle … rounded-2xl`: the app's own search field, asked
               for the reference's 16pt radius instead of its pill. */
            radius={16}
            rightAccessory={
              search ? (
                <Pressable
                  onPress={() => setSearch("")}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Clear search"
                >
                  <Ionicons name="close" size={15} color={COLORS.muted} />
                </Pressable>
              ) : null
            }
          />
        </View>
      </BlurView>

      <FlatList
        data={visibleRows}
        keyExtractor={(item) => item.id}
        style={styles.listFrame}
        contentContainerStyle={[styles.list, { paddingBottom: TAB_BAR_SPACE + 40 }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={COLORS.cyan}
            onRefresh={() => {
              setRefreshing(true);
              void load();
            }}
          />
        }
        ListHeaderComponent={
          <FriendsStrip
            friends={stripFriends}
            onlineIds={onlineIds}
            busyId={openingId}
            onSelect={(id) => void openFriend(id)}
          />
        }
        renderItem={({ item, index }) => (
          <ConversationRow
            conversation={item}
            myId={userId ?? ""}
            preview={previews[item.id]}
            unreadCount={unread[item.id] ?? 0}
            forcedUnread={forcedUnread.has(item.id)}
            locked={locked.has(item.id)}
            pinned={pinned.has(item.id)}
            verified={userId ? verifiedIds.has(otherParticipant(item, userId) ?? "") : false}
            online={userId ? onlineIds.has(otherParticipant(item, userId) ?? "") : false}
            held={menuConversation?.id === item.id}
            index={index}
            onPress={() => openConversation(item)}
            onLongPress={(anchor) => openMenu(item, anchor)}
          />
        )}
        ListEmptyComponent={
          loading ? (
            <View style={styles.skeletonWrap}>
              {[0, 1, 2, 3, 4].map((row) => (
                <View key={row} style={styles.skeletonRow}>
                  <Shimmer width={ROW_AVATAR} height={ROW_AVATAR} borderRadius={ROW_AVATAR / 2} />
                  <View style={styles.skeletonText}>
                    <Shimmer width="54%" height={11} borderRadius={6} />
                    <Shimmer width="80%" height={10} borderRadius={6} />
                  </View>
                </View>
              ))}
            </View>
          ) : (
            <View style={styles.emptyWrap}>
              <EmptyState
                icon={search.trim() ? "search-outline" : "chatbubbles-outline"}
                title={search.trim() ? "No matches" : "No conversations yet"}
                body={
                  search.trim()
                    ? `Nothing here matches “${search.trim()}”.`
                    : "Anyone who whispers you shows up here. Find someone active in Friends and start the first one."
                }
                actionLabel={search.trim() ? undefined : "Find people"}
                onAction={search.trim() ? undefined : () => router.push("/friends")}
              />
            </View>
          )
        }
      />

      {/* Long-press actions are a compact, anchored overlay like the web inbox,
          not a full-width bottom sheet. It still uses the native glass surface so
          the action menu feels at home beside the frosted header and composer. */}
      <InboxChatMenuOverlay
        visible={menuConversation !== null && menuPoint !== null}
        point={menuPoint}
        pinned={menuConversation ? pinned.has(menuConversation.id) : false}
        unread={selectedIsUnread}
        blocked={selectedOtherId ? blockedIds.has(selectedOtherId) : false}
        onClose={closeMenu}
        onTogglePinned={() => {
          if (!menuConversation) return;
          togglePinned(menuConversation.id);
          closeMenu();
          vibrate("success");
        }}
        onToggleUnread={() => {
          if (!menuConversation) return;
          if (selectedIsUnread) {
            clearUnread(menuConversation.id);
            setUnread((current) => ({ ...current, [menuConversation.id]: 0 }));
          } else {
            markUnread(menuConversation.id);
          }
          closeMenu();
          vibrate("select");
        }}
        onBlock={chooseBlockAction}
      />

      <ConfirmSheet
        visible={blockPrompt !== null}
        title={blockPrompt?.unblock ? `Unblock ${blockPrompt.name}?` : `Block ${blockPrompt?.name ?? "this account"}?`}
        message={
          blockPrompt?.unblock
            ? "Messages and calls open again, and a paused friendship comes straight back."
            : "They can't whisper or call you while blocked. Your friendship is paused, not deleted — unblocking brings it back."
        }
        confirmLabel={blockPrompt?.unblock ? "Unblock" : "Block"}
        destructive={!blockPrompt?.unblock}
        busy={blocking}
        onConfirm={() => void confirmBlockAction()}
        onCancel={() => (blocking ? undefined : setBlockPrompt(null))}
      />

      {/* The inbox also exposes the app-wide assistant, matching the web's
          fixed sparkle launcher above the bottom navigation. */}
      <WhispersAi bottomOffset={TAB_BAR_SPACE - 4} />
    </Screen>
  );
}

/**
 * The inbox menu stays close to the pressed row. Its card is deliberately small
 * and border-led: the screen remains visible behind it, while the card gets the
 * same strong blur and theme-aware glass contrast as the app's other overlays.
 */
function InboxChatMenuOverlay({
  visible,
  point,
  pinned,
  unread,
  blocked,
  onClose,
  onTogglePinned,
  onToggleUnread,
  onBlock,
}: {
  visible: boolean;
  point: MenuAnchor | null;
  pinned: boolean;
  unread: boolean;
  blocked: boolean;
  onClose: () => void;
  onTogglePinned: () => void;
  onToggleUnread: () => void;
  onBlock: () => void;
}) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const menuWidth = 252;
  const menuHeight = 12 + 3 * 52 + 17;
  const rowBottom = point ? point.y + point.height : height / 2;
  const rowTop = point?.y ?? height / 2;
  const left = Math.max(PAGE_INSET, width - menuWidth - PAGE_INSET);
  const belowTop = rowBottom + 10;
  const aboveTop = rowTop - menuHeight - 10;
  const top = belowTop + menuHeight <= height - insets.bottom - 12
    ? belowTop
    : Math.max(insets.top + 12, aboveTop);
  const strong = GLASS_LEVELS.strong;
  const isDark = GLASS.tint === "dark";

  if (!visible || !point) return null;

  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.menuRoot}>
        <Pressable
          style={[StyleSheet.absoluteFill, styles.menuScrim]}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Dismiss chat actions"
        />
        <View
          accessibilityViewIsModal
          style={[
            styles.menuCard,
            {
              left,
              top,
              width: menuWidth,
              backgroundColor: isDark ? strong.backgroundDark : strong.backgroundLight,
              borderColor: isDark ? strong.borderDark : strong.borderLight,
            },
          ]}
        >
          <BlurView
            pointerEvents="none"
            intensity={strong.blurIntensity}
            tint={GLASS.tint}
            experimentalBlurMethod={BLUR_METHOD}
            style={styles.menuBlur}
          />
          <View pointerEvents="none" style={styles.menuWash} />
          <InboxMenuOption
            icon={pinned ? "pin" : "pin-outline"}
            label={pinned ? "Unpin chat" : "Pin chat"}
            onPress={onTogglePinned}
          />
          <InboxMenuOption
            icon={unread ? "mail-open-outline" : "mail-unread-outline"}
            label={unread ? "Mark as read" : "Mark as unread"}
            onPress={onToggleUnread}
          />
          <View style={styles.menuDivider} />
          <InboxMenuOption
            icon={blocked ? "checkmark-circle-outline" : "ban-outline"}
            label={blocked ? "Unblock" : "Block"}
            danger={!blocked}
            onPress={onBlock}
          />
        </View>
      </View>
    </Modal>
  );
}

function InboxMenuOption({
  icon,
  label,
  danger = false,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  danger?: boolean;
  onPress: () => void;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable
      style={({ pressed }) => [styles.menuOption, pressed && styles.menuOptionPressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      android_ripple={{ color: GLASS.buttonSecondary.border }}
    >
      <Ionicons name={icon} size={18} color={danger ? COLORS.danger : COLORS.textSoft} />
      <Text style={[styles.menuOptionLabel, danger && styles.menuOptionLabelDanger]}>{label}</Text>
    </Pressable>
  );
}

/**
 * THE FRIENDS STRIP — `.friends-strip`, the one block on the page that carries
 * colour.
 *
 * The web paints it as a fixed brand gradient rather than a theme surface
 * (`linear-gradient(135deg, #4a3fa8 0%, #2f5fc0 100%)`) with a
 * `rgba(139,145,255,.35)` hairline, a radius-2xl corner and `--elev-3` under it,
 * and freezes the type inside it white with a soft text shadow — because white
 * on that gradient is the only legible answer in either theme. The same panel in
 * native parts: the gradient as its own layer, the heading, the count, then the
 * rail.
 *
 * It sits above the list as the list's header, so it scrolls away exactly as the
 * web's does once the chat list is longer than the screen.
 */
function FriendsStrip({
  friends,
  onlineIds,
  busyId,
  onSelect,
}: {
  friends: string[];
  onlineIds: Set<string>;
  busyId: string | null;
  onSelect: (friendId: string) => void;
}) {
  const styles = useStyles(makeStyles);

  return (
    <View style={styles.strip}>
      <LinearGradient
        pointerEvents="none"
        colors={STRIP_GRADIENT}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      <View style={styles.stripHead}>
        <Text style={styles.stripTitle}>Friends</Text>
        {friends.length > 0 ? (
          <Text style={styles.stripCount}>{friends.length} friends</Text>
        ) : null}
      </View>

      {friends.length === 0 ? (
        /* The web's own empty well: `rounded-3xl border border-white/10
           bg-white/[0.04]` with "No friends yet" in it. */
        <View style={styles.stripEmpty}>
          <Text style={styles.stripEmptyText}>No friends yet</Text>
        </View>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.stripRail}
        >
          {friends.map((id) => (
            <FriendChip
              key={id}
              friendId={id}
              online={onlineIds.has(id)}
              busy={busyId === id}
              onSelect={onSelect}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

/** One face in the strip: 56pt, ringed, named, with its 16pt presence ring. */
function FriendChip({
  friendId,
  online,
  busy,
  onSelect,
}: {
  friendId: string;
  online: boolean;
  busy: boolean;
  onSelect: (friendId: string) => void;
}) {
  const styles = useStyles(makeStyles);
  const name = useAnonName(friendId);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open chat with ${name}`}
      disabled={busy}
      onPress={() => onSelect(friendId)}
      style={({ pressed }) => [styles.friendChip, pressed && styles.friendChipPressed]}
    >
      <View style={styles.friendAvatar}>
        <Avatar authorId={friendId} size={STRIP_AVATAR} ring={false} />
        <View style={[styles.friendDot, online ? styles.dotOnline : styles.dotOffline]} />
      </View>
      <Text style={styles.friendName} numberOfLines={1}>
        {name}
      </Text>
    </Pressable>
  );
}

/**
 * ONE CHAT ROW — the web's `ChatRow`, row for row.
 *
 *   face 48 (a 1px white/15 hairline over a white/10 fill, the reference's own
 *   avatar frame) with a 14pt presence ring punched out in the row's own colour
 * → name 15 (bold white when there is something unread, 0.9-white semibold when
 *   there is not) with the stamp 11 on the line opposite it, green and bold when
 *   unread, and
 * → a second line carrying the delivery ticks, the preview at 13, and the unread
 *   pill at the end.
 *
 * No background, no border, no radius at rest: the reference row is a list item,
 * not a card, and the press fill is the only state it has. See the file header
 * for why the list and not the chrome is where the blur stops.
 *
 * When the conversation is one of the coin-gated ones (`chat_unlocks`), the locks
 * row replaces the preview line — the ticks move aside, because a thread nobody
 * can read has nothing to report about delivery.
 */
function ConversationRow({
  conversation,
  myId,
  preview,
  unreadCount,
  forcedUnread,
  locked,
  pinned,
  verified,
  online,
  held,
  onPress,
  onLongPress,
}: RowProps) {
  const styles = useStyles(makeStyles);
  const other = otherParticipant(conversation, myId) ?? "";
  const name = useAnonName(other);
  const body = preview?.content?.trim()
    ? preview.content
    : preview?.audio_path
      ? "Voice note"
      : preview?.image_path
        ? "Photo"
        : "No messages yet";
  const mine = preview?.sender_id === myId;
  const when = conversation.last_message_at ?? conversation.latest_message_at ?? null;
  const unread = unreadCount > 0 || forcedUnread;
  const slotRef = useRef<View>(null);

  return (
    <View ref={slotRef} collapsable={false} style={styles.rowSlot}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}${when ? `, ${chatListTime(when)}` : ""}${unread ? ", unread" : ""}`}
        accessibilityHint="Double tap to open. Long press for chat actions."
        onPress={onPress}
        onLongPress={() => {
          const node = slotRef.current;
          if (!node) {
            onLongPress({ x: 0, y: 0, width: 0, height: 72 });
            return;
          }
          node.measureInWindow((x, y, width, height) => {
            onLongPress({ x, y, width, height });
          });
        }}
        delayLongPress={420}
        style={({ pressed }) => [styles.row, held && styles.rowHeld, pressed && styles.rowPressed]}
      >
        <View style={styles.rowAvatar}>
          <Avatar authorId={other} size={ROW_AVATAR} ring={false} />
          <View style={[styles.rowDot, online ? styles.dotOnlineSmall : styles.dotOfflineSmall]} />
        </View>

        <View style={styles.rowText}>
          <View style={styles.rowTop}>
            <View style={styles.rowNameWrap}>
              <Text style={[styles.rowName, !unread && styles.rowNameRead]} numberOfLines={1}>
                {name}
              </Text>
              {verified ? <VerifiedBadge size={14} /> : null}
              {pinned ? <Ionicons name="pin" size={12} color={COLORS.purple} /> : null}
            </View>
            {when ? (
              <Text style={[styles.rowWhen, unread && styles.rowWhenUnread]}>{chatListTime(when)}</Text>
            ) : null}
          </View>

          <View style={styles.rowBottom}>
            {mine && !locked ? (
              <DeliveryTicks
                deliveredAt={preview?.delivered_at ?? null}
                readAt={preview?.read_at ?? null}
              />
            ) : null}
            {locked ? <Ionicons name="lock-closed" size={13} color={COLORS.purple} /> : null}
            <Text
              style={[
                styles.rowPreview,
                unread && styles.rowPreviewUnread,
                locked && styles.rowPreviewLocked,
              ]}
              numberOfLines={1}
            >
              {locked ? `Unlock for ${UNLOCK_CHAT_COST} coins` : body}
            </Text>
            {unread ? (
              <LinearGradient colors={GRADIENT_COLORS} style={styles.unreadPill}>
                {unreadCount > 0 ? (
                  <Text style={styles.unreadText}>{unreadCount > 99 ? "99+" : unreadCount}</Text>
                ) : (
                  <View accessibilityLabel="Unread" style={styles.unreadDot} />
                )}
              </LinearGradient>
            ) : null}
          </View>
        </View>
      </Pressable>
    </View>
  );
}

/**
 * WhatsApp's ticks, the web's `MessageTicks` in Ionicons: one stroke while a
 * message is only sent, the double check once it landed, and the accent purple
 * once it has been read. Only ever drawn on your own latest message.
 */
function DeliveryTicks({ deliveredAt, readAt }: { deliveredAt: string | null; readAt: string | null }) {
  if (readAt) return <Ionicons name="checkmark-done" size={15} color={COLORS.purple} />;
  if (deliveredAt) return <Ionicons name="checkmark-done" size={15} color={COLORS.subtle} />;
  return <Ionicons name="checkmark" size={15} color={COLORS.subtle} />;
}

/** One row's data, threaded through from the screen's lists. */
type RowProps = {
  conversation: ConversationRow;
  myId: string;
  preview?: DirectMessage;
  unreadCount: number;
  forcedUnread: boolean;
  locked: boolean;
  pinned: boolean;
  verified: boolean;
  online: boolean;
  held: boolean;
  index: number;
  onPress: () => void;
  onLongPress: (anchor: MenuAnchor) => void;
};

/* One set of measures for the page, straight off the reference:
   `.chat-row` is `px-4 py-3`, its face 48, the strip's faces 56 in 80pt
   items, the strip panel itself `--radius-2xl` (24). */
const makeStyles = () =>
  StyleSheet.create({
    /* ── pinned chrome ──────────────────────────────────────────── */
    header: {
      paddingHorizontal: PAGE_INSET,
      paddingBottom: 12,
      borderBottomWidth: 1,
      borderBottomColor: GLASS.border,
      backgroundColor: GLASS.header.bg,
      overflow: "hidden",
    },
    heading: { flexDirection: "row", alignItems: "center", gap: 12 },
    /* The web's 44pt rounded-square well: accent purple at 13% fill, 24%
       hairline, radius 14. */
    headingWell: {
      width: 44,
      height: 44,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: COLORS.cyanSoft,
      borderWidth: 1,
      borderColor: GLASS.borderStrong,
      overflow: "hidden",
    },
    wellSheen: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: GLASS.buttonSecondary.bg,
    },
    headingText: { flex: 1, gap: 1 },
    title: { color: COLORS.text, fontSize: 22, fontWeight: "900", letterSpacing: -0.3 },
    subtitle: { color: COLORS.muted, fontSize: 12.5, fontWeight: "600" },
    searchWrap: { marginTop: 12 },

    /* ── the list ───────────────────────────────────────────────── */
    listFrame: { flex: 1, width: "100%" },
    list: { paddingTop: 12, width: "100%", alignItems: "stretch" },
    skeletonWrap: { gap: 18, paddingTop: 6, paddingHorizontal: PAGE_INSET },
    skeletonRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    skeletonText: { flex: 1, gap: 8 },
    emptyWrap: { paddingTop: 8, paddingHorizontal: PAGE_INSET },

    /* ── compact long-press menu ────────────────────────────────── */
    menuRoot: { flex: 1 },
    menuScrim: { backgroundColor: "rgba(0,0,0,0.3)" },
    menuCard: {
      position: "absolute",
      borderRadius: 20,
      borderWidth: 1,
      paddingVertical: 8,
      paddingHorizontal: 6,
      overflow: "hidden",
      shadowColor: "#000000",
      shadowOpacity: 0.44,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 12 },
      elevation: 18,
    },
    menuBlur: { ...StyleSheet.absoluteFillObject },
    menuWash: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: GLASS.tint === "dark" ? "rgba(255,255,255,0.025)" : "rgba(255,255,255,0.24)",
    },
    menuOption: {
      minHeight: 52,
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 14,
    },
    menuDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: GLASS.border,
      marginVertical: 8,
      marginHorizontal: 12,
    },
    menuOptionPressed: { backgroundColor: GLASS.buttonSecondary.bg },
    menuOptionLabel: { flex: 1, color: COLORS.text, fontSize: 15, fontWeight: "600" },
    menuOptionLabelDanger: { color: COLORS.danger },

    /* ── friends strip (`#4a3fa8 → #2f5fc0` panel) ──────────────── */
    strip: {
      borderRadius: 24,
      borderWidth: 1,
      borderColor: "rgba(139,145,255,0.35)",
      overflow: "hidden",
      backgroundColor: "#4A3FA8",
      paddingVertical: 14,
      marginHorizontal: PAGE_INSET,
      marginBottom: 4,
    },
    stripHead: {
      flexDirection: "row",
      alignItems: "baseline",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      marginBottom: 12,
    },
    stripTitle: {
      color: "#FFFFFF",
      fontSize: 15,
      fontWeight: "800",
    },
    stripCount: {
      color: "rgba(255,255,255,0.75)",
      fontSize: 11.5,
      fontWeight: "700",
    },
    stripRail: {
      flexDirection: "row",
      flexWrap: "nowrap",
      alignItems: "flex-start",
      gap: 14,
      paddingHorizontal: 16,
      paddingVertical: 2,
    },
    stripEmpty: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.1)",
      backgroundColor: "rgba(255,255,255,0.04)",
      marginHorizontal: 16,
      paddingVertical: 18,
      alignItems: "center",
    },
    stripEmptyText: { color: "rgba(255,255,255,0.65)", fontSize: 12.5, fontWeight: "600" },

    /* one face in the rail */
    friendChip: { width: STRIP_ITEM, alignItems: "center", gap: 6 },
    friendChipPressed: { opacity: 0.7, transform: [{ scale: 0.96 }] },
    friendAvatar: { position: "relative" },
    /* 16pt presence ring at the face's bottom-right, border punched in the
       panel gradient's own colour. */
    friendDot: {
      position: "absolute",
      right: 1,
      bottom: 2,
      width: 16,
      height: 16,
      borderRadius: 8,
      borderWidth: 2.5,
      borderColor: "#3F52B4",
    },
    dotOnline: { backgroundColor: COLORS.success },
    dotOffline: { backgroundColor: "rgba(255,255,255,0.55)" },
    friendName: {
      color: "#FFFFFF",
      fontSize: 11,
      fontWeight: "700",
    },

    /* ── chat rows (the web's `.chat-row`, no card) ─────────────── */
    rowSlot: { width: "100%", alignSelf: "stretch" },
    row: {
      width: "100%",
      minHeight: 72,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: PAGE_INSET,
      paddingVertical: 12,
    },
    rowPressed: { backgroundColor: GLASS.buttonSecondary.bg },
    rowHeld: { backgroundColor: GLASS.buttonSecondary.bg },
    rowAvatar: { width: ROW_AVATAR, height: ROW_AVATAR, flexShrink: 0, position: "relative" },
    /* 14pt presence ring, border punched in the page background. */
    rowDot: {
      position: "absolute",
      right: 0,
      bottom: 1,
      width: 14,
      height: 14,
      borderRadius: 7,
      borderWidth: 2,
      borderColor: COLORS.background,
    },
    dotOnlineSmall: { backgroundColor: COLORS.success },
    dotOfflineSmall: { backgroundColor: COLORS.subtle },
    rowText: { flex: 1, minWidth: 0, gap: 3 },
    rowTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, minWidth: 0 },
    rowNameWrap: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 5 },
    rowName: { color: COLORS.text, fontSize: 15, fontWeight: "800", flexShrink: 1 },
    rowNameRead: { color: COLORS.textSoft, fontWeight: "600" },
    rowWhen: {
      color: COLORS.subtle,
      fontSize: 11,
      fontWeight: "600",
      flexShrink: 0,
      minWidth: 52,
      textAlign: "right",
    },
    rowWhenUnread: { color: COLORS.success, fontWeight: "800" },
    rowBottom: { flexDirection: "row", alignItems: "center", gap: 6 },
    rowPreview: { color: COLORS.muted, fontSize: 13, fontWeight: "500", flex: 1 },
    rowPreviewUnread: { color: COLORS.textSoft, fontWeight: "600" },
    rowPreviewLocked: { color: COLORS.purple, fontWeight: "700" },
    /* The glass unread pill — the one piece of chrome a row keeps. */
    unreadPill: {
      minWidth: 20,
      height: 20,
      paddingHorizontal: 6,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
    },
    unreadText: { color: COLORS.contrast, fontSize: 10.5, fontWeight: "900" },
    unreadDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: COLORS.contrast },
  });




