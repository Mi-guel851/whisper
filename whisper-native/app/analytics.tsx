import { formatCount, formatFullCount } from "@/lib/format";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, ScrollView, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Svg, { Path } from "react-native-svg";
import Animated, { FadeInDown } from "react-native-reanimated";

import { GlassCard } from "@/components/GlassCard";
import { EmptyState, ErrorState, Screen, SkeletonRow } from "@/components/Screen";
import { BackButton } from "@/components/ui/BackButton";
import { scheduleIdleTask } from "@/lib/idleTask";
import { supabase } from "@/lib/supabase";
import { readAllProfilePostMetrics } from "@/lib/profileMetrics";
import { subscriptionTopic } from "@/lib/realtime";
import { useSession } from "@/lib/session";
import { COLORS, GLASS, RADIUS, useStyles } from "@/lib/theme";
import { returnToTab } from "@/lib/navigationActions";
import { safeErrorMessage } from "@/lib/errors";
import { AnalyticsSkeleton } from "@/components/skeleton/presets";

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

/* Realtime is the update path; this only reconciles a dropped socket, and it must
   not wake the database every few seconds for ambient numbers. Same budget as the
   web dashboard (components/StatsRow.tsx), which is the point: the two surfaces
   are meant to be the same measurement on the same clock. */
