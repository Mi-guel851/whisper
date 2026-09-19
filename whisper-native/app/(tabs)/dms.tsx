import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { FadeInDown, useSharedValue, useAnimatedStyle, withSpring } from "react-native-reanimated";

import { Avatar } from "@/components/Avatar";
import { SearchField } from "@/components/Input";
import { EmptyState, Screen } from "@/components/Screen";
import { Shimmer } from "@/components/ui/Shimmer";
import { refreshBadges } from "@/lib/badges";
import { UNLOCK_CHAT_COST } from "@/lib/coins";
import { fetchConversations, fetchPreviews, fetchUnreadCounts, otherParticipant } from "@/lib/dms";
import { chatListTime } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { useAnonName } from "@/lib/identity";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { COLORS, RADIUS, TAB_BAR_SPACE, useStyles, GRADIENT_COLORS, GLASS } from "@/lib/theme";
import { supabase } from "@/lib/supabase";
import { presenceManager } from "@/lib/presence";
import type { ConversationRow, DirectMessage } from "@/lib/types";

/**
 * WHISPER NATIVE 3.0 — Inbox Premium Rebuild
 */

export default function Dms() {
  const [onlineIds, setOnlineIds] = useState<Set<string>>(new Set());
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { userId } = useSession();
  const { showToast } = useToast();

  const [rows, setRows] = useState<ConversationRow[]>([]);
  const [previews, setPreviews] = useState<Record<string, DirectMessage>>({});
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [locked, setLocked] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      const conversations = await fetchConversations(userId);
      setRows(conversations);
      const ids = conversations.map((row) => row.id);
      const [previewMap, unreadMap] = await Promise.all([fetchPreviews(ids), fetchUnreadCounts(ids, userId)]);
      setPreviews(previewMap);
      setUnread(unreadMap);

      const [{ data: unlocks }, { data: friendships }] = await Promise.all([
        supabase.from("chat_unlocks").select("conversation_id").eq("user_id", userId),
        supabase.from("friends").select("friend_id").eq("user_id", userId),
      ]);
      const unlockedIds = new Set((unlocks ?? []).map((row) => (row as any).conversation_id));
      const friendIds = new Set((friendships ?? []).map((row) => (row as any).friend_id));
      const gated = new Set<string>();
      for (const conversation of conversations) {
        const other = otherParticipant(conversation, userId);
        if (!other || unlockedIds.has(conversation.id) || friendIds.has(other)) continue;
        gated.add(conversation.id);
      }
      setLocked(gated);
    } catch (error) {
      showToast("Couldn't load conversations.", { variant: "error" });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [showToast, userId]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!userId) { setOnlineIds(new Set()); return; }
    const unsubscribe = presenceManager.subscribe((users) => { setOnlineIds(new Set(users.map((user) => user.id))); });
    void presenceManager.connect(userId);
    return unsubscribe;
  }, [userId]);

  useFocusEffect(useCallback(() => { if (userId) { void load(); void refreshBadges(userId); } }, [userId]));

  const filtered = search.trim()
    ? rows.filter((row) => {
        const other = userId ? otherParticipant(row, userId) : null;
        const preview = previews[row.id];
        const haystack = `${other ?? ""} ${preview?.content ?? ""}`.toLowerCase();
        return haystack.includes(search.trim().toLowerCase());
      })
    : rows;

  return (
    <Screen padded={false} edges={["left", "right"]}>
      <BlurView intensity={80} tint="dark" style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <View style={styles.headerTop}>
          <Text style={styles.title}>Inbox</Text>
          <Pressable onPress={() => router.push("/(tabs)/notifications")} style={({ pressed }) => [styles.whispersButton, pressed && { opacity: 0.8 }]}>
            <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
            <Ionicons name="mail" size={14} color="#FFFFFF" />
            <Text style={styles.whispersText}>Whispers</Text>
          </Pressable>
        </View>

        <View style={styles.searchContainer}>
          <BlurView intensity={50} tint="dark" style={styles.searchBlur}>
            <Ionicons name="search" size={18} color="rgba(255,255,255,0.4)" style={styles.searchIcon} />
            <SearchField value={search} onChangeText={setSearch} placeholder="Search chats..." style={styles.searchInput} />
          </BlurView>
        </View>
      </BlurView>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.list, { paddingBottom: TAB_BAR_SPACE + 40 }]}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={COLORS.cyan} onRefresh={() => { setRefreshing(true); void load(); }} />}
        renderItem={({ item, index }) => (
          <Animated.View entering={FadeInDown.delay(index * 40).springify()}>
            <ConversationRowItem
              conversation={item}
              myId={userId ?? ""}
              preview={previews[item.id]}
              unreadCount={unread[item.id] ?? 0}
              locked={locked.has(item.id)}
              online={userId ? onlineIds.has(otherParticipant(item, userId) ?? "") : false}
              onPress={() => {
                vibrate("tap");
                const other = userId ? otherParticipant(item, userId) : null;
                router.push({ pathname: "/conversation", params: { conversationId: item.id, ...(other ? { otherId: other } : {}) } });
              }}
            />
          </Animated.View>
        )}
        ListEmptyComponent={
          loading ? (
            <View style={{ padding: 16, gap: 12 }}>
              <Shimmer height={78} borderRadius={20} />
              <Shimmer height={78} borderRadius={20} />
              <Shimmer height={78} borderRadius={20} />
              <Shimmer height={78} borderRadius={20} />
            </View>
          ) : (
            <EmptyState icon="chatbubbles-outline" title="No conversations yet" />
          )
        }
      />
    </Screen>
  );
}

