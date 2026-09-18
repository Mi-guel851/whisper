import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { FadeInDown, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { GlassCard } from "@/components/GlassCard";
import { ErrorState, EmptyState, Screen, SkeletonRow } from "@/components/Screen";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/session";
import { COLORS, RADIUS, useStyles } from "@/lib/theme";

type Stats = {
  totalMessages: number;
  messagesThisWeek: number;
  totalViews: number;
  viewsToday: number;
  postViews: number;
  livePosts: number;
};

type Day = {
  date: string;
  whispers: number;
  profileViews: number;
  postViews: number;
  postLikes: number;
};

type RecentMessage = { id: string; message: string | null; created_at: string; is_read: boolean };

const EMPTY_STATS: Stats = { totalMessages: 0, messagesThisWeek: 0, totalViews: 0, viewsToday: 0, postViews: 0, livePosts: 0 };

function numberValue(value: number | string | null | undefined) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function dayKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function emptyDays(): Day[] {
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() - (6 - index));
    return { date: dayKey(date), whispers: 0, profileViews: 0, postViews: 0, postLikes: 0 };
  });
}

function relativeTime(value: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

export default function AnalyticsScreen() {
  const styles = useStyles(makeStyles);
  const { userId } = useSession();
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [days, setDays] = useState<Day[]>(emptyDays);
  const [recent, setRecent] = useState<RecentMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!userId) return;
    setError(null);
    try {
      const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const [totalMessages, weekMessages, totalViews, todayViews, posts, messages] = await Promise.all([
        supabase.from("messages").select("id", { count: "exact", head: true }).eq("recipient_id", userId),
        supabase.from("messages").select("id", { count: "exact", head: true }).eq("recipient_id", userId).gte("created_at", weekAgo),
        supabase.from("profile_views").select("id", { count: "exact", head: true }).eq("profile_id", userId),
        supabase.from("profile_views").select("id", { count: "exact", head: true }).eq("profile_id", userId).gte("created_at", today.toISOString()),
        supabase.from("public_feed_posts").select("id,view_count,expires_at").eq("author_id", userId),
        supabase.from("messages").select("id,message,created_at,is_read").eq("recipient_id", userId).order("created_at", { ascending: false }).limit(3),
      ]);

      if (totalMessages.error || weekMessages.error || totalViews.error || todayViews.error || posts.error || messages.error) {
        throw new Error("Analytics could not be loaded. Try again.");
      }

      const postRows = (posts.data ?? []) as { view_count: number | null; expires_at: string }[];
      setStats({
        totalMessages: totalMessages.count ?? 0,
        messagesThisWeek: weekMessages.count ?? 0,
        totalViews: totalViews.count ?? 0,
        viewsToday: todayViews.count ?? 0,
        postViews: postRows.reduce((sum, row) => sum + numberValue(row.view_count), 0),
        livePosts: postRows.filter((row) => new Date(row.expires_at).getTime() > Date.now()).length,
      });
      setRecent((messages.data ?? []) as RecentMessage[]);

      const nextDays = emptyDays();
      const byDate = new Map(nextDays.map((day) => [day.date, day]));
      const { data: engagement, error: engagementError } = await supabase.rpc("whisper_author_engagement", { days: 7 });
      if (!engagementError) {
        for (const row of (engagement ?? []) as { day: string; whispers: number | string; profile_views: number | string; post_views: number | string; post_likes: number | string }[]) {
          const day = byDate.get(String(row.day).slice(0, 10));
          if (!day) continue;
          day.whispers = numberValue(row.whispers);
          day.profileViews = numberValue(row.profile_views);
          day.postViews = numberValue(row.post_views);
          day.postLikes = numberValue(row.post_likes);
        }
      }
      setDays(nextDays);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Analytics could not be loaded. Try again.");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const maxDay = Math.max(1, ...days.map((day) => day.whispers + day.profileViews + day.postViews + day.postLikes));

  return (
    <Screen padded={false}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={10} accessibilityLabel="Go back">
          <Ionicons name="chevron-back" size={24} color={COLORS.text} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>Analytics</Text>
          <Text style={styles.subtitle}>Your activity and engagement</Text>
        </View>
        <Pressable onPress={() => void load()} hitSlop={10} accessibilityLabel="Refresh analytics">
          <Ionicons name="refresh-outline" size={21} color={COLORS.cyan} />
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {loading ? (
          <View style={styles.loading}><SkeletonRow height={88} /><SkeletonRow height={190} /><SkeletonRow height={150} /></View>
        ) : error ? (
          <ErrorState body={error} onRetry={() => void load()} />
        ) : (
          <>
            <View style={styles.statGrid}>
              {[
                ["Whispers", stats.totalMessages, "mail-outline"],
                ["This week", stats.messagesThisWeek, "calendar-outline"],
                ["Profile views", stats.totalViews, "eye-outline"],
                ["Post views", stats.postViews, "sparkles-outline"],
              ].map(([label, value, icon], index) => (
                <Animated.View key={String(label)} entering={FadeInDown.delay(index * 35).duration(220)} style={styles.statCell}>
                  <GlassCard level="subtle" padding={13} edgeLight={false}>
                    <Ionicons name={icon as keyof typeof Ionicons.glyphMap} size={17} color={COLORS.cyan} />
                    <Text style={styles.statValue}>{String(value)}</Text>
                    <Text style={styles.statLabel}>{String(label)}</Text>
                  </GlassCard>
                </Animated.View>
              ))}
            </View>

            <GlassCard style={styles.chartCard}>
              <View style={styles.sectionHead}><Text style={styles.sectionTitle}>Last 7 days</Text><Text style={styles.sectionMeta}>{stats.livePosts} live posts</Text></View>
              <View style={styles.chart}>
                {days.map((day, index) => (
                  <Bar key={day.date} index={index} value={day.whispers + day.profileViews + day.postViews + day.postLikes} max={maxDay} label={day.date.slice(8)} />
                ))}
              </View>
              <View style={styles.legend}><Text style={styles.legendText}>Whispers, profile views, post views and likes</Text><Text style={styles.legendText}>Today: {stats.viewsToday} views</Text></View>
            </GlassCard>

            <GlassCard style={styles.recentCard}>
              <View style={styles.sectionHead}><Text style={styles.sectionTitle}>Recent whispers</Text><Pressable onPress={() => router.push("/(tabs)/notifications")}><Text style={styles.link}>View all</Text></Pressable></View>
              {recent.length === 0 ? <EmptyState icon="mail-open-outline" title="No whispers yet" body="Your latest anonymous messages will appear here." /> : recent.map((message) => (
                <View key={message.id} style={styles.messageRow}>
                  <View style={styles.messageIcon}><Ionicons name="chatbubble-ellipses-outline" size={17} color={COLORS.cyan} /></View>
                  <View style={styles.messageCopy}><Text style={styles.messageText} numberOfLines={2}>{message.message || "Photo whisper"}</Text><Text style={styles.messageMeta}>Anonymous · {relativeTime(message.created_at)}{message.is_read ? "" : " · New"}</Text></View>
                </View>
              ))}
            </GlassCard>
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

function Bar({ index, value, max, label }: { index: number; value: number; max: number; label: string }) {
  const styles = useStyles(makeStyles);
  const progress = useSharedValue(0);
  useEffect(() => { progress.value = withTiming(value / max, { duration: 240 + index * 20 }); }, [index, max, progress, value]);
  const animated = useAnimatedStyle(() => ({ height: Math.max(5, progress.value * 118) }));
  return <View style={styles.barSlot}><View style={styles.barTrack}><Animated.View style={[styles.bar, animated]} /></View><Text style={styles.barLabel}>{label}</Text></View>;
}

const makeStyles = () => StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 18, paddingTop: 16, paddingBottom: 12 },
  headerCopy: { flex: 1 }, title: { color: COLORS.text, fontSize: 19, fontWeight: "900" }, subtitle: { color: COLORS.subtle, fontSize: 12.5, marginTop: 2 },
  scroll: { paddingHorizontal: 16, paddingBottom: 36, gap: 14 }, loading: { gap: 12 }, statGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 }, statCell: { width: "48%" }, statValue: { color: COLORS.text, fontSize: 22, fontWeight: "900", marginTop: 8 }, statLabel: { color: COLORS.subtle, fontSize: 11.5, fontWeight: "700", marginTop: 2 },
  chartCard: { padding: 16 }, sectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }, sectionTitle: { color: COLORS.text, fontSize: 15.5, fontWeight: "900" }, sectionMeta: { color: COLORS.subtle, fontSize: 11.5, fontWeight: "700" }, chart: { height: 150, flexDirection: "row", alignItems: "flex-end", justifyContent: "space-around", gap: 8 }, barSlot: { flex: 1, alignItems: "center", justifyContent: "flex-end", height: 150, gap: 7 }, barTrack: { width: "100%", maxWidth: 28, height: 120, justifyContent: "flex-end", borderRadius: 10, backgroundColor: "rgba(255,255,255,0.04)", overflow: "hidden" }, bar: { width: "100%", borderRadius: 10, backgroundColor: COLORS.cyan }, barLabel: { color: COLORS.subtle, fontSize: 10 }, legend: { flexDirection: "row", justifyContent: "space-between", gap: 8, marginTop: 12 }, legendText: { color: COLORS.subtle, fontSize: 10.5, flexShrink: 1 }, recentCard: { padding: 16 }, link: { color: COLORS.cyan, fontSize: 12.5, fontWeight: "800" }, messageRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: COLORS.border }, messageIcon: { width: 32, height: 32, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(34,211,238,0.10)" }, messageCopy: { flex: 1 }, messageText: { color: COLORS.text, fontSize: 13.5, lineHeight: 18 }, messageMeta: { color: COLORS.subtle, fontSize: 11, marginTop: 3 },
});
