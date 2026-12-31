"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Triangle } from "lucide-react";

import { supabase } from "@/lib/supabase/client";
import { peekSwr, writeSwr, swrFresh, swrKey } from "@/lib/swrCache";

/**
 * SECTION 2 — THE STATS ROW (web twin of the native tiles).
 *
 * Three cards drawn like a market ticker, in the dashboard's own tokens:
 *
 *   value      the live total, big and tabular
 *   delta      a crypto-style caret beside the value — green when today is
 *              ahead of yesterday, red when it is behind, a muted dash when
 *              flat. Small on purpose: it annotates the number, never
 *              competes with it.
 *   week       seven slim bars, one per day, oldest to today — the reference
 *              card's sparkline shape in the brand violet, each bar's opacity
 *              riding its share of the week
 *   label      the metric's name, muted, underneath
 *
 *   Messages received  count(messages where recipient_id = me)
 *   Link visits        count(profile_views where profile_id = me) — the row the
 *                      public link page writes on every visit
 *   Whispers sent      see WHISPERS SENT below
 *
 * LIVE: totals and weeks reload whenever realtime reports an INSERT on
 * `messages` addressed to this user, or on `profile_views` for them; a
 * deployment whose publication omits those tables simply never fires and the
 * first read stands.
 */

type Stats = {
  received: number;
  receivedWeek: number[];
  visits: number;
  visitsWeek: number[];
  sent: number;
};

const EMPTY_WEEK = [0, 0, 0, 0, 0, 0, 0];
const EMPTY: Stats = { received: 0, receivedWeek: EMPTY_WEEK, visits: 0, visitsWeek: EMPTY_WEEK, sent: 0 };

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

  const [received, receivedRows, visits, visitsRows] = await Promise.all([
    supabase.from("messages").select("id", { count: "exact", head: true }).eq("recipient_id", userId),
    supabase.from("messages").select("created_at").eq("recipient_id", userId).gte("created_at", since),
    supabase.from("profile_views").select("id", { count: "exact", head: true }).eq("profile_id", userId),
    supabase.from("profile_views").select("created_at").eq("profile_id", userId).gte("created_at", since),
  ]);

  return {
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
  if (value === 0) {
    return <span className="text-[10px] font-extrabold text-[var(--theme-text-muted)]">—</span>;
  }
  const rising = value > 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[10px] font-extrabold tabular-nums ${
        rising ? "text-[#22c55e]" : "text-[#ef4444]"
      }`}
      aria-label={`${rising ? "up" : "down"} ${Math.abs(value)} today`}
    >
      {/* A filled caret, exactly like a market ticker's; flipped when falling. */}
      <Triangle size={9} fill="currentColor" strokeWidth={0} className={rising ? "" : "rotate-180"} />
      {Math.abs(value)}
    </span>
  );
}

/** The seven-day sparkline: slim violet bars, opacity riding each day's share. */
function WeekBars({ values }: { values: number[] }) {
  const max = Math.max(...values, 1);
  return (
    <span className="mt-2.5 flex h-7 items-end gap-[3px]" aria-hidden>
      {values.map((value, index) => {
        const share = value / max;
        return (
          <span
            key={index}
            className="min-w-0 flex-1 rounded-[2px] bg-[var(--theme-accent-purple)]"
            style={{ height: `${4 + Math.round(share * 24)}px`, opacity: 0.3 + 0.7 * share }}
          />
        );
      })}
    </span>
  );
}

export default function HomeStatsRow({ userId }: { userId: string }) {
  const [seed] = useState(() => peekSwr<Stats>(swrKey(userId, "home-stats")));
  const [stats, setStats] = useState<Stats>(seed?.value ?? EMPTY);
  const loadingRef = useRef(false);

  const load = useCallback(async (force = false) => {
    if (loadingRef.current) return;
    const cached = peekSwr<Stats>(swrKey(userId, "home-stats"));
    if (!force && cached && swrFresh(cached, "list")) {
      setStats(cached.value);
      return;
    }
    loadingRef.current = true;
    try {
      const patch = await readStats(userId);
      setStats((current) => {
        const next = {
          received: patch.received ?? current.received,
          receivedWeek: patch.receivedWeek ?? current.receivedWeek,
          visits: patch.visits ?? current.visits,
          visitsWeek: patch.visitsWeek ?? current.visitsWeek,
          sent: current.sent,
        };
        writeSwr(swrKey(userId, "home-stats"), next);
        return next;
      });
    } finally {
      loadingRef.current = false;
    }
  }, [userId]);

  useEffect(() => {
    void load();

    /* One channel, two tables; a trailing timer coalesces bursts so a link
       going round a group chat costs one reload, not ten. */
    let reload: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (reload) return;
      reload = setTimeout(() => {
        reload = null;
        void load(true);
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

  /**
   * WHISPERS SENT — TODO(server aggregate).
   *
   * The brief asks for `count(messages where sender_id = me)`. This deployment
   * deliberately cannot answer that: `whisper_discard_client_sender_context`
   * (202610210009_trusted_whisper_hints.sql) nulls every sender column on
   * INSERT and the same migration revokes SELECT on them — a whisper's sender
   * being unknowable is the product. Until a security-definer RPC counts a
   * sender's own sends from a source the server trusts, the tile renders 0
   * with a flat week rather than a number the database cannot stand behind.
   */
  const tiles = [
    { key: "received", value: stats.received, week: stats.receivedWeek, label: "Messages received" },
    { key: "visits", value: stats.visits, week: stats.visitsWeek, label: "Link visits" },
    { key: "sent", value: stats.sent, week: EMPTY_WEEK, label: "Whispers sent" },
  ] as const;

  return (
    <div className="home-stats-row grid w-full grid-cols-3 gap-2" aria-label="Your activity at a glance">
      {tiles.map((tile) => (
        <div
          key={tile.key}
          className="min-w-0 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-card)] p-3"
        >
          <span className="flex items-center gap-1.5">
            <span className="min-w-0 flex-shrink text-[20px] font-extrabold leading-tight tracking-[-0.01em] text-[var(--theme-text)] tabular-nums">
              {tile.value}
            </span>
            <Delta value={dayDelta(tile.week)} />
          </span>
          <WeekBars values={tile.week} />
          <span className="mt-2 block truncate text-[11px] font-semibold leading-snug text-[var(--theme-text-muted)]">
            {tile.label}
          </span>
        </div>
      ))}
    </div>
  );
}