function ConversationRowItem({ conversation, myId, preview, unreadCount, locked, online, onPress }: any) {
  const styles = useStyles(makeStyles);
  const other = otherParticipant(conversation, myId) ?? "";
  const name = useAnonName(other);
  const body = preview?.content?.trim() ? preview.content : preview?.audio_path ? "Voice note" : preview?.image_path ? "Photo" : "No messages yet";
  const mine = preview?.sender_id === myId;
  const when = conversation.last_message_at ?? conversation.latest_message_at ?? null;

  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Pressable
      onPress={onPress}
      style={styles.rowPressable}
      onPressIn={() => { scale.value = withSpring(0.95, { damping: 15, stiffness: 200 }); }}
      onPressOut={() => { scale.value = withSpring(1, { damping: 15, stiffness: 200 }); }}
    >
      <Animated.View style={animatedStyle}>
        <BlurView intensity={70} tint="dark" style={[styles.row, unreadCount > 0 && styles.rowUnread]}>
          <View style={styles.rowInner}>
          <View>
            <Avatar authorId={other} size={54} />
            {online && <View style={styles.onlineDot} />}
          </View>

          <View style={styles.rowText}>
            <View style={styles.rowTop}>
              <Text style={styles.rowName} numberOfLines={1}>{name}</Text>
              {when && <Text style={styles.rowWhen}>{chatListTime(when)}</Text>}
            </View>

            {locked ? (
              <View style={styles.lockedRow}>
                <Ionicons name="lock-closed" size={14} color={COLORS.purple} />
                <Text style={styles.lockedText}>Unlock for {UNLOCK_CHAT_COST} coins</Text>
              </View>
            ) : (
              <View style={styles.previewRow}>
                {mine && <Text style={styles.minePrefix}>You: </Text>}
                <Text style={[styles.rowPreview, unreadCount > 0 && styles.rowPreviewUnread]} numberOfLines={1}>{body}</Text>
              </View>
            )}
          </View>

          {unreadCount > 0 && (
            <LinearGradient colors={GRADIENT_COLORS} style={styles.unreadPill}>
              <Text style={styles.unreadText}>{unreadCount > 99 ? "99+" : unreadCount}</Text>
            </LinearGradient>
          )}
        </View>
      </BlurView>
    </Animated.View>
  </Pressable>
);
}

const makeStyles = () => StyleSheet.create({
  header: { paddingHorizontal: 16, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  headerTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { color: COLORS.text, fontSize: 28, fontWeight: "900", letterSpacing: -0.5 },
  whispersButton: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, overflow: "hidden" },
  whispersText: { color: COLORS.contrast, fontSize: 13, fontWeight: "800" },
  searchContainer: { marginTop: 16 },
  searchBlur: { flexDirection: "row", alignItems: "center", borderRadius: 16, overflow: "hidden", backgroundColor: GLASS.input.bg, paddingLeft: 12 },
  searchIcon: { marginRight: -4 },
  searchInput: { flex: 1, backgroundColor: "transparent" },
  list: { padding: 16 },
  rowPressable: { marginBottom: 12 },
  row: { borderRadius: 20, overflow: "hidden", borderWidth: 1, borderColor: GLASS.card.border, backgroundColor: GLASS.card.bg },
  rowUnread: { borderColor: COLORS.cyan },
  rowInner: { flexDirection: "row", alignItems: "center", gap: 14, padding: 14 },
  rowText: { flex: 1, gap: 4 },
  rowTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowName: { color: COLORS.text, fontSize: 16, fontWeight: "800" },
  rowWhen: { color: COLORS.muted, fontSize: 12, fontWeight: "600" },
  previewRow: { flexDirection: "row", alignItems: "center" },
  minePrefix: { color: COLORS.subtle, fontSize: 14 },
  rowPreview: { color: COLORS.muted, fontSize: 14 },
  rowPreviewUnread: { color: COLORS.text, fontWeight: "700" },
  lockedRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  lockedText: { color: COLORS.purple, fontSize: 13, fontWeight: "700" },
  onlineDot: { position: "absolute", right: 2, bottom: 2, width: 14, height: 14, borderRadius: 7, backgroundColor: COLORS.success, borderWidth: 3, borderColor: COLORS.background },
  unreadPill: { minWidth: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
  unreadText: { color: COLORS.contrast, fontSize: 11, fontWeight: "900" },
});
