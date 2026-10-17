import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import Animated, { FadeInDown } from "react-native-reanimated";

import { GlassCard } from "@/components/GlassCard";
import { EmptyState, ErrorState, Screen, SkeletonRow } from "@/components/Screen";
import { BackButton } from "@/components/ui/BackButton";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/session";
import { COLORS, GLASS, RADIUS, useStyles } from "@/lib/theme";
import { safeErrorMessage } from "@/lib/errors";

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

type RecentMessage = {
  id: string;
  message: string | null;
  image_url?: string | null;
  created_at: string;
  is_read: boolean;
};

const EMPTY_STATS: Stats = {
  totalMessages: 0,
  messagesThisWeek: 0,
  totalViews: 0,
  viewsToday: 0,
  postViews: 0,
  livePosts: 0,
};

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

function formatUpdated(value: Date | null) {
  if (!value) return "Updated just now";
  return `Updated ${value.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

export default function AnalyticsScreen() {
  const styles = useStyles(makeStyles);
  const { userId } = useSession();
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [days, setDays] = useState<Day[]>(emptyDays);
  const [recent, setRecent] = useState<RecentMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const load = useCallback(async () => {
    if (!userId) {
      setLoading(false);
      return;
    }
    setError(null);
    try {
      // Match the web dashboard: calendar-day window, not a rolling 168-hour window.
      const weekAgo = new Date();
      weekAgo.setDate(weekAgo.getDate() - 7);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const [totalMessages, weekMessages, totalViews, todayViews, posts, messages] = await Promise.all([
        supabase.from("messages").select("id", { count: "exact", head: true }).eq("recipient_id", userId),
        supabase.from("messages").select("id", { count: "exact", head: true }).eq("recipient_id", userId).gte("created_at", weekAgo.toISOString()),
        supabase.from("profile_views").select("id", { count: "exact", head: true }).eq("profile_id", userId),
        supabase.from("profile_views").select("id", { count: "exact", head: true }).eq("profile_id", userId).gte("created_at", today.toISOString()),
        supabase.from("public_feed_posts").select("id,view_count,expires_at").eq("author_id", userId),
        supabase.from("messages").select("id,message,image_url,created_at,is_read").eq("recipient_id", userId).order("created_at", { ascending: false }).limit(3),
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
      } else {
        const missingRpc =
          engagementError.code === "42883" ||
          engagementError.code === "PGRST202" ||
          /could not find the function|does not exist/i.test(engagementError.message ?? "");
        if (!missingRpc) throw new Error("Analytics could not be loaded. Try again.");

        // Same pre-migration fallback as the web ActivityChart: show the two
        // client-readable series, never fabricate post-view or post-like data.
        const since = nextDays[0]?.date;
        if (since) {
          const [whispers, profileViews] = await Promise.all([
            supabase.from("messages").select("created_at").eq("recipient_id", userId).gte("created_at", since),
            supabase.from("profile_views").select("created_at").eq("profile_id", userId).gte("created_at", since),
          ]);
          if (whispers.error || profileViews.error) throw new Error("Analytics could not be loaded. Try again.");
          for (const row of whispers.data ?? []) {
            const day = byDate.get(String(row.created_at).slice(0, 10));
            if (day) day.whispers += 1;
          }
          for (const row of profileViews.data ?? []) {
            const day = byDate.get(String(row.created_at).slice(0, 10));
            if (day) day.profileViews += 1;
          }
        }
      }
      setDays(nextDays);
      setUpdatedAt(new Date());
    } catch (cause) {
      setError(safeErrorMessage(cause, "Analytics could not be loaded. Try again."));
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const totals = useMemo(() => days.reduce(
    (sum, day) => ({
      views: sum.views + day.profileViews + day.postViews,
      likes: sum.likes + day.postLikes,
      whispers: sum.whispers + day.whispers,
    }),
    { views: 0, likes: 0, whispers: 0 }
  ), [days]);

  const trend = useMemo(() => {
    const half = Math.floor(days.length / 2);
    const before = days.slice(0, half).reduce((sum, day) => sum + day.whispers + day.profileViews + day.postViews + day.postLikes, 0);
    const after = days.slice(-half).reduce((sum, day) => sum + day.whispers + day.profileViews + day.postViews + day.postLikes, 0);
    return before === 0 ? (after > 0 ? 100 : 0) : Math.round(((after - before) / before) * 100);
  }, [days]);

  const headline = totals.views + totals.likes + totals.whispers === 0
    ? "No activity yet"
    : trend < -8
      ? "Engagement is cooling off"
      : trend > 8
        ? "Engagement is climbing"
        : "Engagement is steady";

  return (
    <Screen padded={false}>
      <View style={styles.header}>
        <BackButton onPress={() => router.back()} />
        <View style={styles.headerCopy}>
          <Text style={styles.title}>Analytics</Text>
          <Text style={styles.subtitle}>Your activity and engagement overview</Text>
        </View>
        <Pressable onPress={() => void load()} hitSlop={10} accessibilityLabel="Refresh analytics">
          <Ionicons name="refresh-outline" size={20} color={COLORS.cyan} />
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {loading ? (
          <View style={styles.loading}><SkeletonRow height={116} /><SkeletonRow height={260} /><SkeletonRow height={180} /></View>
        ) : error ? (
          <ErrorState body={error} onRetry={() => void load()} />
        ) : (
          <>
            <View style={styles.statRow}>
              <MetricTile index={0} icon="chatbox-ellipses-outline" label="WHISPERS" value={stats.totalMessages} delta={`+${stats.messagesThisWeek} this week`} />
              <MetricTile index={1} icon="eye-outline" label="LINK VIEWS" value={stats.totalViews} delta={`+${stats.viewsToday} today`} />
              <MetricTile index={2} icon="stats-chart-outline" label="POST VIEWS" value={stats.postViews} delta={`+${stats.livePosts} post${stats.livePosts === 1 ? "" : "s"} live now`} />
            </View>

            <GlassCard style={styles.chartCard} radius={RADIUS.xxl}>
              <View style={styles.chartTop}>
                <View>
                  <Text style={styles.eyebrow}>LAST 7 DAYS</Text>
                  <View style={styles.chartTitleRow}>
                    <Text style={styles.chartTitle}>{headline}</Text>
                    {stats.livePosts > 0 ? <View style={styles.live}><View style={styles.liveDot} /><Text style={styles.liveText}>LIVE</Text></View> : null}
                  </View>
                  <Text style={styles.updated}>{formatUpdated(updatedAt)}</Text>
                </View>
                <View style={[styles.trendBadge, trend < 0 ? styles.trendDown : styles.trendUp]}>
                  <Ionicons name={trend < 0 ? "trending-down" : "trending-up"} size={14} color={trend < 0 ? COLORS.pink : COLORS.success} />
                  <Text style={[styles.trendText, { color: trend < 0 ? COLORS.pink : COLORS.success }]}>{trend > 0 ? "+" : ""}{trend}%</Text>
                </View>
              </View>

              <View style={styles.chartTotals}>
                <View style={styles.chartMetric}><Ionicons name="eye-outline" size={15} color={COLORS.cyan} /><Text style={styles.chartMetricValue}>{totals.views}</Text><Text style={styles.chartMetricLabel}>views</Text></View>
                <View style={styles.chartMetric}><Ionicons name="heart-outline" size={15} color={COLORS.pink} /><Text style={styles.chartMetricValue}>{totals.likes}</Text><Text style={styles.chartMetricLabel}>likes</Text></View>
                <View style={styles.chartMetric}><Ionicons name="chatbubble-outline" size={15} color={COLORS.purple} /><Text style={styles.chartMetricValue}>{totals.whispers}</Text><Text style={styles.chartMetricLabel}>whispers</Text></View>
              </View>
              <ActivityLineChart days={days} />
            </GlassCard>

            <GlassCard style={styles.recentCard} radius={RADIUS.xxl}>
              <View style={styles.sectionHead}>
                <Text style={styles.sectionTitle}>Latest whispers</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="View all whispers"
                  onPress={() => router.push("/(tabs)/notifications")}
                  style={styles.linkButton}
                >
                  <Text style={styles.link}>View all</Text>
                  <Ionicons name="arrow-forward" size={14} color={COLORS.cyan} />
                </Pressable>
              </View>
              {recent.length === 0 ? <EmptyState icon="mail-open-outline" title="No whispers yet" body="Your latest anonymous messages will appear here." /> : recent.map((message) => (
                <Pressable key={message.id} style={styles.messageRow} onPress={() => router.push({ pathname: "/(tabs)/notifications", params: { messageId: message.id } })}>
                  <View style={styles.messageCopy}><Text style={styles.messageText} numberOfLines={2}>{message.message ? `“${message.message}”` : "Photo whisper"}</Text><Text style={styles.messageMeta}><Ionicons name="chatbox-ellipses-outline" size={12} color={COLORS.muted} />  Anonymous</Text></View><Text style={styles.messageTime}>{relativeTime(message.created_at)}</Text>
                </Pressable>
              ))}
            </GlassCard>
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

function MetricTile({ index, icon, label, value, delta }: { index: number; icon: keyof typeof Ionicons.glyphMap; label: string; value: number; delta: string }) {
  const styles = useStyles(makeStyles);
  return (
    <Animated.View entering={FadeInDown.delay(index * 35).duration(220)} style={styles.metricTile}>
      <GlassCard level="subtle" padding={12} edgeLight>
        <View style={styles.metricHead}><Ionicons name={icon} size={15} color={COLORS.muted} /><Text style={styles.metricEyebrow}>{label}</Text></View>
        <Text style={styles.metricValue}>{value}</Text>
        <Text style={styles.metricDelta}>{delta}</Text>
      </GlassCard>
    </Animated.View>
  );
}

function ActivityLineChart({ days }: { days: Day[] }) {
  const styles = useStyles(makeStyles);
  const values = days.map((day) => day.whispers + day.profileViews + day.postViews + day.postLikes);
  const max = Math.max(1, ...values);
  const width = 320;
  const height = 156;
  const baseline = 136;
  const points = values.map((value, index) => ({
    x: values.length <= 1 ? 0 : (index / (values.length - 1)) * width,
    y: baseline - (value / max) * 112,
  }));
  const line = points.length > 0 ? `M ${points.map((point) => `${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(" L ")}` : "M 0 136";

  return (
    <View style={styles.chartWrap}>
      <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
        {/* Bare line only — the area fill read as a neon glow pool under the
            chart, and glow is off app-wide. */}
        <Path d={line} fill="none" stroke={COLORS.cyan} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
      <View style={styles.dayLabels}>{days.map((day) => <Text key={day.date} style={styles.dayLabel}>{new Date(`${day.date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" }).slice(0, 3)}</Text>)}</View>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 18, paddingTop: 16, paddingBottom: 14 },
  backButton: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: GLASS.border, backgroundColor: GLASS.buttonSecondary.bg },
  headerCopy: { flex: 1 },
  title: { color: COLORS.text, fontSize: 20, fontWeight: "900" },
  subtitle: { color: COLORS.muted, fontSize: 12.5, marginTop: 3 },
  scroll: { paddingHorizontal: 16, paddingBottom: 40, gap: 14 },
  loading: { gap: 12 },
  statRow: { flexDirection: "row", gap: 9 },
  metricTile: { flex: 1, minWidth: 0 },
  metricHead: { flexDirection: "row", alignItems: "center", gap: 5 },
  metricEyebrow: { color: COLORS.muted, fontSize: 9.5, fontWeight: "800", letterSpacing: 0.9 },
  metricValue: { color: COLORS.text, fontSize: 22, fontWeight: "900", marginTop: 8, fontVariant: ["tabular-nums"] },
  metricDelta: { color: COLORS.purple, fontSize: 10.5, fontWeight: "700", marginTop: 3 },
  chartCard: { padding: 16 },
  chartTop: { flexDirection: "row", justifyContent: "space-between", gap: 10 },
  eyebrow: { color: COLORS.muted, fontSize: 11, fontWeight: "800", letterSpacing: 1.3 },
  chartTitleRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 7 },
  chartTitle: { color: COLORS.text, fontSize: 17, fontWeight: "900" },
  live: { flexDirection: "row", alignItems: "center", gap: 4 },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: COLORS.success },
  liveText: { color: COLORS.success, fontSize: 10, fontWeight: "900" },
  updated: { color: COLORS.subtle, fontSize: 11, marginTop: 9 },
  trendBadge: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 8, borderRadius: RADIUS.pill },
  trendDown: { backgroundColor: COLORS.dangerSoft },
  trendUp: { backgroundColor: COLORS.successSoft },
  trendText: { fontSize: 12, fontWeight: "900", fontVariant: ["tabular-nums"] },
  chartTotals: { flexDirection: "row", alignItems: "center", gap: 16, marginTop: 26 },
  chartMetric: { flexDirection: "row", alignItems: "center", gap: 5 },
  chartMetricValue: { color: COLORS.text, fontSize: 13, fontWeight: "900", fontVariant: ["tabular-nums"] },
  chartMetricLabel: { color: COLORS.muted, fontSize: 12 },
  chartWrap: { height: 184, marginTop: 4, marginHorizontal: -2 },
  dayLabels: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 2 },
  dayLabel: { color: COLORS.subtle, fontSize: 9 },
  recentCard: { padding: 16 },
  sectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 },
  sectionTitle: { color: COLORS.text, fontSize: 17, fontWeight: "900" },
  linkButton: { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 4, paddingLeft: 8 },
  link: { color: COLORS.cyan, fontSize: 12.5, fontWeight: "800" },
  messageRow: { minHeight: 78, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 12, marginTop: 10, borderRadius: RADIUS.xl, backgroundColor: GLASS.buttonSecondary.bg },
  messageCopy: { flex: 1 },
  messageText: { color: COLORS.text, fontSize: 13.5, lineHeight: 19 },
  messageMeta: { color: COLORS.muted, fontSize: 11.5, marginTop: 7 },
  messageTime: { color: COLORS.muted, fontSize: 11.5, alignSelf: "flex-end" },
});
