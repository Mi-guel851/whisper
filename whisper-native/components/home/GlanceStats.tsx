import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { compactCount } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { GLASS, useStyles } from "@/lib/theme";

/**
 * AT A GLANCE — the dashboard's three stat tiles, ported from
 * `components/StatsRow.tsx` (the `compact` variant the dashboard renders).
 *
 *   heading    "At a glance" lives in the section header, beside the
 *              "Your activity ↗" link (see the home screen)
 *   tile       edge-lit card, 14px radius, 14px padding
 *   label      9px uppercase eyebrow with its own glyph
 *   value      tabular, white, abbreviated
 *   delta      "+N this week" / "+N today" / "+N posts live now", in the
 *              theme's accent purple
 *
 * Each tile carries a jewel colour of its own, which is what the rim and the
 * delta inherit: violet for whispers, cyan for link views, blue for post
 * views. Edge lighting in the browser is a moving conic highlight; here it is
 * the same palette painted flat, because the native audit keeps controls and
 * cards free of animated shadow rasterisation.
 *
 * The numbers are real reads — the same queries `StatsRow` makes — and the
 * deltas keep the web's own wording.
 */

const TILES = [
  { key: "whispers", label: "Whispers", icon: "chatbubble-outline", jewel: "#a855f7" },
  { key: "link", label: "Link views", icon: "eye-outline", jewel: "#22d3ee" },
  { key: "post", label: "Post views", icon: "stats-chart-outline", jewel: "#3b82f6" },
] as const;

export function GlanceStats({ userId }: { userId: string }) {
  const styles = useStyles(makeStyles);
  const [stats, setStats] = useState({ whispers: 0, week: 0, linkViews: 0, today: 0, postViews: 0, livePosts: 0 });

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

  const values = {
    whispers: { value: compactCount(stats.whispers), delta: `+${stats.week.toLocaleString()} this week` },
    link: { value: compactCount(stats.linkViews), delta: `+${stats.today.toLocaleString()} today` },
    post: {
      value: compactCount(stats.postViews),
      delta: `+${stats.livePosts.toLocaleString()} ${stats.livePosts === 1 ? "post live now" : "posts live now"}`,
    },
  } as const;

  return (
    <View style={styles.grid}>
      {TILES.map((tile) => {
        const entry = values[tile.key];
        return (
          <View
            key={tile.key}
            style={[styles.tile, { borderColor: GLASS.tint === "dark" ? "rgba(255,255,255,0.10)" : "rgba(22,23,44,0.10)" }]}
          >
            {/* The tile's jewel: a corner wash in the colour its label and delta
                both read, so the three tiles stay distinguishable at a glance. */}
            <View pointerEvents="none" style={[styles.wash, { backgroundColor: tile.jewel, opacity: GLASS.tint === "dark" ? 0.10 : 0.08 }]} />

            <View style={styles.eyebrow}>
              <Ionicons name={tile.icon} size={13} color={tile.jewel} />
              <Text style={styles.label} numberOfLines={1}>{tile.label.toUpperCase()}</Text>
            </View>

            <Text allowFontScaling={false} style={styles.value} numberOfLines={1}>{entry.value}</Text>
            <Text style={[styles.delta, { color: tile.jewel }]} numberOfLines={2}>{entry.delta}</Text>
          </View>
        );
      })}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    grid: { flexDirection: "row", gap: 7 },
    tile: {
      flex: 1,
      minWidth: 0,
      overflow: "hidden",
      borderRadius: 14,
      borderWidth: 1,
      padding: 12,
      backgroundColor: "#13131f",
    },
    wash: { position: "absolute", top: -30, right: -30, width: 90, height: 90, borderRadius: 45 },
    eyebrow: { flexDirection: "row", alignItems: "center", gap: 6 },
    label: { flexShrink: 1, fontSize: 9, fontWeight: "700", letterSpacing: 0.9, color: "#a1a1aa" },
    value: { marginTop: 8, fontSize: 24, fontWeight: "800", letterSpacing: -0.6, color: "#ffffff", fontVariant: ["tabular-nums"] },
    delta: { marginTop: 5, fontSize: 11, fontWeight: "600", lineHeight: 15 },
  });
