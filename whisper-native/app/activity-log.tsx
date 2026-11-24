import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { router } from "expo-router";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useCallback, useEffect, useRef, useState } from "react";

import { GlassCard } from "@/components/GlassCard";
import { NetworkChip } from "@/components/NetworkChip";
import { ErrorState, EmptyState, Screen } from "@/components/Screen";
import { scheduleIdleTask } from "@/lib/idleTask";
import { useSession } from "@/lib/session";
import { COLORS, useStyles } from "@/lib/theme";
import { safeErrorMessage } from "@/lib/errors";
import { fetchLoginActivity, recordLoginLaunch } from "@/lib/loginActivity";
import { cacheKey, peekCacheSync, useCacheHydrate, writeCache } from "@/lib/offlineCache";
import { isOnline, subscribeNetwork } from "@/lib/net";
import { ActivityLogSkeleton } from "@/components/skeleton/presets";

type Entry = { id: string; title: string; detail: string; timestamp: string; device: string; platform: string };

function formatDate(value: string) { return new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value)); }

export default function ActivityLogScreen() {
  const styles = useStyles(makeStyles);
  const { userId } = useSession();
  const activityLogKey = userId ? cacheKey("activity-log:v1", userId) : null;
  const seededEntries = activityLogKey ? peekCacheSync<Entry[]>(activityLogKey)?.data ?? null : null;
  const [entries, setEntries] = useState<Entry[]>(seededEntries ?? []);
  const entriesRef = useRef<Entry[]>(seededEntries ?? []);
  entriesRef.current = entries;
  const [loading, setLoading] = useState(!seededEntries?.length);
  const [error, setError] = useState<string | null>(null);
  const [online, setOnline] = useState(isOnline());
  const loadedRef = useRef(false);

  useEffect(() => subscribeNetwork(() => setOnline(isOnline())), []);

  useCacheHydrate<Entry[]>(activityLogKey, (saved) => {
    if (loadedRef.current) return;
    if (saved?.length) {
      entriesRef.current = saved;
      setEntries(saved);
    }
    setLoading(false);
  });

  const load = useCallback(async (isAlive?: () => boolean) => {
    if (!userId) return;
    if (isAlive && !isAlive()) return;
    if (!isOnline()) {
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    if (isAlive && !isAlive()) return;
    setError(null);
    loadedRef.current = true;
    recordLoginLaunch(userId);
    try {
      const rows = await fetchLoginActivity(userId);
      if (isAlive && !isAlive()) return;
      const next = rows.map((row) => ({
        id: row.id,
        title: row.platform === "web" ? "Web session" : row.platform === "ios" ? "iPhone or iPad" : "Android device",
        detail:
          row.platform === "web"
            ? `Whisper web · ${row.browser ?? "Browser"} on ${row.device ?? "this device"}`
            : `Whisper app · ${row.device ?? row.platform}`,
        timestamp: row.created_at,
        device: row.device ?? row.platform,
        platform: row.platform,
      }));
      entriesRef.current = next;
      setEntries(next);
      if (activityLogKey) void writeCache(activityLogKey, next);
    } catch (cause) {
      /* A failed refresh must never erase cached rows. Only an empty first
         load gets an error card; offline opens use the offline empty state. */
      if (isAlive && !isAlive()) return;
      if (entriesRef.current.length === 0 && isOnline()) {
        setError(safeErrorMessage(cause, "Activity log could not be loaded."));
      }
    } finally {
      if (isAlive && !isAlive()) return;
      setLoading(false);
    }
  }, [activityLogKey, userId]);

  useEffect(() => {
    let alive = true;
    const task = scheduleIdleTask(() => {
      void load(() => alive);
    });
    return () => {
      task.cancel();
      alive = false;
    };
  }, [load]);

  return (
    <Screen padded={false}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={10} accessibilityLabel="Go back"><Ionicons name="chevron-back" size={24} color={COLORS.text} /></Pressable>
        <View style={styles.headerCopy}><Text style={styles.title}>Activity log</Text><Text style={styles.subtitle}>Recent sign-ins on your account</Text></View>
        <NetworkChip />
        <Pressable onPress={() => void load()} hitSlop={10} accessibilityLabel="Refresh activity log"><Ionicons name="refresh-outline" size={21} color={COLORS.cyan} /></Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <GlassCard style={styles.notice} edgeLight={false} level="subtle">
          <Ionicons name="shield-checkmark-outline" size={20} color={COLORS.cyan} />
          <Text style={styles.noticeText}>Sign-ins across the web and the app, newest first - one shared activity log.</Text>
        </GlassCard>
        {loading ? <ActivityLogSkeleton /> : error ? <ErrorState body={error} onRetry={() => void load()} /> : !online && entries.length === 0 ? (
          <EmptyState icon="cloud-offline-outline" title="You're offline" body="Connect to the internet to load this content." />
        ) : entries.length === 0 ? <EmptyState icon="shield-checkmark-outline" title="No activity recorded" body="New sign-ins on this device will appear here." /> : entries.map((entry) => (
          <GlassCard key={entry.id} style={styles.entry} level="medium">
            <View style={styles.entryIcon}><Ionicons name={entry.platform === "web" ? "globe-outline" : "phone-portrait-outline"} size={19} color={COLORS.cyan} /></View>
            <View style={styles.entryCopy}><View style={styles.entryTitleRow}><Text style={styles.entryTitle}>{entry.title}</Text><Text style={styles.badge}>ACTIVE</Text></View><Text style={styles.entryDetail}>{entry.detail}</Text><Text style={styles.entryMeta}>{entry.device} · {formatDate(entry.timestamp)}</Text></View>
          </GlassCard>
        ))}
      </ScrollView>
    </Screen>
  );
}

const makeStyles = () => StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 18, paddingTop: 16, paddingBottom: 12 }, headerCopy: { flex: 1 }, title: { color: COLORS.text, fontSize: 19, fontWeight: "900" }, subtitle: { color: COLORS.subtle, fontSize: 12.5, marginTop: 2 }, scroll: { paddingHorizontal: 16, paddingBottom: 36, gap: 12 }, notice: { flexDirection: "row", alignItems: "center", gap: 10, padding: 14 }, noticeText: { flex: 1, color: COLORS.muted, fontSize: 12.5, lineHeight: 18 }, loading: { gap: 10 }, entry: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14 }, entryIcon: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(34,211,238,0.10)" }, entryCopy: { flex: 1 }, entryTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 }, entryTitle: { color: COLORS.text, fontSize: 14.5, fontWeight: "800" }, badge: { color: COLORS.success, fontSize: 9.5, fontWeight: "900", letterSpacing: 0.8 }, entryDetail: { color: COLORS.muted, fontSize: 12.5, marginTop: 3 }, entryMeta: { color: COLORS.subtle, fontSize: 11, marginTop: 5 },
});
