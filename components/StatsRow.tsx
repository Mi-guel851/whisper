"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { MessageSquare, Eye, BarChart3 } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { getCachedSession } from "@/lib/supabase/session";
import EdgeLitCard from "./EdgeLitCard";
import AnimatedCounter from "./AnimatedCounter";
import { Skeleton } from "./Skeleton";
import { staggerContainer, staggerItem, tween } from "@/lib/motion";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";

/* Realtime is the normal update path. This only reconciles a dropped socket and
   must not wake the database every four seconds for ambient dashboard numbers. */
const REFRESH_MS = 120_000;

type Stats = {
  totalMessages: number;
  messagesThisWeek: number;
  totalViews: number;
  viewsToday: number;
  /** Impressions across every public-feed post this user has written. */
  postViews: number;
  /** Posts currently alive in the week-long feed window. */
  livePosts: number;
};

const EMPTY: Stats = {
  totalMessages: 0,
  messagesThisWeek: 0,
  totalViews: 0,
  viewsToday: 0,
  postViews: 0,
  livePosts: 0,
};

export default function StatsRow({
  variant = "default",
  initialUserId,
  live = true,
}: {
  variant?: "default" | "compact";
  initialUserId?: string;
  /** Disable local channels when a parent surface already owns live engagement. */
  live?: boolean;
} = {}) {
  const [stats, setStats] = useState<Stats>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState<string | null>(initialUserId ?? null);
  const reduced = useSafeReducedMotion();

  /**
   * Absolute view_count per one of the author's posts, seeded from the initial
   * read and kept current by the realtime subscription below. The dashboard's
   * "Post Views" total is just the sum of this map, so it reads from the exact
   * same `view_count` column the public feed shows — the two surfaces cannot
   * disagree, and both update live.
   */
  const postViewsById = useRef<Map<string, number>>(new Map());

  // Guards against a slow poll resolving after unmount.
  const aggregateMode = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async (uid: string) => {
    const weekAgo = new Date();
    weekAgo.setDate(weekAgo.getDate() - 7);
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const [
      totalMsg,
      weekMsg,
      totalView,
      todayView,
      feedPosts,
    ] = await Promise.all([
      /* Counts select a single granted column, not `*`: 202609070001 revokes
         the sender_* hint columns on messages from browser roles, and reads on
         a column-privileged table must name their columns — a bare `SELECT *`
         is rejected outright (or, when PostgREST prunes it, silently depends on
         the grant set). This count only needs `id`. */
      supabase
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("recipient_id", uid),
      supabase
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("recipient_id", uid)
        .gte("created_at", weekAgo.toISOString()),
      supabase
        .from("profile_views")
        .select("id", { count: "exact", head: true })
        .eq("profile_id", uid),
      supabase
        .from("profile_views")
        .select("id", { count: "exact", head: true })
        .eq("profile_id", uid)
        .gte("created_at", todayStart.toISOString()),
      // Aggregate on the server: totals must cover authors with more than
      // PostgREST's default 1,000-row response limit.
      (async () => {
        const totals = await supabase.rpc("my_feed_totals");
        if (!totals.error && totals.data) return { data: [], error: null, totals: totals.data as { post_views: number; live_posts: number } };
        const rows = await supabase.from("public_feed_posts").select("id,view_count,expires_at").eq("author_id", uid);
        return { ...rows, totals: null };
      })(),
    ]);

    if (!alive.current) return;

    /* A missing table or column resolves with `data: null` and an error rather
       than throwing, so both degrade gracefully. Rather than blanking tiles on
       a transient failure (which makes a working number read as zero), each
       figure is only overwritten when its own query answered; the previous
       value stands in until the next poll. */
    aggregateMode.current = Boolean(feedPosts.totals);
    const feedRows = (feedPosts.data ?? []) as {
      id: string;
      view_count: number | null;
      expires_at: string;
    }[];

    // Seed the per-post absolute view counts for realtime updates.
    const byId = postViewsById.current;
    byId.clear();
    for (const row of feedRows) byId.set(row.id, row.view_count ?? 0);

    const feedTotal = feedPosts.totals ? Number(feedPosts.totals.post_views) : feedPosts.error
      ? null
      : feedRows.reduce((sum, row) => sum + (row.view_count ?? 0), 0);
    const now = Date.now();

    setStats((current) => ({
      totalMessages: totalMsg.error ? current.totalMessages : totalMsg.count || 0,
      messagesThisWeek: weekMsg.error ? current.messagesThisWeek : weekMsg.count || 0,
      totalViews: totalView.error ? current.totalViews : totalView.count || 0,
      viewsToday: todayView.error ? current.viewsToday : todayView.count || 0,
      postViews: feedTotal ?? current.postViews,
      livePosts: feedPosts.totals ? Number(feedPosts.totals.live_posts) : feedPosts.error
        ? current.livePosts
        : feedRows.filter((row) => new Date(row.expires_at).getTime() > now).length,
    }));
    setLoading(false);
  }, []);

  useEffect(() => {
    async function init() {
      if (initialUserId) {
        await load(initialUserId);
        return;
      }

      const session = await getCachedSession();
      if (!session) {
        setLoading(false);
        return;
      }
      setUserId(session.user.id);
      await load(session.user.id);
    }
    void init();
  }, [initialUserId, load]);

  /* Realtime "Post Views": subscribe to every view_count UPDATE on this
     author's public-feed posts. The public feed already broadcasts these (the
     posts table is in the realtime publication), so the dashboard total ticks
     up the instant any reader views a post — no page refresh, and the slow
     poll below stays as a reconciliation safety net for a dropped socket. */
  useEffect(() => {
    if (!userId || !live) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const channel = supabase
      .channel(`stats-views-${userId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "public_feed_posts",
          filter: `author_id=eq.${userId}`,
        },
        (payload) => {
          if (aggregateMode.current) {
            if (!timer) timer = setTimeout(() => {
              timer = null;
              void supabase.rpc("my_feed_totals").then(({data,error}) => {
                if (alive.current && !error && data) setStats(current => ({ ...current, postViews: Number(data.post_views), livePosts: Number(data.live_posts) }));
              });
            }, 1000);
            return;
          }
          const row = payload.new as { id?: string; view_count?: number | null };
          if (!row.id || typeof row.view_count !== "number") return;
          const prev = postViewsById.current.get(row.id);
          // The server is authoritative; ignore any older value.
          if (prev === undefined || row.view_count > prev) {
            postViewsById.current.set(row.id, row.view_count);
            let total = 0;
            for (const v of postViewsById.current.values()) total += v;
            setStats((current) => ({ ...current, postViews: total }));
          }
        }
      )
      .subscribe();

    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [userId, live]);

  /* Realtime whispers: the instant a new anonymous message lands, the lifetime
     and this-week totals must move — waiting for the slow reconciliation poll
     would make a received whisper read as "not counted yet". Reusing `load`
     keeps the tile in sync with the row that just appeared. */
  useEffect(() => {
    if (!userId || !live) return;

    const channel = supabase
      .channel(`stats-whispers-${userId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `recipient_id=eq.${userId}`,
        },
        () => {
          void load(userId);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, load, live]);

  useEffect(() => {
    if (!userId) return;

    // Polling a hidden tab burns quota and battery for numbers nobody can
    // see. Resume — and refresh once immediately — when it comes back.
    let timer: ReturnType<typeof setInterval> | null = null;

    function start() {
      if (timer || !userId) return;
      timer = setInterval(() => load(userId), REFRESH_MS);
    }
    function stop() {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
    }
    function onVisibility() {
      if (document.hidden) {
        stop();
      } else {
        if (userId) load(userId);
        start();
      }
    }

    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [userId, load]);

  return (
    <motion.div
      className={`stats-row-grid ${variant === "compact" ? "stats-row-grid-compact" : ""}`}
      variants={staggerContainer(0.07)}
      initial="hidden"
      animate="visible"
    >
      <StatTile
        icon={<MessageSquare size={13} />}
        tone="violet"
        label="Whispers"
        value={stats.totalMessages}
        delta={stats.messagesThisWeek}
        deltaLabel="this week"
        loading={loading}
        reduced={reduced}
        compact={variant === "compact"}
      />
      <StatTile
        icon={<Eye size={13} />}
        tone="blue"
        label="Link Views"
        value={stats.totalViews}
        delta={stats.viewsToday}
        deltaLabel="today"
        loading={loading}
        reduced={reduced}
        compact={variant === "compact"}
      />
      {/* Feed impressions. The delta is "live now" rather than a time window,
          because a post only exists for a week — how many are currently earning
          views is the actionable number, and a "+N today" next to a lifetime total
          would be two different clocks in one tile. */}
      <StatTile
        icon={<BarChart3 size={13} />}
        tone="pink"
        label="Post Views"
        value={stats.postViews}
        abbreviate
        delta={stats.livePosts}
        deltaLabel={stats.livePosts === 1 ? "post live now" : "posts live now"}
        loading={loading}
        reduced={reduced}
        compact={variant === "compact"}
      />
    </motion.div>
  );
}

function StatTile({
  icon,
  tone,
  label,
  value,
  delta,
  deltaLabel,
  loading,
  reduced,
  abbreviate = false,
  compact = false,
}: {
  icon: React.ReactNode;
  /** Colour family of the dimensional icon chip (dashboard presentation). */
  tone?: "violet" | "blue" | "pink";
  label: string;
  value: number;
  delta: number;
  deltaLabel: string;
  loading: boolean;
  reduced: boolean | null;
  abbreviate?: boolean;
  compact?: boolean;
}) {
  return (
    <motion.div variants={staggerItem}>
      <EdgeLitCard
        radius={compact ? "2xl" : "3xl"}
        intensity={0.4}
        speed={14}
        className="h-full"
        innerClassName={compact ? "h-full p-3.5" : "h-full p-5"}
      >
        <div className="flex items-center gap-1.5 eyebrow">
          {/* The chip wrapper is inert outside the dashboard (an inline-flex
              span); the dashboard's premium pass gives it the dimensional,
              colour-matched tile treatment. */}
          <span className="stat-icon-chip" data-tone={tone}>
            {icon}
          </span>
          {label}
        </div>

        {loading ? (
          <>
            <Skeleton className="mt-3" height="2.1rem" width="55%" rounded="md" />
            <Skeleton className="mt-2" height="0.7rem" width="70%" rounded="sm" />
          </>
        ) : (
          <>
              <div className="stat-value mt-2 text-white">
                <AnimatedCounter value={value} abbreviate={abbreviate} />
              </div>
            <motion.div
              // Keyed on the delta so a change re-fires the fade — the only
              // signal that the live numbers moved.
              key={delta}
              initial={reduced ? false : { opacity: 0, y: -3 }}
              animate={{ opacity: 1, y: 0 }}
              transition={tween.base}
              className="mt-1.5 text-xs font-semibold"
              style={{ color: "var(--theme-accent-purple)" }}
            >
              +{delta.toLocaleString()} {deltaLabel}
            </motion.div>
          </>
        )}
      </EdgeLitCard>
    </motion.div>
  );
}
