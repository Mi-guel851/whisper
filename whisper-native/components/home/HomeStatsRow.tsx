import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";

import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { FrostPanel } from "@/components/glass/FrostPanel";
import { supabase } from "@/lib/supabase";
import { COLORS, useStyles } from "@/lib/theme";
import { scheduleUiWork } from "@/lib/uiWork";
import { formatCount } from "@/lib/format";
import { subscribePostgres } from "@/lib/realtimeDispatch";
import { createFocusGate } from "@/lib/focusGateCore";
import { shouldRevalidate } from "@/lib/freshness";

/**
 * SECTION 2 — THE STATS ROW.
 *
 * Three frosted tiles under the hero, drawn like a market ticker:
 *
 *   value      the live total, big and tabular
 *   delta      a crypto-style caret beside the value — green when today is
 *              ahead of yesterday, red when it is behind, a muted dash when
 *              flat. Small on purpose: it annotates the number, it never
 *              competes with it.
 *   week       seven slim bars, one per day, oldest to today — the same
 *              sparkline shape as the reference card, painted in the brand
 *              violet with each bar's opacity riding its share of the week
 *   label      the metric's name, muted, underneath
 *
 *   Messages received  count(messages where recipient_id = me)
 *   Link visits        count(profile_views where profile_id = me) — the row the
 *                      public link page writes on every visit
 *   Whispers sent      see WHISPERS SENT below
 *
 * LIVE: totals and weeks reload on focus and again whenever realtime reports
 * an INSERT on `messages` addressed to this user (or a `profile_views` INSERT,
 * on deployments that publish it). The channel degrades quietly: a database
 * without those tables in the publication simply never fires, and the focus
 * refresh still keeps the row honest.
 */

type Stats = {
  received: number;
  receivedWeek: number[];
  visits: number;
  visitsWeek: number[];
  sent: number | null;
  sentWeek: number[];
};

const EMPTY: Stats = { received: 0, receivedWeek: [0, 0, 0, 0, 0, 0, 0], visits: 0, visitsWeek: [0, 0, 0, 0, 0, 0, 0], sent: null, sentWeek: [0, 0, 0, 0, 0, 0, 0] };

const DAY_MS = 86_400_000;

/** Seven day-buckets, oldest first, index 6 = today, from raw created_at rows. */
function weekBuckets(rows: { created_at: string }[]): number[] {
  const days = [0, 0, 0, 0, 0, 0, 0];
  const startToday = new Date();
  startToday.setHours(0, 0, 0, 0);
  for (const row of rows) {
    const index = 6 - Math.floor((startToday.getTime() - new Date(row.created_at).getTime()) / DAY_MS);
    if (index >= 0 && index < 7) days[index] += 1;
  }
  return days;
}

async function readStats(userId: string): Promise<Partial<Stats>> {
  const weekAgo = new Date();
  weekAgo.setHours(0, 0, 0, 0);
  weekAgo.setDate(weekAgo.getDate() - 6);
  const since = weekAgo.toISOString();

  const [received, receivedRows, visits, visitsRows, sent] = await Promise.all([
    supabase.from("messages").select("id", { count: "exact", head: true }).eq("recipient_id", userId),
    supabase.from("messages").select("created_at").eq("recipient_id", userId).gte("created_at", since),
    supabase.from("profile_views").select("id", { count: "exact", head: true }).eq("profile_id", userId),
    supabase.from("profile_views").select("created_at").eq("profile_id", userId).gte("created_at", since),
    supabase.rpc("my_whisper_send_totals"),
  ]);

  return {
    sent: sent.error ? undefined : Number(sent.data?.total ?? 0),
    sentWeek: sent.error ? undefined : sent.data?.week ?? [0, 0, 0, 0, 0, 0, 0],
    received: received.error ? undefined : received.count ?? 0,
    receivedWeek: received.error ? undefined : weekBuckets((receivedRows.data ?? []) as { created_at: string }[]),
    visits: visits.error ? undefined : visits.count ?? 0,
    visitsWeek: visits.error ? undefined : weekBuckets((visitsRows.data ?? []) as { created_at: string }[]),
  };
}

/** Today minus yesterday — the ticker's one-day movement. */
function dayDelta(week: number[]): number {
  return week[6] - week[5];
}

function Delta({ value }: { value: number }) {
  const styles = useStyles(makeStyles);
  if (value === 0) {
    return (
      <View style={styles.delta}>
        <Text style={[styles.deltaText, { color: COLORS.subtle }]}>—</Text>
      </View>
    );
  }
  const rising = value > 0;
  const color = rising ? COLORS.success : COLORS.danger;
  return (
    <View style={styles.delta} accessibilityLabel={`${rising ? "up" : "down"} ${Math.abs(value)} today`}>
      <Ionicons name={rising ? "caret-up" : "caret-down"} size={10} color={color} />
      <Text style={[styles.deltaText, { color }]}>{Math.abs(value)}</Text>
    </View>
  );
}

/** The seven-day sparkline: slim violet bars, opacity riding each day's share. */
function WeekBars({ values }: { values: number[] }) {
  const styles = useStyles(makeStyles);
  const max = Math.max(...values, 1);
  return (
    <View style={styles.bars} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {values.map((value, index) => {
        const share = value / max;
        return (
          <View
            key={index}
            style={[
              styles.bar,
              {
                height: 4 + Math.round(share * 24),
                opacity: 0.3 + 0.7 * share,
              },
            ]}
          />
        );
      })}
    </View>
  );
}

