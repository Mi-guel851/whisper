"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { supabase } from "@/lib/supabase/client";

/**
 * SECTION 2 — THE STATS ROW (web twin of the native tiles).
 *
 *   Messages received  count(messages where recipient_id = me)
 *                      trend "↑ N new" in green, N = unread (is_read = false)
 *   Link visits        count(profile_views where profile_id = me) — the row the
 *                      public link page writes on every visit
 *                      trend "↑ N today" in green
 *   Whispers sent      see WHISPERS SENT below — neutral, "—" trend
 *
 * LIVE: counts reload whenever realtime reports an INSERT on `messages`
 * addressed to this user, or on `profile_views` for them; a deployment whose
 * publication omits those tables simply never fires and the first read stands.
 * Same card tokens as the rest of the dashboard: `--theme-card`, one
 * `--theme-border` hairline, 16px radius, no elevation.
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

export default function HomeStatsRow({ userId }: { userId: string }) {
  const [stats, setStats] = useState<Stats>(EMPTY);
  const loadingRef = useRef(false);

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      const patch = await readCounts(userId);
      setStats((current) => ({
        received: patch.received ?? current.received,
        unread: patch.unread ?? current.unread,
        visits: patch.visits ?? current.visits,
        visitsToday: patch.visitsToday ?? current.visitsToday,
        sent: current.sent,
      }));
    } finally {
      loadingRef.current = false;
    }
  }, [userId]);

  useEffect(() => {
    let cancelled = false;
    if (!cancelled) void load();

    /* One channel, two tables; a trailing timer coalesces bursts so a link
       going round a group chat costs one reload, not ten. */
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
      cancelled = true;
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
   * rather than a number the database cannot stand behind.
   */
  const tiles = [
    {
      key: "received",
      value: stats.received,
      label: "Messages received",
      trend: stats.unread > 0 ? `↑ ${stats.unread} new` : "—",
      green: stats.unread > 0,
    },
    {
      key: "visits",
      value: stats.visits,
      label: "Link visits",
      trend: stats.visitsToday > 0 ? `↑ ${stats.visitsToday} today` : "—",
      green: stats.visitsToday > 0,
    },
    {
      key: "sent",
      value: stats.sent,
      label: "Whispers sent",
      trend: "—",
      green: false,
    },
  ] as const;

  return (
    <div className="mx-auto grid w-full max-w-[480px] grid-cols-3 gap-2" aria-label="Your activity at a glance">
      {tiles.map((tile) => (
        <div
          key={tile.key}
          className="min-w-0 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-card)] p-3"
        >
          <span className="block text-[20px] font-extrabold leading-tight tracking-[-0.01em] text-[var(--theme-text)] tabular-nums">
            {tile.value}
          </span>
          <span className="mt-0.5 block text-[11px] font-semibold leading-snug text-[var(--theme-text-muted)]">
            {tile.label}
          </span>
          <span
            className={`mt-0.5 block text-[11px] font-bold leading-snug ${
              tile.green ? "text-[#22c55e]" : "text-[var(--theme-text-muted)]"
            }`}
          >
            {tile.trend}
          </span>
        </div>
      ))}
    </div>
  );
}
