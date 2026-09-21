import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming, FadeInDown } from "react-native-reanimated";

import { ConfirmSheet } from "@/components/Sheet";
import { EmptyState, Screen } from "@/components/Screen";
import { Shimmer } from "@/components/ui/Shimmer";
import { refreshBadges } from "@/lib/badges";
import { fetchNotifications, markAllNotificationsRead, markNotificationRead, notificationVisual } from "@/lib/notifications";
import { timeAgo } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { COLORS, RADIUS, TAB_BAR_SPACE, useStyles, GRADIENT_COLORS, GLASS } from "@/lib/theme";
import { supabase } from "@/lib/supabase";
import type { NotificationRow, Whisper, WhisperHint } from "@/lib/types";
import { fetchHintUnlocks, fetchHints, markAllWhispersRead, unlockHint, deleteWhispers } from "@/lib/whispers";
import { HINT_UNLOCK_COST } from "@/lib/coins";
import { Avatar } from "@/components/Avatar";

/**
 * WHISPER NATIVE 3.0 — Notifications Premium Rebuild
 */

type Tab = "whispers" | "alerts";

export default function Notifications() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { userId } = useSession();
  const { showToast } = useToast();

  const [tab, setTab] = useState<Tab>("whispers");
  const [whispers, setWhispers] = useState<Whisper[]>([]);
  const [alerts, setAlerts] = useState<NotificationRow[]>([]);
  const [hintUnlocks, setHintUnlocks] = useState<Set<string>>(new Set());
  const [hints, setHints] = useState<WhisperHint[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Whisper | null>(null);
  const [unlockingId, setUnlockingId] = useState<string | null>(null);

  const indicator = useSharedValue(0);
  useEffect(() => { indicator.value = withTiming(tab === "whispers" ? 0 : 1, { duration: 250, easing: Easing.bezier(0.4, 0, 0.2, 1) }); }, [tab]);
  const indicatorStyle = useAnimatedStyle(() => ({ transform: [{ translateX: indicator.value * 150 }] }));

  const load = useCallback(async () => {
    if (!userId) return;
    const { data, error } = await supabase.from("messages").select("id,message,image_url,created_at,is_read").eq("recipient_id", userId).order("created_at", { ascending: false });
    if (!error) setWhispers((data as Whisper[]) ?? []);
    const [unlocks, alertRows] = await Promise.all([fetchHintUnlocks(userId), fetchNotifications(userId)]);
    setHintUnlocks(new Set(unlocks));
    setAlerts(alertRows);
    if (unlocks.length > 0) { const rows = await fetchHints(unlocks); setHints(rows); }
    setLoading(false);
    setRefreshing(false);
  }, [userId]);

  useEffect(() => { void load(); }, [load]);
  useFocusEffect(useCallback(() => { if (userId) { void refreshBadges(userId); } }, [userId]));

  const revealHint = useCallback(async (messageId: string) => {
    if (!userId || unlockingId) return;
    vibrate("tap");
    setUnlockingId(messageId);
    try {
      if (!hintUnlocks.has(messageId)) {
        await unlockHint(messageId); // spends HINT_UNLOCK_COST via RPC
        setHintUnlocks((cur) => new Set(cur).add(messageId));
        showToast(`Hint unlocked · ${HINT_UNLOCK_COST} coins`, { variant: "success" });
      }
      const rows = await fetchHints([messageId]);
      if (rows.length > 0) setHints((cur) => [...cur.filter((h) => h.message_id !== messageId), ...rows]);
    } catch (err: any) {
      showToast(err?.message ?? "Couldn't unlock the hint.", { variant: "error" });
    } finally {
      setUnlockingId(null);
    }
  }, [hintUnlocks, unlockingId, showToast, userId]);

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    const whisper = deleteTarget;
    setDeleteTarget(null);
    setWhispers((cur) => cur.filter((w) => w.id !== whisper.id));
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error("Not signed in.");
      const res = await deleteWhispers([whisper.id], token);
      if (!res.ok) throw new Error(res.error ?? "Couldn't delete that whisper.");
      if (userId) void refreshBadges(userId);
      showToast("Whisper deleted", { variant: "subtle" });
    } catch (err: any) {
      setWhispers((cur) => [whisper, ...cur].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)));
      showToast(err?.message ?? "Couldn't delete that whisper.", { variant: "error" });
    }
  }, [deleteTarget, showToast, userId]);

  const readAll = async () => {
    if (!userId) return;
    vibrate("tap");
    try { await Promise.all([markAllNotificationsRead(userId), markAllWhispersRead(whispers.filter((r) => !r.is_read).map((r) => r.id))]); } catch {}
    setAlerts((cur) => cur.map((r) => ({ ...r, is_read: true })));
    setWhispers((cur) => cur.map((r) => ({ ...r, is_read: true })));
    void refreshBadges(userId);
    showToast("All caught up!", { variant: "subtle" });
  };

  const unreadWhispersCount = whispers.filter((r) => !r.is_read).length;
  const unreadAlertsCount = alerts.filter((r) => !r.is_read).length;

  return (
    <Screen padded={false} edges={["left", "right"]}>
      <BlurView intensity={80} tint="dark" experimentalBlurMethod={BLUR_METHOD} style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <View style={styles.headerTop}>
          <Text style={styles.title}>Notifications</Text>
          <View style={styles.headerRight}>
             <Avatar size={36} />
             <Pressable onPress={readAll} style={({ pressed }) => [styles.readAll, pressed && { opacity: 0.8 }]}>
               <LinearGradient colors={GRADIENT_COLORS} style={StyleSheet.absoluteFill} />
               <Text style={styles.readAllText}>Read all</Text>
             </Pressable>
          </View>
        </View>

        <View style={styles.tabsContainer}>
          <View style={styles.tabsBackground}>
            <Animated.View style={[styles.tabIndicator, indicatorStyle]}>
              <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
            </Animated.View>
            <Pressable onPress={() => setTab("whispers")} style={styles.tab}>
              <Text style={[styles.tabText, tab === "whispers" && styles.tabTextActive]}>Whispers {unreadWhispersCount > 0 ? `· ${unreadWhispersCount}` : ""}</Text>
            </Pressable>
            <Pressable onPress={() => setTab("alerts")} style={styles.tab}>
              <Text style={[styles.tabText, tab === "alerts" && styles.tabTextActive]}>Alerts {unreadAlertsCount > 0 ? `· ${unreadAlertsCount}` : ""}</Text>
            </Pressable>
          </View>
        </View>
      </BlurView>

      <FlatList
        data={tab === "whispers" ? (whispers as any[]) : (alerts as any[])}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.list, { paddingBottom: TAB_BAR_SPACE + 40 }]}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={COLORS.cyan} onRefresh={() => { setRefreshing(true); void load(); }} />}
        renderItem={({ item, index }) => (
          <Animated.View entering={FadeInDown.delay(index * 40).springify()}>
            {tab === "whispers" ? (
              <WhisperCardItem
                whisper={item}
                hint={hints.find((h) => h.message_id === item.id)}
                unlocked={hintUnlocks.has(item.id)}
                onDelete={() => setDeleteTarget(item)}
                onUnlock={() => void revealHint(item.id)}
                unlocking={unlockingId === item.id}
              />
            ) : (
              <AlertCardItem row={item} onPress={() => {}} />
            )}
          </Animated.View>
        )}
        ListEmptyComponent={
          loading ? (
            <View style={{ padding: 16, gap: 12 }}>
              <Shimmer height={100} borderRadius={20} />
              <Shimmer height={100} borderRadius={20} />
              <Shimmer height={100} borderRadius={20} />
              <Shimmer height={100} borderRadius={20} />
            </View>
          ) : (
            <EmptyState icon="notifications-outline" title={tab === "whispers" ? "No whispers yet" : "No alerts yet"} />
          )
        }
      />

      <ConfirmSheet visible={Boolean(deleteTarget)} title="Delete whisper?" onConfirm={() => void confirmDelete()} onCancel={() => setDeleteTarget(null)} />
    </Screen>
  );
}