export function HomeStatsRow({ userId }: { userId: string | null }) {
  const styles = useStyles(makeStyles);
  const [stats, setStats] = useState<Stats>(EMPTY);
  const loadingRef = useRef<string | null>(null);
  const focused = useRef(false);
  const focusGateRef = useRef(createFocusGate());
  const loadedAtRef = useRef(0);
  const owner = useRef(userId); owner.current = userId;

  const merge = useCallback((patch: Partial<Stats>) => {
    setStats((current) => ({
      received: patch.received ?? current.received,
      receivedWeek: patch.receivedWeek ?? current.receivedWeek,
      visits: patch.visits ?? current.visits,
      visitsWeek: patch.visitsWeek ?? current.visitsWeek,
      sent: patch.sent ?? current.sent,
      sentWeek: patch.sentWeek ?? current.sentWeek,
    }));
  }, []);

  const load = useCallback(async () => {
    if (!userId || !focused.current || loadingRef.current === userId) return;
    loadingRef.current = userId;
    try {
      const result = await readStats(userId);
      if (owner.current === userId && focused.current) { loadedAtRef.current = Date.now(); merge(result); }
    } finally {
      if (loadingRef.current === userId) loadingRef.current = null;
    }
  }, [userId, merge]);

  useEffect(() => {
    if (!userId) {
      setStats(EMPTY);
      return;
    }
    setStats(EMPTY);

    /* One channel, two tables: a new whisper or a new link visit both mean the
       row is stale. Coalesce bursts (a share going round a group chat) with a
       short trailing timer so ten inserts cost one reload, not ten. */
    let reload: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      /* Blurred home tab: mark dirty, reconcile once on focus instead of
         reloading stats nobody can see (phase 4 focus gate). */
      if (!focusGateRef.current.noteEvent()) return;
      if (reload || !focused.current) return;
      reload = setTimeout(() => {
        reload = null;
        void load();
      }, 600);
    };
    /* Shared dispatch: messages-recipient is the sync/badge binding. */
    const stops = [
      subscribePostgres({ table: "messages", filter: `recipient_id=eq.${userId}` },
        (payload) => { if (payload.eventType === "INSERT") schedule(); }),
      subscribePostgres({ table: "profile_views", event: "INSERT", filter: `profile_id=eq.${userId}` }, schedule),
      subscribePostgres({ table: "whisper_send_daily", filter: `user_id=eq.${userId}` }, schedule),
    ];

    return () => {
      if (reload) clearTimeout(reload);
      for (const stop of stops) stop();
    };
  }, [userId, load]);

  /* Re-read on return only when something changed while blurred or the
     numbers are stale: realtime covers inserts while focused, the dirty
     gate covers blurred arrivals, and a 60s freshness window covers the
     rest — tab-hopping no longer reloads three stat queries per hop. */
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      const wasDirty = focusGateRef.current.setFocused(true);
      const task = scheduleUiWork(() => {
        if (wasDirty || shouldRevalidate(loadedAtRef.current, 60_000)) void load();
      });
      return () => { focused.current = false; focusGateRef.current.setFocused(false); task.cancel(); };
    }, [load])
  );

  // Signed-in successful sends tracked privately from migration deployment.
  const tiles = [
    { key: "received", value: stats.received, week: stats.receivedWeek, label: "Messages received" },
    { key: "visits", value: stats.visits, week: stats.visitsWeek, label: "Link visits" },
    { key: "sent", value: stats.sent, week: stats.sentWeek, label: "Whispers sent" },
  ] as const;

  return (
    <View style={styles.grid}>
      {tiles.map((tile) => (
        <FrostPanel key={tile.key} variant="subtle" style={[styles.tile, { borderColor: COLORS.border }]}>
          <View style={styles.valueRow}>
            <Text allowFontScaling={false} style={styles.value} numberOfLines={1}>
              {tile.value === null ? "—" : formatCount(tile.value)}
            </Text>
            <Delta value={dayDelta([...tile.week])} />
          </View>
          <WeekBars values={[...tile.week]} />
          <Text style={styles.label} numberOfLines={1}>
            {tile.label}
          </Text>
          {tile.key === "sent" ? <Text style={styles.label}>Since tracking began</Text> : null}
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
    },
    valueRow: { flexDirection: "row", alignItems: "center", gap: 5 },
    value: {
      flexShrink: 1,
      fontSize: 20,
      fontWeight: "800",
      letterSpacing: -0.5,
      color: COLORS.text,
      fontVariant: ["tabular-nums"],
    },
    /* The ticker: caret + one-day movement, kept deliberately smaller than the
       label so the value stays the tile's loudest ink. */
    delta: { flexDirection: "row", alignItems: "center", gap: 1 },
    deltaText: { fontSize: 10, fontWeight: "800", fontVariant: ["tabular-nums"] },
    bars: { flexDirection: "row", alignItems: "flex-end", gap: 3, height: 28, marginTop: 10 },
    bar: { flex: 1, minWidth: 0, borderRadius: 2, backgroundColor: COLORS.violet },
    label: { marginTop: 8, fontSize: 11, fontWeight: "600", lineHeight: 14, color: COLORS.muted },
  });

