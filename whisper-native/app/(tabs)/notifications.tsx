import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { BlurView } from "expo-blur";
import { Image } from "expo-image";
import * as FileSystem from "expo-file-system";
import * as MediaLibrary from "expo-media-library";
import { router, useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { FadeInDown } from "react-native-reanimated";

import { IconButton } from "@/components/GradientButton";
import { BackButton } from "@/components/ui/BackButton";
import { GhostMark } from "@/components/Logo";
import { NotificationGhost } from "@/components/NotificationGhost";
import ShareMessageCard from "@/components/ShareMessageCard";
import { ConfirmSheet } from "@/components/Sheet";
import { ErrorState, Screen } from "@/components/Screen";
import { Shimmer } from "@/components/ui/Shimmer";
import { BLUR_METHOD } from "@/lib/blur";
import { refreshBadges } from "@/lib/badges";
import { subscriptionTopic } from "@/lib/realtime";
import { cacheKey, useCacheHydrate, writeCache } from "@/lib/offlineCache";
import { isTransportError, useReconnect } from "@/lib/net";
import { NetworkChip } from "@/components/NetworkChip";
import {
  fetchNotifications,
  markNotificationRead,
  notificationTarget,
  notificationVisual,
  type NotificationTarget,
} from "@/lib/notifications";
import { HINT_UNLOCK_COST } from "@/lib/coins";
import { COLORS, FILLS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, RADIUS, TAB_BAR_SPACE, useStyles } from "@/lib/theme";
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

/** Everything one Activity refresh produces, cached as one bundle. */
type ActivityCache = {
  whispers: Whisper[];
  alerts: NotificationRow[];
  hintUnlocks: string[];
  hints: WhisperHint[];
};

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
  const [savingId, setSavingId] = useState<string | null>(null);

  /* OFFLINE-FIRST. Whispers, alerts and the hint-unlock set all hydrate from
     the last successful read, so the Activity page is readable with no signal;
     the refresh then updates it in place, and a transport failure leaves the
     cached rows alone instead of replacing them with an error card. */
  const activityKey = userId ? cacheKey("activity", userId) : null;
  useCacheHydrate<ActivityCache>(activityKey, (saved) => {
    if (saved.whispers?.length) setWhispers(saved.whispers);
    if (saved.alerts?.length) setAlerts(saved.alerts);
    if (saved.hintUnlocks?.length) setHintUnlocks(new Set(saved.hintUnlocks));
    if (saved.hints?.length) setHints(saved.hints);
    setLoading(false);
  });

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
      const hintRows = unlockIds.length > 0 ? await fetchHints(unlockIds) : [];
      setHints(hintRows);
      if (activityKey) {
        void writeCache<ActivityCache>(activityKey, {
          whispers: nextWhispers,
          alerts: alertRows,
          hintUnlocks: unlockIds,
          hints: hintRows,
        });
      }
    } catch (cause) {
      /* With rows on screen, a dead radio is a chip in the header — not an
         error page over content the user can still read. */
      if (whispers.length === 0 && alerts.length === 0 && !isTransportError(cause)) {
        setLoadError(cause instanceof Error ? cause.message : "Couldn't load your whispers.");
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  useReconnect(
    useCallback(() => {
      void load();
    }, [load])
  );

  useEffect(() => {
    if (!userId) return;
    const channel = supabase
      .channel(subscriptionTopic(`activity-whispers-${userId}`))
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

  /**
   * The web row's Save chip (downloadImage): pull the attachment down, then
   * put it in the photo library — the same two steps ShareMessageCard uses.
   */
  const saveImage = async (url: string, id: string) => {
    if (savingId) return;
    setSavingId(id);
    try {
      if (!FileSystem.cacheDirectory) throw new Error("Local photo storage is unavailable.");
      const target = `${FileSystem.cacheDirectory}whisper-image-${id}.jpg`;
      const result = await FileSystem.downloadAsync(url, target);
      const permission = await MediaLibrary.requestPermissionsAsync(true);
      if (!permission.granted) {
        throw new Error("Photo access is off. Turn it on in your settings to save this image.");
      }
      await MediaLibrary.createAssetAsync(result.uri);
      showToast("Saved to your photos.", { variant: "subtle" });
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : "Couldn't save that image.", { variant: "error" });
    } finally {
      setSavingId(null);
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
      <IconButton icon="close" size={40} onPress={exitSelection} accessibilityLabel="Cancel selection" />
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
      {/* Minimal back arrow — no card, blends on all themes */}
      <BackButton
        onPress={() => {
          if (router.canGoBack()) router.back();
          else router.replace("/(tabs)/feed");
        }}
      />
      <View style={styles.headingRow}>
        <View style={styles.headingIcon}>
          <GhostMark size={21} tintColor={COLORS.pink} />
        </View>
        <View style={styles.headingCopy}>
          <Text style={styles.title}>Activity</Text>
          {whispers.length > 0 ? (
            <Text style={styles.subtitle}>Press and hold a whisper to select several, then delete them together.</Text>
          ) : null}
        </View>
        <NetworkChip />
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
            tintColor={COLORS.purple}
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
              saving={savingId === item.id}
              onSave={() => (item.image_url ? void saveImage(item.image_url, item.id) : undefined)}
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
            /* Skeleton rows in the shape of the real list — web: three
               h-[84px] rounded-2xl rows. */
            <View style={styles.loading}>
              {[0, 1, 2].map((item) => <Shimmer key={item} height={84} borderRadius={16} />)}
            </View>
          ) : loadError ? (
            <ErrorState title="Couldn't load your whispers" body={loadError} onRetry={() => void load()} />
          ) : (
            /* Web empty state: a glass panel, the Ghost medallion, then the
               title/body — not an icon in a frame. */
            <View style={styles.emptyCard}>
              <BlurView intensity={GLASS.card.intensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
              <View style={styles.emptyMedallion}>
                <GhostMark size={26} tintColor={emptyAccent()} />
              </View>
              <Text style={styles.emptyTitle}>No notifications yet</Text>
              <Text style={styles.emptyBody}>You&apos;ll see new anonymous messages here.</Text>
            </View>
          )
        }
      />


      {viewer ? (
        <ShareMessageCard
          message={viewer.message ?? ""}
          imageUrl={viewer.image_url}
          onClose={() => setViewer(null)}
        />
      ) : null}

      <ConfirmSheet
        visible={Boolean(deleteTarget)}
        title={deleteTarget && deleteTarget.length > 1 ? `Delete ${deleteTarget.length} whispers?` : "Delete this whisper?"}
        message={deleteTarget && deleteTarget.length > 1 ? "This can't be undone. Every selected whisper and its attached image will be permanently removed." : "This can't be undone. The whisper and any attached image will be permanently removed."}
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
  saving,
  onSave,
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
  saving: boolean;
  onSave: () => void;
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
          /* Web: emerald-500 well with a white tick when ticked. */
          <View style={[styles.checkbox, selected && styles.checkboxSelected]}>
            {selected ? <Ionicons name="checkmark" size={15} color="#FFFFFF" /> : null}
          </View>
        ) : null}

        <View style={styles.cardTopRow}>
          <LinearGradient
            colors={read ? ["rgba(236,72,153,0.45)", "rgba(239,68,68,0.45)"] : ["#ec4899", "#ef4444"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.heartAvatar}
          >
            {/* Web: a white heart on the pink→red gradient in both themes. */}
            <Ionicons name="heart" size={20} color="#FFFFFF" />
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
              <Ionicons name="trash-outline" size={16} color={read ? COLORS.subtle : COLORS.muted} />
            </Pressable>
          ) : null}
        </View>

        {whisper.image_url ? (
          <View style={styles.imageWrap}>
            <Image source={{ uri: whisper.image_url }} style={styles.messageImage} contentFit="cover" />
            {/* The web row's Save chip — a dark scrim pill over the photo. */}
            <Pressable
              onPress={(event) => {
                event.stopPropagation();
                onSave();
              }}
              onLongPress={(event) => event.stopPropagation()}
              disabled={saving}
              style={styles.saveChip}
              accessibilityRole="button"
              accessibilityLabel="Save image"
            >
              <Ionicons name={saving ? "hourglass-outline" : "download-outline"} size={14} color="#FFFFFF" />
              <Text style={styles.saveText}>{saving ? "Saving..." : "Save"}</Text>
            </Pressable>
          </View>
        ) : null}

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
            <Ionicons name="bulb-outline" size={14} color={COLORS.warning} />
            <Text style={styles.hintText}>Hint</Text>
            <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={14} color={COLORS.violet} />
          </Pressable>

          {expanded ? (
            <View style={styles.hintPanel}>
              {hint ? (
                <HintDetails hint={hint} fallbackDate={whisper.created_at} />
              ) : (
                /* Web mobile: the copy block, then the unlock button under it. */
                <View style={styles.unlockColumn}>
                  <View style={styles.unlockCopy}>
                    <Text style={styles.unlockTitle}>{unlocked ? "Load unlocked hint" : `Unlock hint for ${HINT_UNLOCK_COST} coins`}</Text>
                    <Text style={styles.unlockBody}>
                      Reveals sender metadata like approximate location and time of whisper.
                    </Text>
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
                    <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} />
                    <Ionicons name={unlocking ? "hourglass-outline" : unlocked ? "refresh-outline" : "lock-closed-outline"} size={16} color="#FFFFFF" />
                    <Text style={styles.unlockText}>{unlocking ? "Loading..." : unlocked ? "Load" : "Unlock"}</Text>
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
  /* Web hintContent: a success-tinted panel, hairlines between the facts. */
  return (
    <View style={styles.hintDetails}>
      <DetailRow label="Location" value={location} />
      <DetailRow label="Time sent" value={formatTime(sentAt)} />
      <DetailRow label="Device" value={device[0] || "Unknown device"} />
      <DetailRow label="Browser" value={device[1] || "Unknown browser"} last />
    </View>
  );
}

function DetailRow({ label, value, last = false }: { label: string; value: string; last?: boolean }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.detailRow, last && styles.detailRowLast]}>
      <Text style={styles.detailLabel} numberOfLines={1}>{label}</Text>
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
            {/* Every alert wears the app's own mark, in the app's own colours —
                the per-type Ionicon that used to sit here made the list read as
                a generic icon wall. See `components/NotificationGhost.tsx`. */}
            <View style={[styles.alertIcon, { backgroundColor: `${visual.accent}22`, borderColor: `${visual.accent}44` }]}>
              <NotificationGhost size={17} />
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

/** The web's rose-500 unread dot — fixed, on both themes. */
const UNREAD_DOT = "#F43F5E";

/** color-mix success tints — `--theme-success` on each side of the bridge. */
function successTint(alpha: number): string {
  return GLASS.tint === "light" ? `rgba(18,161,80,${alpha})` : `rgba(34,197,94,${alpha})`;
}

/** `--theme-accent-purple`, for the empty-state medallion. */
function emptyAccent(): string {
  return GLASS.tint === "light" ? "#6D3FE0" : "#8B5CF6";
}

const makeStyles = () =>
  StyleSheet.create({
    heading: { paddingHorizontal: 16, paddingBottom: 10, gap: 26 },
    headingRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    /* Web: h-11 w-11 rounded-2xl pink-13% well with a 24% rim. */
    headingIcon: { width: 44, height: 44, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(236,72,153,0.13)", borderWidth: 1, borderColor: "rgba(236,72,153,0.25)" },
    headingCopy: { flex: 1 },
    /* Web .page-title: text-2xl (24px), 800, -0.019em. */
    title: { color: COLORS.text, fontSize: 24, fontWeight: "800", letterSpacing: -0.46 },
    subtitle: { color: COLORS.subtle, fontSize: 12, lineHeight: 17, marginTop: 2 },
    selectionToolbar: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingBottom: 14 },
    selectionTitle: { flex: 1, color: COLORS.text, fontSize: 18, fontWeight: "900" },
    selectAllButton: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: RADIUS.pill, backgroundColor: GLASS.buttonSecondary.bg, borderWidth: 1, borderColor: GLASS.buttonSecondary.border },
    selectAllText: { color: COLORS.violet, fontSize: 12, fontWeight: "900" },
    /* Web: h-10 w-10, bg error-16% — no rim. */
    selectionDelete: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: GLASS.tint === "light" ? "rgba(217,45,32,0.16)" : "rgba(239,68,68,0.16)",
    },
    disabled: { opacity: 0.4 },
    alertSection: { marginHorizontal: 16, marginBottom: 10, gap: 7 },
    alertHeading: { color: COLORS.subtle, fontSize: 11, fontWeight: "900", letterSpacing: 1, textTransform: "uppercase", marginBottom: 1 },
    alertRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 10, paddingVertical: 9, borderRadius: RADIUS.lg, backgroundColor: GLASS.card.bg, borderWidth: 1, borderColor: GLASS.card.border },
    alertIcon: { width: 32, height: 32, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
    alertCopy: { flex: 1 },
    alertTitle: { color: COLORS.text, fontSize: 13, fontWeight: "700" },
    alertBody: { color: COLORS.subtle, fontSize: 11.5, marginTop: 1 },
    alertWhen: { color: COLORS.subtle, fontSize: 10, marginTop: 2 },
    alertUnread: { width: 7, height: 7, borderRadius: 4, backgroundColor: COLORS.pink },
    list: { paddingHorizontal: 16, paddingTop: 6, gap: 12 },
    loading: { gap: 12, paddingTop: 16 },
    /* Web .whisper-row: rounded-2xl (16), p-4 (16). */
    card: { overflow: "hidden", borderRadius: 16, borderWidth: 1, borderColor: GLASS.card.border, backgroundColor: GLASS.card.bg },
    cardRead: { opacity: 0.72, borderColor: "transparent" },
    cardUnread: { borderColor: GLASS.card.border },
    /* Web .whisper-row-selected: success 11% fill, 42% border. */
    cardSelected: { opacity: 1, borderColor: successTint(0.42), backgroundColor: successTint(0.11) },
    cardInner: { padding: 16 },
    cardTopRow: { flexDirection: "row", alignItems: "center", gap: 16 }, // web: gap-4
    checkbox: { width: 24, height: 24, borderRadius: 12, borderWidth: 1, borderColor: GLASS.borderStrong, alignItems: "center", justifyContent: "center" },
    checkboxSelected: { backgroundColor: COLORS.success, borderColor: COLORS.success },
    heartAvatar: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", position: "relative" }, // web: h-12 w-12
    /* Web: h-3.5 w-3.5, border-2, rose-500 on the card colour. */
    unreadDot: { position: "absolute", top: -2, right: -2, width: 14, height: 14, borderRadius: 7, backgroundColor: UNREAD_DOT, borderWidth: 2, borderColor: COLORS.card },
    cardCopy: { flex: 1, minWidth: 0 },
    cardLabel: { color: COLORS.text, fontSize: 16, fontWeight: "600" }, // web: font-semibold
    cardBody: { color: COLORS.textSoft, fontSize: 14, marginTop: 3 }, // web: text-sm
    cardDate: { color: COLORS.muted, fontSize: 12, marginLeft: 3 },
    readText: { color: COLORS.muted },
    readBody: { color: COLORS.subtle },
    /* Web .whisper-row-delete: h-9 w-9 over fill-1, no rim. */
    deleteButton: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: GLASS.input.bg },
    imageWrap: { marginTop: 12 },
    /* Web: w-full max-h-72 rounded-2xl. */
    messageImage: { width: "100%", height: 288, borderRadius: 16, backgroundColor: GLASS.input.bg },
    saveChip: {
      position: "absolute",
      top: 8,
      right: 8,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: "rgba(0,0,0,0.7)",
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
    },
    saveText: { color: "#FFFFFF", fontSize: 12, fontWeight: "600" },
    hintArea: { marginTop: 12 },
    hintDisabled: { opacity: 0.4 },
    /* Web: glass-button pill, px-3 py-2, text-xs font-black. */
    hintButton: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 12, paddingVertical: 8, borderRadius: RADIUS.pill, backgroundColor: GLASS.buttonSecondary.bg, borderWidth: 1, borderColor: GLASS.buttonSecondary.border },
    hintText: { color: COLORS.violet, fontSize: 12, fontWeight: "900" },
    /* Web: mt-3 rounded-2xl p-4 over fill-1 with the hairline. */
    hintPanel: { marginTop: 12, padding: 16, borderRadius: 16, backgroundColor: FILLS[0], borderWidth: 1, borderColor: GLASS.border },
    unlockColumn: { gap: 12, alignItems: "flex-start" }, // web mobile: flex-col gap-3
    unlockCopy: { alignSelf: "stretch" },
    unlockTitle: { color: COLORS.text, fontSize: 14, fontWeight: "900" }, // web: text-sm font-black
    unlockBody: { color: COLORS.muted, fontSize: 12, lineHeight: 17, marginTop: 4 }, // web: text-xs
    unlockButton: { overflow: "hidden", flexDirection: "row", alignItems: "center", gap: 8, borderRadius: RADIUS.md, paddingHorizontal: 16, paddingVertical: 8 }, // web: rounded-xl px-4 py-2
    unlockText: { color: "#ffffff", fontSize: 14, fontWeight: "900" },
    /* Web hintContent: success 10% fill, 26% rim, gap-2 p-3 rounded-2xl. */
    hintDetails: {
      gap: 8,
      borderRadius: 16,
      padding: 12,
      backgroundColor: successTint(0.1),
      borderWidth: 1,
      borderColor: successTint(0.26),
    },
    detailRow: { flexDirection: "row", justifyContent: "space-between", gap: 10, paddingBottom: 4, borderBottomWidth: 1, borderBottomColor: successTint(0.16) },
    detailRowLast: { borderBottomWidth: 0, paddingBottom: 0 },
    detailLabel: { color: COLORS.textSoft, fontSize: 14, flexShrink: 0 },
    detailValue: { flex: 1, color: COLORS.text, fontSize: 14, fontWeight: "700", textAlign: "right" },
    /* Web empty state: GlassPanel rounded-3xl p-8, centred. */
    emptyCard: {
      borderRadius: 24,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: GLASS.card.border,
      backgroundColor: GLASS.card.bg,
      padding: 32,
      alignItems: "center",
    },
    emptyMedallion: {
      width: 64,
      height: 64,
      borderRadius: 32,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 16,
      backgroundColor: GLASS.tint === "light" ? "rgba(109,63,224,0.11)" : "rgba(139,92,246,0.11)",
    },
    emptyTitle: { color: COLORS.text, fontSize: 21, fontWeight: "700" }, // web: text-xl font-bold
    emptyBody: { color: COLORS.textSoft, fontSize: 15, marginTop: 8, textAlign: "center" },
  });