function WhisperCardItem({ whisper, hint, unlocked, onDelete, onUnlock, unlocking }: any) {
  const styles = useStyles(makeStyles);
  return (
    <BlurView intensity={70} tint="dark" experimentalBlurMethod={BLUR_METHOD} style={[styles.card, !whisper.is_read && styles.cardUnread]}>
      <View style={styles.cardInner}>
        <View style={styles.anonAvatar}>
          <Ionicons name="help-circle" size={24} color="rgba(255,255,255,0.4)" />
        </View>
        <View style={styles.cardContent}>
          <View style={styles.cardTop}>
             <Text style={styles.cardLabel}>New Message!</Text>
             <Text style={styles.cardTime}>{timeAgo(whisper.created_at)}</Text>
          </View>
          <Text style={styles.cardBody} numberOfLines={2}>{whisper.message}</Text>
          <View style={styles.cardActions}>
             <Pressable
               style={styles.hintButton}
               disabled={unlocked || unlocking}
               onPress={onUnlock}
             >
               <LinearGradient colors={GRADIENT_COLORS} style={StyleSheet.absoluteFill} />
               <Ionicons name="bulb-outline" size={14} color="#FFFFFF" />
               <Text style={styles.hintText}>
                 {unlocked ? "Hint unlocked" : unlocking ? "Unlocking…" : `Hint · ${HINT_UNLOCK_COST} coins`}
               </Text>
             </Pressable>
          </View>
          {unlocked && hint ? (
            <View style={styles.hintReveal}>
              <View style={styles.hintRow}>
                <Ionicons name="location-outline" size={13} color={COLORS.cyan} />
                <Text style={styles.hintValue}>{[hint.sender_city, hint.sender_state, hint.sender_country].filter(Boolean).join(", ") || "Location withheld"}</Text>
              </View>
              <View style={styles.hintRow}>
                <Ionicons name="phone-portrait-outline" size={13} color={COLORS.cyan} />
                <Text style={styles.hintValue}>{hint.sender_device ?? "Device unknown"}</Text>
              </View>
              <View style={styles.hintRow}>
                <Ionicons name="time-outline" size={13} color={COLORS.cyan} />
                <Text style={styles.hintValue}>{hint.sent_at ? `Sent ${timeAgo(hint.sent_at)}` : "Time unknown"}</Text>
              </View>
            </View>
          ) : null}
        </View>
        {!whisper.is_read && <View style={styles.unreadDot} />}
        <Pressable onPress={onDelete} style={styles.deleteButton}><Ionicons name="trash-outline" size={18} color="rgba(255,255,255,0.3)" /></Pressable>
      </View>
    </BlurView>
  );
}

