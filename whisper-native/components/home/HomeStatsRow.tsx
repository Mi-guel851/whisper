import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";

import { FrostPanel } from "@/components/glass/FrostPanel";
import { supabase } from "@/lib/supabase";
import { COLORS, useStyles } from "@/lib/theme";

/**
 * SECTION 2 — THE STATS ROW.
 *
 * Three equal tiles under the hero, exactly the three numbers a Whisper account
 * cares about:
 *
 *   Messages received  count(messages where recipient_id = me)
 *                      trend: "↑ N new" in green, N = unread (is_read = false)
 *   Link visits        count(profile_views where profile_id = me) — the row the
 *                      public link page writes on every visit
 *                      trend: "↑ N today" in green
 *   Whispers sent      see WHISPERS SENT below — neutral, "—" trend
 *
 * LIVE: the counts reload on focus and again whenever realtime reports an
 * INSERT on `messages` addressed to this user (or a `profile_views` INSERT, on
 * deployments that publish it). The channel degrades quietly: a database
 * without those tables in the publication simply never fires, and the focus
 * refresh still keeps the row honest.
 */

type Stats = {
  received: number;
  unread: number;
  visits: number;
  visitsToday: number;
  sent: number;
};

const EMPTY: Stats = { received: 0, unread: 0, visits: 0, visitsToday: 0, sent: 0 };

async function readCounts(userId: string): Promise<Partial<Stats>> {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  const [received, unread, visits, visitsToday] = await Promise.all([
    supabase.from("messages").select("id", { count: "exact", head: true }).eq("recipient_id", userId),
    supabase
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("recipient_id", userId)
      .eq("is_read", false),
    supabase.from("profile_views").select("id", { count: "exact", head: true }).eq("profile_id", userId),
    supabase
      .from("profile_views")
      .select("id", { count: "exact", head: true })
      .eq("profile_id", userId)
      .gte("created_at", todayStart.toISOString()),
  ]);

  return {
    received: received.error ? undefined : received.count ?? 0,
    unread: unread.error ? undefined : unread.count ?? 0,
    visits: visits.error ? undefined : visits.count ?? 0,
    visitsToday: visitsToday.error ? undefined : visitsToday.count ?? 0,
  };
}

export function HomeStatsRow({ userId }: { userId: string | null }) {
  const styles = useStyles(makeStyles);
  const [stats, setStats] = useState<Stats>(EMPTY);
  const loadingRef = useRef(false);

  const merge = useCallback((patch: Partial<Stats>) => {
    setStats((current) => {
      const next = { ...current };
      for (const [key, value] of Object.entries(patch) as [keyof Stats, number | undefined][]) {
        if (typeof value === "number") next[key] = value;
      }
      return next;
    });
  }, []);

  const load = useCallback(async () => {
    if (!userId || loadingRef.current) return;
    loadingRef.current = true;
    try {
      merge(await readCounts(userId));
    } finally {
      loadingRef.current = false;
    }
  }, [userId, merge]);

  useEffect(() => {
    if (!userId) {
      setStats(EMPTY);
      return;
    }
    void load();

    /* One channel, two tables: a new whisper or a new link visit both mean the
       row is stale. Coalesce bursts (a share going round a group chat) with a
       short trailing timer so ten inserts cost one reload, not ten. */
    let reload: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (reload) return;
      reload = setTimeout(() => {
        reload = null;
        void load();
      }, 600);
    };
    const channel = supabase
      .channel(`home-stats-${userId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `recipient_id=eq.${userId}` },
        schedule
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "profile_views", filter: `profile_id=eq.${userId}` },
        schedule
      )
      .subscribe();

    return () => {
      if (reload) clearTimeout(reload);
      void supabase.removeChannel(channel);
    };
  }, [userId, load]);

  /* Re-read on every return to the tab: realtime covers inserts, focus covers
     everything that happened while Home was unmounted. */
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  /**
   * WHISPERS SENT — TODO(server aggregate).
   *
   * The brief asks for `count(messages where sender_id = me)`. This deployment
   * deliberately cannot answer that: `whisper_discard_client_sender_context`
   * (202610210009_trusted_whisper_hints.sql) nulls every sender column on
   * INSERT and the same migration revokes SELECT on them, because a whisper's
   * sender being unknowable is the product. Until a security-definer RPC
   * exists that counts a sender's own sends from a source the server trusts
   * (the send route's own ledger), the tile renders 0 rather than a number the
   * database cannot stand behind.
   */
  const tiles = [
    {
      key: "received",
      value: stats.received,
      label: "Messages received",
      trend: stats.unread > 0 ? `↑ ${stats.unread} new` : "—",
      trendColor: stats.unread > 0 ? COLORS.success : COLORS.subtle,
    },
    {
      key: "visits",
      value: stats.visits,
      label: "Link visits",
      trend: stats.visitsToday > 0 ? `↑ ${stats.visitsToday} today` : "—",
      trendColor: stats.visitsToday > 0 ? COLORS.success : COLORS.subtle,
    },
    {
      key: "sent",
      value: stats.sent,
      label: "Whispers sent",
      trend: "—",
      trendColor: COLORS.subtle,
    },
  ] as const;

  return (
    <View style={styles.grid}>
      {tiles.map((tile) => (
        <FrostPanel key={tile.key} variant="subtle" style={[styles.tile, { borderColor: COLORS.border }]}>
          <Text allowFontScaling={false} style={styles.value} numberOfLines={1}>
            {tile.value}
          </Text>
          <Text style={styles.label} numberOfLines={2}>
            {tile.label}
          </Text>
          <Text style={[styles.trend, { color: tile.trendColor }]} numberOfLines={1}>
            {tile.trend}
          </Text>
        </FrostPanel>
      ))}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    grid: { flexDirection: "row", gap: 8 },
    tile: {
      flex: 1,
      minWidth: 0,
      overflow: "hidden",
      borderRadius: 16,
      borderWidth: 1,
      padding: 12,
      gap: 3,
    },
    value: { fontSize: 20, fontWeight: "800", letterSpacing: -0.5, color: COLORS.text, fontVariant: ["tabular-nums"] },
    label: { fontSize: 11, fontWeight: "600", lineHeight: 14, color: COLORS.muted },
    trend: { fontSize: 11, fontWeight: "700", lineHeight: 14 },
  });