const RECONCILE_MS = 120_000;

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

  /**
   * Absolute `view_count` per one of this author's posts — seeded by the read
   * below, then kept current by the realtime subscription. "Post Views" is the
   * SUM of this map, so it is computed from exactly the column the public feed
   * shows its readers: the two surfaces cannot disagree, and a view counted there
   * is a view counted here. (Twitter/X's own analytics work the same way —
   * impressions are a per-post counter maintained by the server, and the
   * dashboard is a sum over posts, never a recount of events.)
   */
  const postViewsById = useRef<Map<string, number>>(new Map());
  const aggregateMode = useRef(false);

  /* A slow response must not land on an unmounted screen — and, with the
     reconciliation poll below, it must not land after a newer one either. */
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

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
        (async () => {
          const totals = await supabase.rpc("my_feed_totals");
          if (!totals.error && totals.data) return { data: [], error: null, totals: totals.data as { post_views:number; live_posts:number } };
          return { data: await readAllProfilePostMetrics(userId, false), error: null, totals: null };
        })().catch(error => ({ data: null, error, totals: null })),
        supabase.from("messages").select("id,message,image_url,created_at,is_read").eq("recipient_id", userId).order("created_at", { ascending: false }).limit(3),
      ]);

      /* ONE FIGURE, ONE QUERY. This used to be `if (any.error) throw`, and that
         single line is most of "the analytics don't count like the web app": one
         momentarily-denied table (a rate limit, an RLS read still settling on a
         just-posted row) blanked the whole screen into an error state, so numbers
         that HAD been counted went on screen as nothing at all. A missing table or
         column resolves with `data: null` and an error rather than throwing, so
         every figure is only overwritten when its own query answered; the previous
         value stands in until the next pass. */
      if (!alive.current) return;

      /* Tolerant is not the same as silent. If NOTHING answered — a signed-out
         token, a network down, a revocation that took the whole schema with it —
         that is not a zero to paint, it is a screen that failed, and the retry
         button is the only honest thing to show. */
      if ([totalMessages, weekMessages, totalViews, todayViews, posts, messages].every((result) => result.error)) {
        throw new Error("Analytics could not be loaded. Try again.");
      }

      aggregateMode.current = Boolean(posts.totals);
      const postRows = (posts.data ?? []) as { id: string; view_count: number | null; expires_at: string }[];
      const byId = postViewsById.current;
      if (!posts.error) {
        byId.clear();
        for (const row of postRows) byId.set(row.id, numberValue(row.view_count));
      }
      const feedTotal = posts.totals ? Number(posts.totals.post_views) : posts.error ? null : [...byId.values()].reduce((sum, value) => sum + value, 0);
      const now = Date.now();

      setStats((current) => ({
        totalMessages: totalMessages.error ? current.totalMessages : totalMessages.count ?? 0,
        messagesThisWeek: weekMessages.error ? current.messagesThisWeek : weekMessages.count ?? 0,
        totalViews: totalViews.error ? current.totalViews : totalViews.count ?? 0,
        viewsToday: todayViews.error ? current.viewsToday : todayViews.count ?? 0,
        postViews: feedTotal ?? current.postViews,
        /* Lifetime impressions, live posts. A post is only in the feed for a week, so
           "how many are earning views right now" is the delta that means something
           next to a lifetime total — the web tile uses the same pair, and a
           "+N today" beside a lifetime sum would be two clocks in one number. */
        livePosts: posts.totals ? Number(posts.totals.live_posts) : posts.error ? current.livePosts : postRows.filter((row) => new Date(row.expires_at).getTime() > now).length,
      }));
      if (!messages.error) setRecent((messages.data ?? []) as RecentMessage[]);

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
        /* Any RPC failure — missing or broken — takes the fallback path rather
           than the error screen: the two client-readable series are still the
           truth about this week, and the tiles above carry the rest. */

        // Same pre-migration fallback as the web ActivityChart: show the two
        // client-readable series, never fabricate post-view or post-like data.
        const since = nextDays[0]?.date;
        if (since) {
          const [whispers, profileViews] = await Promise.all([
            supabase.from("messages").select("created_at").eq("recipient_id", userId).gte("created_at", since),
            supabase.from("profile_views").select("created_at").eq("profile_id", userId).gte("created_at", since),
          ]);
          for (const row of whispers.data ?? []) {
            const day = byDate.get(String(row.created_at).slice(0, 10));
            if (day) day.whispers += 1;
          }
          for (const row of (whispers.error || profileViews.error) ? [] : (profileViews.data ?? [])) {
            const day = byDate.get(String(row.created_at).slice(0, 10));
            if (day) day.profileViews += 1;
          }
        }
      }
      if (!alive.current) return;
      setDays(nextDays);
      setUpdatedAt(new Date());
    } catch (cause) {
      setError(safeErrorMessage(cause, "Analytics could not be loaded. Try again."));
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    const task = scheduleIdleTask(() => {
      void load();
    });
    return () => task.cancel();
  }, [load]);

  /* REALTIME POST VIEWS — the web dashboard's `stats-views-${uid}` channel, in
     the native idiom. The public-feed table is already in the realtime
     publication (the feed itself streams it), and `view_count` on the row is the
     absolute number the trigger maintains (202608030001_public_feed_metrics.sql),
     so a view counted anywhere in the app ticks this tile up within the second it
     happens. That is what "counting the way Twitter/X counts" actually means: the
     number under a post and the number on the analytics page are one counter, read
     twice — not a recount that has to catch up. */
  useEffect(() => {
    if (!userId) return;
    let aggregateTimer: ReturnType<typeof setTimeout> | null = null;
    const channel = supabase
      .channel(subscriptionTopic(`analytics-views-${userId}`))
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "public_feed_posts", filter: `author_id=eq.${userId}` },
        (payload) => {
          if (aggregateMode.current) {
            if (!aggregateTimer) aggregateTimer = setTimeout(() => {
              aggregateTimer = null;
              void supabase.rpc("my_feed_totals").then(({data,error}) => {
                if (alive.current && !error && data) setStats(current => ({...current,postViews:Number(data.post_views),livePosts:Number(data.live_posts)}));
              });
            }, 1000);
            return;
          }
          const row = payload.new as { id?: string; view_count?: number | null };
          if (!row.id || typeof row.view_count !== "number") return;
          const previous = postViewsById.current.get(row.id);
          /* The server is authoritative, and only ahead: a replayed or resent
             event must never walk a published count backwards. */
          if (previous === undefined || row.view_count > previous) {
            postViewsById.current.set(row.id, row.view_count);
            let total = 0;
            for (const value of postViewsById.current.values()) total += value;
            if (alive.current) setStats((current) => ({ ...current, postViews: total }));
          }
        }
      )
      .subscribe();
    return () => {
      if (aggregateTimer) clearTimeout(aggregateTimer);
      void supabase.removeChannel(channel);
    };
  }, [userId]);

  /* A whisper that arrives while this screen is open moves the tile immediately.
     Waiting for the reconciliation pass would make a received message read as
     "not counted yet", which is the other half of the complaint. */
  useEffect(() => {
    if (!userId) return;
    const channel = supabase
      .channel(subscriptionTopic(`analytics-whispers-${userId}`))
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `recipient_id=eq.${userId}` },
        () => {
          void load();
        }
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, load]);

  /* Reconciliation for a dropped socket — and never in the background. A
     foreground-only interval is the native equivalent of the web tab's
     `document.hidden` gate: same 120s budget, no battery spent on numbers
     nobody can see, and one refresh the moment the app comes back. */
  useEffect(() => {
    if (!userId) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer) return;
      timer = setInterval(() => void load(), RECONCILE_MS);
    };
    const stop = () => {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
    };
    start();
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        void load();
        start();
      } else {
        stop();
      }
    });
    return () => {
      stop();
      sub.remove();
    };
  }, [userId, load]);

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
        </View>
        <Pressable onPress={() => void load()} hitSlop={10} accessibilityLabel="Refresh analytics">
          <Ionicons name="refresh-outline" size={20} color={COLORS.cyan} />
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {loading ? (
          <AnalyticsSkeleton />
        ) : error ? (
          <ErrorState body={error} onRetry={() => void load()} />
        ) : (
          <>
            <View style={styles.statRow}>
              <MetricTile index={0} icon="chatbox-ellipses-outline" label="WHISPERS" value={stats.totalMessages} delta={`+${formatCount(stats.messagesThisWeek)} this week`} />
              <MetricTile index={1} icon="eye-outline" label="LINK VIEWS" value={stats.totalViews} delta={`+${formatCount(stats.viewsToday)} today`} />
              <MetricTile index={2} icon="stats-chart-outline" label="POST VIEWS" value={stats.postViews} delta={`+${formatCount(stats.livePosts)} post${stats.livePosts === 1 ? "" : "s"} live now`} />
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
                  onPress={() => returnToTab("notifications")}
                  style={styles.linkButton}
                >
                  <Text style={styles.link}>View all</Text>
                  <Ionicons name="arrow-forward" size={14} color={COLORS.cyan} />
                </Pressable>
              </View>
              {recent.length === 0 ? <EmptyState icon="mail-open-outline" title="No whispers yet" body="Your latest anonymous messages will appear here." /> : recent.map((message) => (
                <Pressable key={message.id} style={styles.messageRow} onPress={() => returnToTab("notifications", { messageId: message.id })}>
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
        <Text style={styles.metricValue} accessibilityLabel={`${label}: ${formatFullCount(value)}`}>{formatCount(value)}</Text>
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
