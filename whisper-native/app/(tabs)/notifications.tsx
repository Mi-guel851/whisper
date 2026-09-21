import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { Image } from "expo-image";
import { router, useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, Share, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { FadeInDown } from "react-native-reanimated";

import { IconButton } from "@/components/GradientButton";
import { GhostMark } from "@/components/Logo";
import { WhispersAi } from "@/components/WhispersAi";
import { ConfirmSheet, Sheet } from "@/components/Sheet";
import { EmptyState, ErrorState, Screen } from "@/components/Screen";
import { Shimmer } from "@/components/ui/Shimmer";
import { BLUR_METHOD } from "@/lib/blur";
import { refreshBadges } from "@/lib/badges";
import {
  fetchNotifications,
  markNotificationRead,
  notificationTarget,
  notificationVisual,
  type NotificationTarget,
} from "@/lib/notifications";
import { HINT_UNLOCK_COST } from "@/lib/coins";
import { GRADIENT_COLORS, GLASS, COLORS, RADIUS, TAB_BAR_SPACE, useStyles } from "@/lib/theme";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { vibrate } from "@/lib/haptics";
import { fetchHintUnlocks, fetchHints, unlockHint, deleteWhispers } from "@/lib/whispers";
import type { NotificationRow, Whisper, WhisperHint } from "@/lib/types";

/**
 * Native port of the web app's Activity / Notifications page.
 *
 * The screenshot's hierarchy is deliberately kept intact:
 * back control → Ghost Activity heading → long-press selection hint →
 * anonymous message cards → floating Whispers AI launcher → native dock.
 * Alerts remain available above the whispers when the server has any, but the
 * page does not replace the web layout with a separate Whispers/Alerts tab bar.
 */

const LONG_PRESS_MS = 420;

type Viewer = Whisper | null;

export default function Notifications() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { userId } = useSession();
  const { showToast } = useToast();

  const [whispers, setWhispers] = useState<Whisper[]>([]);
  const [alerts, setAlerts] = useState<NotificationRow[]>([]);
  const [hintUnlocks, setHintUnlocks] = useState<Set<string>>(new Set());
  const [hints, setHints] = useState<WhisperHint[]>([]);
  const [expandedHintId, setExpandedHintId] = useState<string | null>(null);
  const [unlockingHintId, setUnlockingHintId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<Whisper[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [viewer, setViewer] = useState<Viewer>(null);

  const load = useCallback(async () => {
    if (!userId) {
      setLoading(false);
      return;
    }

    setLoadError(null);
    try {
      const [messagesResult, alertRows, unlockIds] = await Promise.all([
        supabase
          .from("messages")
          .select("id,message,image_url,created_at,is_read")
          .eq("recipient_id", userId)
          .order("created_at", { ascending: false }),
        fetchNotifications(userId).catch(() => []),
        fetchHintUnlocks(userId),
      ]);

      if (messagesResult.error) throw messagesResult.error;
      const nextWhispers = (messagesResult.data as Whisper[] | null) ?? [];
      setWhispers(nextWhispers);
      setAlerts(alertRows);
      setHintUnlocks(new Set(unlockIds));
      setHints(unlockIds.length > 0 ? await fetchHints(unlockIds) : []);
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "Couldn't load your whispers.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!userId) return;
    const channel = supabase
      .channel(`activity-whispers-${userId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `recipient_id=eq.${userId}`,
        },
        (payload) => {
          const incoming = payload.new as Whisper;
          setWhispers((current) => (current.some((item) => item.id === incoming.id) ? current : [incoming, ...current]));
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      if (userId) void refreshBadges(userId);
    }, [userId])
  );

  const allSelected = whispers.length > 0 && selectedIds.size === whispers.length;

  const exitSelection = () => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  };

  const toggleSelected = (id: string) => {
    vibrate("tap");
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openWhisper = async (whisper: Whisper) => {
    if (selectionMode) {
      toggleSelected(whisper.id);
      return;
    }

    setViewer(whisper);
    if (whisper.is_read || !userId) return;

    setWhispers((current) => current.map((item) => (item.id === whisper.id ? { ...item, is_read: true } : item)));
    const { error } = await supabase
      .from("messages")
      .update({ is_read: true })
      .eq("id", whisper.id)
      .eq("recipient_id", userId);
    if (error) {
      setWhispers((current) => current.map((item) => (item.id === whisper.id ? { ...item, is_read: false } : item)));
      return;
    }
    void refreshBadges(userId);
  };

  const openAlert = async (row: NotificationRow) => {
    if (!row.is_read) {
      setAlerts((current) => current.map((item) => (item.id === row.id ? { ...item, is_read: true } : item)));
      void markNotificationRead(row.id).catch(() => {});
    }

    const target = notificationTarget(row);
    navigateNotificationTarget(target);
  };

  const navigateNotificationTarget = (target: NotificationTarget) => {
    switch (target.kind) {
      case "chat":
        router.push({ pathname: "/conversation", params: { conversationId: target.conversationId } });
        break;
      case "feed":
        if (target.postId) router.push({ pathname: "/whisper-detail", params: { postId: target.postId } });
        else router.push("/(tabs)/feed");
        break;
      case "friends":
        router.push({ pathname: "/friends", params: { tab: "friends" } });
        break;
      case "coins":
        router.push("/coins");
        break;
      case "whispers":
        break;
      case "none":
        break;
    }
  };

  const unlockHintFor = async (messageId: string) => {
    if (unlockingHintId) return;
    setUnlockingHintId(messageId);
    try {
      if (!hintUnlocks.has(messageId)) {
        await unlockHint(messageId);
        setHintUnlocks((current) => new Set(current).add(messageId));
        showToast(`Hint unlocked · ${HINT_UNLOCK_COST} coins`, { variant: "success" });
      }
      const rows = await fetchHints([messageId]);
      setHints((current) => [...current.filter((hint) => hint.message_id !== messageId), ...rows]);
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : "Couldn't unlock the hint.", { variant: "error" });
    } finally {
      setUnlockingHintId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || !userId) return;
    setDeleting(true);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("Not signed in.");
      const result = await deleteWhispers(deleteTarget.map((item) => item.id), token);
      if (!result.ok) throw new Error(result.error ?? "Couldn't delete those whispers.");
      const ids = new Set(deleteTarget.map((item) => item.id));
      setWhispers((current) => current.filter((item) => !ids.has(item.id)));
      setDeleteTarget(null);
      exitSelection();
      void refreshBadges(userId);
      showToast(deleteTarget.length > 1 ? `${deleteTarget.length} whispers deleted.` : "Whisper deleted.", { variant: "subtle" });
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : "Couldn't delete those whispers.", { variant: "error" });
    } finally {
      setDeleting(false);
    }
  };

  const selectionToolbar = selectionMode ? (
    <View style={[styles.selectionToolbar, { paddingTop: insets.top + 12 }]}>
      <IconButton icon="close" size={42} onPress={exitSelection} accessibilityLabel="Cancel selection" />
      <Text style={styles.selectionTitle}>{selectedIds.size} selected</Text>
      <Pressable
        onPress={() => setSelectedIds(allSelected ? new Set() : new Set(whispers.map((item) => item.id)))}
        style={styles.selectAllButton}
        accessibilityRole="button"
      >
        <Text style={styles.selectAllText}>{allSelected ? "Clear all" : "Select all"}</Text>
      </Pressable>
      <Pressable
        onPress={() => setDeleteTarget(whispers.filter((item) => selectedIds.has(item.id)))}
        disabled={selectedIds.size === 0 || deleting}
        style={[styles.selectionDelete, selectedIds.size === 0 && styles.disabled]}
        accessibilityRole="button"
        accessibilityLabel="Delete selected whispers"
      >
        <Ionicons name="trash-outline" size={18} color={COLORS.danger} />
      </Pressable>
    </View>
  ) : (
    <View style={[styles.heading, { paddingTop: insets.top + 12 }]}>
      <IconButton
        icon="chevron-back"
        size={48}
        onPress={() => {
          if (router.canGoBack()) router.back();
          else router.replace("/(tabs)/feed");
        }}
        accessibilityLabel="Go back"
      />
      <View style={styles.headingRow}>
        <View style={styles.headingIcon}>
          <GhostMark size={26} tintColor={COLORS.pink} />
        </View>
        <View style={styles.headingCopy}>
          <Text style={styles.title}>Activity</Text>
          {whispers.length > 0 ? (
            <Text style={styles.subtitle}>Press and hold a whisper to select several, then delete them together.</Text>
          ) : null}
        </View>
      </View>
    </View>
  );

  const header = (
    <View>
      {selectionToolbar}
      {!selectionMode && alerts.length > 0 ? <AlertList rows={alerts} onPress={(row) => void openAlert(row)} /> : null}
    </View>
  );

  return (
    <Screen padded={false} edges={["left", "right"]}>
      <FlatList
        data={whispers}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.list, { paddingBottom: TAB_BAR_SPACE + 54 }]}
        ListHeaderComponent={header}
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
        renderItem={({ item, index }) => (
          <Animated.View entering={FadeInDown.delay(Math.min(index, 8) * 40).springify()}>
            <WhisperCardItem
              whisper={item}
              hint={hints.find((hint) => hint.message_id === item.id)}
              unlocked={hintUnlocks.has(item.id)}
              expanded={expandedHintId === item.id}
              onToggleHint={() => setExpandedHintId((current) => (current === item.id ? null : item.id))}
              onUnlock={() => void unlockHintFor(item.id)}
              unlocking={unlockingHintId === item.id}
              selectionMode={selectionMode}
              selected={selectedIds.has(item.id)}
              onPress={() => void openWhisper(item)}
              onLongPress={() => {
                if (selectionMode) return;
                vibrate("select");
                setSelectionMode(true);
                setSelectedIds(new Set([item.id]));
              }}
              onDelete={() => setDeleteTarget([item])}
            />
          </Animated.View>
        )}
        ListEmptyComponent={
          loading ? (
            <View style={styles.loading}>
              {[0, 1, 2].map((item) => <Shimmer key={item} height={150} borderRadius={26} />)}
            </View>
          ) : loadError ? (
            <ErrorState title="Couldn't load your whispers" body={loadError} onRetry={() => void load()} />
          ) : (
            <EmptyState icon="notifications-outline" title="No notifications yet" body="You'll see new anonymous messages here." />
          )
        }
      />

      <WhispersAi centered bottomOffset={TAB_BAR_SPACE + 16} />

      <MessageViewer whisper={viewer} onClose={() => setViewer(null)} />

      <ConfirmSheet
        visible={Boolean(deleteTarget)}
        title={deleteTarget && deleteTarget.length > 1 ? `Delete ${deleteTarget.length} whispers?` : "Delete this whisper?"}
        message={deleteTarget && deleteTarget.length > 1 ? "This can't be undone. Every selected whisper will be permanently removed." : "This can't be undone. The whisper will be permanently removed."}
        confirmLabel="Delete"
        destructive
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </Screen>
  );
}

function WhisperCardItem({
  whisper,
  hint,
  unlocked,
  expanded,
  onToggleHint,
  onUnlock,
  unlocking,
  selectionMode,
  selected,
  onPress,
  onLongPress,
  onDelete,
}: {
  whisper: Whisper;
  hint?: WhisperHint;
  unlocked: boolean;
  expanded: boolean;
  onToggleHint: () => void;
  onUnlock: () => void;
  unlocking: boolean;
  selectionMode: boolean;
  selected: boolean;
  onPress: () => void;
  onLongPress: () => void;
  onDelete: () => void;
}) {
  const styles = useStyles(makeStyles);
  const read = whisper.is_read && !selected;

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={LONG_PRESS_MS}
      style={[styles.card, read && styles.cardRead, !read && styles.cardUnread, selected && styles.cardSelected]}
      accessibilityRole="button"
      accessibilityLabel={`${whisper.message || "Photo whisper"}. ${selectionMode ? selected ? "Selected" : "Not selected" : "Press and hold to select"}`}
    >
      <BlurView intensity={GLASS.card.intensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
      <View style={styles.cardInner}>
        {selectionMode ? (
          <View style={[styles.checkbox, selected && styles.checkboxSelected]}>
            {selected ? <Ionicons name="checkmark" size={15} color="#ffffff" /> : null}
          </View>
        ) : null}

        <View style={styles.cardTopRow}>
          <LinearGradient
            colors={read ? ["rgba(236,72,153,0.45)", "rgba(239,68,68,0.45)"] : ["#ec4899", "#ef4444"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.heartAvatar}
          >
            <Ionicons name="heart" size={23} color="#ffffff" />
            {!read ? <View style={styles.unreadDot} /> : null}
          </LinearGradient>

          <View style={styles.cardCopy}>
            <Text style={[styles.cardLabel, read && styles.readText]}>New Message!</Text>
            {whisper.message ? (
              <Text style={[styles.cardBody, read && styles.readBody]} numberOfLines={2}>{whisper.message}</Text>
            ) : whisper.image_url ? (
              <Text style={[styles.cardBody, read && styles.readBody]} numberOfLines={1}>Photo</Text>
            ) : null}
          </View>

          <Text style={[styles.cardDate, read && styles.readText]}>{formatDate(whisper.created_at)}</Text>

          {!selectionMode ? (
            <Pressable
              onPress={(event) => {
                event.stopPropagation();
                onDelete();
              }}
              onLongPress={(event) => event.stopPropagation()}
              hitSlop={8}
              style={styles.deleteButton}
              accessibilityRole="button"
              accessibilityLabel="Delete message"
            >
              <Ionicons name="trash-outline" size={17} color={read ? "rgba(255,255,255,0.24)" : "rgba(255,255,255,0.55)"} />
            </Pressable>
          ) : null}
        </View>

        {whisper.image_url ? <Image source={{ uri: whisper.image_url }} style={styles.messageImage} contentFit="cover" /> : null}

        <View style={[styles.hintArea, selectionMode && styles.hintDisabled]}>
          <Pressable
            disabled={selectionMode}
            onPress={(event) => {
              event.stopPropagation();
              onToggleHint();
            }}
            onLongPress={(event) => event.stopPropagation()}
            style={styles.hintButton}
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            accessibilityLabel="Hint"
          >
            <Ionicons name="bulb-outline" size={15} color={COLORS.warning} />
            <Text style={styles.hintText}>Hint</Text>
            <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={14} color={COLORS.violet} />
          </Pressable>

          {expanded ? (
            <View style={styles.hintPanel}>
              {hint ? (
                <HintDetails hint={hint} fallbackDate={whisper.created_at} />
              ) : (
                <View style={styles.unlockRow}>
                  <View style={styles.unlockCopy}>
                    <Text style={styles.unlockTitle}>{unlocked ? "Load unlocked hint" : `Unlock hint for ${HINT_UNLOCK_COST} coins`}</Text>
                    <Text style={styles.unlockBody}>Reveals approximate sender location, device and time.</Text>
                  </View>
                  <Pressable
                    onPress={(event) => {
                      event.stopPropagation();
                      onUnlock();
                    }}
                    disabled={unlocking}
                    style={styles.unlockButton}
                    accessibilityRole="button"
                  >
                    <LinearGradient colors={GRADIENT_COLORS} style={StyleSheet.absoluteFill} />
                    <Ionicons name={unlocking ? "hourglass-outline" : unlocked ? "refresh-outline" : "lock-closed-outline"} size={14} color="#ffffff" />
                    <Text style={styles.unlockText}>{unlocking ? "Loading" : unlocked ? "Load" : "Unlock"}</Text>
                  </Pressable>
                </View>
              )}
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

function HintDetails({ hint, fallbackDate }: { hint: WhisperHint; fallbackDate: string }) {
  const styles = useStyles(makeStyles);
  const location = [hint.sender_city, hint.sender_state, hint.sender_country].filter(Boolean).join(", ") || "Unknown";
  const sentAt = hint.sent_at ?? fallbackDate;
  const device = (hint.sender_device ?? "Unknown Device • Unknown Browser").split("•").map((part) => part.trim());
  return (
    <View style={styles.hintDetails}>
      <DetailRow label="Location" value={location} />
      <DetailRow label="Time sent" value={formatTime(sentAt)} />
      <DetailRow label="Device" value={device[0] || "Unknown device"} />
      <DetailRow label="Browser" value={device[1] || "Unknown browser"} />
    </View>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue} numberOfLines={1}>{value}</Text>
    </View>
  );
}

function AlertList({ rows, onPress }: { rows: NotificationRow[]; onPress: (row: NotificationRow) => void }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.alertSection}>
      <Text style={styles.alertHeading}>Recent alerts</Text>
      {rows.slice(0, 24).map((row) => {
        const visual = notificationVisual(row.type);
        return (
          <Pressable key={row.id} onPress={() => onPress(row)} style={styles.alertRow} accessibilityRole="button">
            <View style={[styles.alertIcon, { backgroundColor: `${visual.accent}22` }]}>
              <Ionicons name={visual.icon as keyof typeof Ionicons.glyphMap} size={16} color={visual.accent} />
            </View>
            <View style={styles.alertCopy}>
              <Text style={[styles.alertTitle, row.is_read && styles.readText]} numberOfLines={1}>{row.title}</Text>
              {row.body ? <Text style={styles.alertBody} numberOfLines={1}>{row.body}</Text> : null}
              <Text style={styles.alertWhen}>{formatWhen(row.created_at)}</Text>
            </View>
            {!row.is_read ? <View style={styles.alertUnread} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

function MessageViewer({ whisper, onClose }: { whisper: Whisper | null; onClose: () => void }) {
  if (!whisper) return null;
  return (
    <Sheet visible={Boolean(whisper)} onClose={onClose} title="New Message!" subtitle={formatDate(whisper.created_at)}>
      <View style={viewerStyles.content}>
        {whisper.message ? <Text style={viewerStyles.message}>{whisper.message}</Text> : null}
        {whisper.image_url ? <Image source={{ uri: whisper.image_url }} style={viewerStyles.image} contentFit="cover" /> : null}
        <Pressable
          onPress={() => void Share.share({ message: `${whisper.message || "Photo whisper"}\n\nSent anonymously on Whisper.` })}
          style={viewerStyles.shareButton}
          accessibilityRole="button"
        >
          <Ionicons name="share-social-outline" size={16} color={COLORS.cyan} />
          <Text style={viewerStyles.shareText}>Share</Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: "numeric" });
}

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatWhen(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const diff = Math.max(0, Date.now() - date.getTime());
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

const viewerStyles = StyleSheet.create({
  content: { gap: 16, paddingBottom: 10 },
  message: { color: COLORS.text, fontSize: 17, lineHeight: 25, fontWeight: "600" },
  image: { width: "100%", height: 240, borderRadius: RADIUS.lg, backgroundColor: GLASS.input.bg },
  shareButton: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 14, paddingVertical: 10, borderRadius: RADIUS.md, borderWidth: 1, borderColor: GLASS.buttonSecondary.border, backgroundColor: GLASS.buttonSecondary.bg },
  shareText: { color: COLORS.cyan, fontSize: 13, fontWeight: "800" },
});

const makeStyles = () =>
  StyleSheet.create({
    heading: { paddingHorizontal: 16, paddingBottom: 10, gap: 20 },
    headingRow: { flexDirection: "row", alignItems: "center", gap: 13, paddingHorizontal: 14 },
    headingIcon: { width: 56, height: 56, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(236,72,153,0.13)", borderWidth: 1, borderColor: "rgba(236,72,153,0.25)" },
    headingCopy: { flex: 1 },
    title: { color: COLORS.text, fontSize: 28, fontWeight: "900", letterSpacing: -0.5 },
    subtitle: { color: COLORS.subtle, fontSize: 12.5, lineHeight: 18, marginTop: 2 },
    selectionToolbar: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingBottom: 14 },
    selectionTitle: { flex: 1, color: COLORS.text, fontSize: 18, fontWeight: "900" },
    selectAllButton: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: RADIUS.pill, backgroundColor: GLASS.buttonSecondary.bg, borderWidth: 1, borderColor: GLASS.buttonSecondary.border },
    selectAllText: { color: COLORS.violet, fontSize: 12, fontWeight: "900" },
    selectionDelete: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(239,68,68,0.13)", borderWidth: 1, borderColor: "rgba(239,68,68,0.25)" },
    disabled: { opacity: 0.4 },
    alertSection: { marginHorizontal: 16, marginBottom: 10, gap: 7 },
    alertHeading: { color: COLORS.subtle, fontSize: 11, fontWeight: "900", letterSpacing: 1, textTransform: "uppercase", marginBottom: 1 },
    alertRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 10, paddingVertical: 9, borderRadius: RADIUS.lg, backgroundColor: GLASS.card.bg, borderWidth: 1, borderColor: GLASS.card.border },
    alertIcon: { width: 32, height: 32, borderRadius: 10, alignItems: "center", justifyContent: "center" },
    alertCopy: { flex: 1 },
    alertTitle: { color: COLORS.text, fontSize: 13, fontWeight: "700" },
    alertBody: { color: COLORS.subtle, fontSize: 11.5, marginTop: 1 },
    alertWhen: { color: COLORS.subtle, fontSize: 10, marginTop: 2 },
    alertUnread: { width: 7, height: 7, borderRadius: 4, backgroundColor: COLORS.pink },
    list: { paddingHorizontal: 16, paddingTop: 6, gap: 12 },
    loading: { gap: 12, paddingTop: 16 },
    card: { overflow: "hidden", borderRadius: 26, borderWidth: 1, borderColor: GLASS.card.border, backgroundColor: GLASS.card.bg, marginBottom: 12 },
    cardRead: { opacity: 0.72, borderColor: "transparent" },
    cardUnread: { borderColor: GLASS.card.border },
    cardSelected: { opacity: 1, borderColor: "rgba(34,197,94,0.55)", backgroundColor: "rgba(34,197,94,0.11)" },
    cardInner: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 16 },
    cardTopRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    checkbox: { width: 24, height: 24, borderRadius: 12, borderWidth: 1, borderColor: GLASS.borderStrong, alignItems: "center", justifyContent: "center" },
    checkboxSelected: { backgroundColor: COLORS.success, borderColor: COLORS.success },
    heartAvatar: { width: 50, height: 50, borderRadius: 25, alignItems: "center", justifyContent: "center", position: "relative" },
    unreadDot: { position: "absolute", top: -2, right: -2, width: 13, height: 13, borderRadius: 7, backgroundColor: COLORS.pink, borderWidth: 2, borderColor: COLORS.card },
    cardCopy: { flex: 1, minWidth: 0 },
    cardLabel: { color: COLORS.text, fontSize: 16, fontWeight: "800" },
    cardBody: { color: COLORS.textSoft, fontSize: 13.5, marginTop: 3 },
    cardDate: { color: COLORS.muted, fontSize: 12, marginLeft: 3 },
    readText: { color: COLORS.muted },
    readBody: { color: COLORS.subtle },
    deleteButton: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: GLASS.buttonSecondary.bg, borderWidth: 1, borderColor: GLASS.buttonSecondary.border },
    messageImage: { width: "100%", height: 170, borderRadius: RADIUS.lg, marginTop: 14, backgroundColor: GLASS.input.bg },
    hintArea: { marginTop: 14 },
    hintDisabled: { opacity: 0.4 },
    hintButton: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 14, paddingVertical: 9, borderRadius: RADIUS.pill, backgroundColor: GLASS.buttonSecondary.bg, borderWidth: 1, borderColor: GLASS.buttonSecondary.border },
    hintText: { color: COLORS.violet, fontSize: 13, fontWeight: "900" },
    hintPanel: { marginTop: 10, padding: 13, borderRadius: RADIUS.lg, backgroundColor: GLASS.input.bg, borderWidth: 1, borderColor: GLASS.border },
    unlockRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    unlockCopy: { flex: 1 },
    unlockTitle: { color: COLORS.text, fontSize: 13, fontWeight: "800" },
    unlockBody: { color: COLORS.subtle, fontSize: 11.5, lineHeight: 17, marginTop: 3 },
    unlockButton: { overflow: "hidden", flexDirection: "row", alignItems: "center", gap: 5, borderRadius: RADIUS.md, paddingHorizontal: 11, paddingVertical: 9 },
    unlockText: { color: "#ffffff", fontSize: 12, fontWeight: "900" },
    hintDetails: { gap: 7 },
    detailRow: { flexDirection: "row", justifyContent: "space-between", gap: 10, paddingBottom: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: GLASS.border },
    detailLabel: { color: COLORS.muted, fontSize: 12 },
    detailValue: { flex: 1, color: COLORS.text, fontSize: 12, fontWeight: "800", textAlign: "right" },
  });
