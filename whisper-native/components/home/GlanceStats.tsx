import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { BlurView } from "expo-blur";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { BLUR_METHOD } from "@/lib/blur";
import { compactCount } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { COLORS, GLASS, useStyles } from "@/lib/theme";

/**
 * AT A GLANCE — the three dashboard tiles, ported from the web's
 * `components/StatsRow.tsx` compact variant: Whispers (received), Link Views
 * (profile views), Post Views (feed impressions).
 *
 * The queries are the web's exact reads: head counts on `messages` and
 * `profile_views`, and a column sum on `public_feed_posts.view_count` — the
 * view_count column is denormalised onto the post by a trigger, so the sum is
 * the cheap part. Deltas follow the web's semantics: whispers "+N this week",
 * link views "+N today", post views "+N live now" (a post only lives 24h, so
 * how many are earning right now is the actionable number).
 */
export function GlanceStats({ userId }: { userId: string }) {
  const styles = useStyles(makeStyles);
  const [stats, setStats] = useState({ whispers: 0, week: 0, linkViews: 0, today: 0, postViews: 0, livePosts: 0 });
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      if (!userId) return;
      const now = new Date();
      const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

      const [totalMsg, weekMsg, totalViews, todayViews, feedPosts] = await Promise.all([
        supabase.from("messages").select("id", { count: "exact", head: true }).eq("recipient_id", userId),
        supabase.from("messages").select("id", { count: "exact", head: true }).eq("recipient_id", userId).gte("created_at", weekAgo.toISOString()),
        supabase.from("profile_views").select("id", { count: "exact", head: true }).eq("profile_id", userId),
        supabase.from("profile_views").select("id", { count: "exact", head: true }).eq("profile_id", userId).gte("created_at", todayStart.toISOString()),
        supabase.from("public_feed_posts").select("id,view_count,expires_at").eq("author_id", userId),
      ]);

      if (cancelled) return;
      const feedRows = (feedPosts.data ?? []) as { id: string; view_count: number | null; expires_at: string }[];
      const nowMs = Date.now();
      setStats({
        whispers: totalMsg.error ? 0 : totalMsg.count ?? 0,
        week: weekMsg.error ? 0 : weekMsg.count ?? 0,
        linkViews: totalViews.error ? 0 : totalViews.count ?? 0,
        today: todayViews.error ? 0 : todayViews.count ?? 0,
        postViews: feedPosts.error ? 0 : feedRows.reduce((sum, row) => sum + (row.view_count ?? 0), 0),
        livePosts: feedPosts.error ? 0 : feedRows.filter((row) => new Date(row.expires_at).getTime() > nowMs).length,
      });
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const tiles = [
    {
      icon: "chatbubble-outline" as const,
      label: "WHISPERS",
      value: compactCount(stats.whispers),
      delta: `+${stats.week} this week`,
    },
    {
      icon: "eye-outline" as const,
      label: "LINK VIEWS",
      value: compactCount(stats.linkViews),
      delta: `+${stats.today} today`,
    },
    {
      icon: "stats-chart-outline" as const,
      label: "POST VIEWS",
      value: compactCount(stats.postViews),
      delta: `+${stats.livePosts} ${stats.livePosts === 1 ? "post" : "posts"} live now`,
    },
  ];

  return (
    <View style={styles.grid}>
      {tiles.map((tile) => (
        <BlurView key={tile.label} intensity={GLASS.card.intensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.tile}>

          <View style={styles.tileTop}>
            <Ionicons name={tile.icon} size={12} color={COLORS.subtle} />
            <Text style={styles.tileLabel} numberOfLines={1}>{tile.label}</Text>
          </View>
          <Text allowFontScaling={false} style={styles.tileValue} numberOfLines={1}>{tile.value}</Text>
          <Text style={styles.tileDelta} numberOfLines={1}>{tile.delta}</Text>
        </BlurView>
      ))}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    grid: { flexDirection: "row", gap: 10 },
    tile: {
      flex: 1,
      borderRadius: 20,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: GLASS.card.border,
      backgroundColor: GLASS.card.bg,
      padding: 12,
      gap: 4,
      minHeight: 86,
    },
    tileTop: { flexDirection: "row", alignItems: "center", gap: 5 },
    tileLabel: { color: COLORS.subtle, fontSize: 9.5, fontWeight: "800", letterSpacing: 0.8, flex: 1 },
    tileValue: { color: COLORS.text, fontSize: 26, fontWeight: "900" },
    tileDelta: { color: COLORS.cyan, fontSize: 10.5, fontWeight: "700" },
  });