function AlertCardItem({ row, onPress }: any) {
  const styles = useStyles(makeStyles);
  const visual = notificationVisual(row.type);
  return (
    <Pressable onPress={onPress}>
      <BlurView intensity={70} tint="dark" experimentalBlurMethod={BLUR_METHOD} style={[styles.card, !row.is_read && styles.cardUnread]}>
        <View style={styles.cardInner}>
          <View style={[styles.alertIcon, { backgroundColor: `${visual.accent}22` }]}>
            <Ionicons name={visual.icon as any} size={20} color={visual.accent} />
          </View>
          <View style={styles.cardContent}>
            <Text style={styles.alertTitle}>{row.title}</Text>
            <Text style={styles.alertBody} numberOfLines={1}>{row.body}</Text>
            <Text style={styles.alertWhen}>{timeAgo(row.created_at)}</Text>
          </View>
          {!row.is_read && <View style={styles.unreadDot} />}
        </View>
      </BlurView>
    </Pressable>
  );
}

const makeStyles = () => StyleSheet.create({
  header: { paddingHorizontal: 16, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  headerTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 12 },
  title: { color: COLORS.text, fontSize: 28, fontWeight: "900" },
  readAll: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, overflow: "hidden" },
  readAllText: { color: COLORS.contrast, fontSize: 13, fontWeight: "800" },
  tabsContainer: { marginTop: 16 },
  tabsBackground: { flexDirection: "row", backgroundColor: GLASS.input.bg, borderRadius: 16, padding: 4, position: "relative" },
  tabIndicator: { position: "absolute", top: 4, bottom: 4, left: 4, width: 150, borderRadius: 12, overflow: "hidden" },
  tab: { flex: 1, alignItems: "center", paddingVertical: 10 },
  tabText: { color: COLORS.muted, fontSize: 14, fontWeight: "700" },
  tabTextActive: { color: COLORS.text },
  list: { padding: 16 },
  card: { borderRadius: 20, overflow: "hidden", borderWidth: 1, borderColor: GLASS.card.border, backgroundColor: GLASS.card.bg, marginBottom: 12 },
  cardUnread: { borderColor: COLORS.cyan },
  cardInner: { flexDirection: "row", padding: 16, gap: 14 },
  anonAvatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: GLASS.input.bg, alignItems: "center", justifyContent: "center" },
  cardContent: { flex: 1, gap: 4 },
  cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardLabel: { color: COLORS.text, fontSize: 16, fontWeight: "800" },
  cardTime: { color: COLORS.muted, fontSize: 12 },
  cardBody: { color: COLORS.textSoft, fontSize: 14, lineHeight: 20 },
  cardActions: { flexDirection: "row", gap: 10, marginTop: 10 },
  hintButton: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, overflow: "hidden", opacity: 1 },
  hintText: { color: COLORS.contrast, fontSize: 13, fontWeight: "800" },
  hintReveal: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.08)", gap: 6 },
  hintRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  hintValue: { color: "rgba(255,255,255,0.75)", fontSize: 12, fontWeight: "600", flex: 1 },
  unreadDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: COLORS.cyan, position: "absolute", top: 16, right: 16 },
  deleteButton: { alignSelf: "flex-start", marginTop: -4, marginRight: -4 },
  alertIcon: { width: 44, height: 44, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  alertTitle: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
  alertBody: { color: COLORS.muted, fontSize: 13, marginTop: 2 },
  alertWhen: { color: COLORS.subtle, fontSize: 11, marginTop: 6 },
});
