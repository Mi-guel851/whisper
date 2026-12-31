"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AtSign, BadgeCheck, Bell, Coins, Heart, MessageCircle, Phone, Quote, Repeat2, Sparkles, UserPlus, X } from "lucide-react";
import GlassPanel from "@/components/GlassPanel";

import { supabase } from "@/lib/supabase/client";
import { getCachedSession, peekSession } from "@/lib/supabase/session";
import { peekSwr, writeSwr, swrFresh, swrKey } from "@/lib/swrCache";

/**
 * The in-app notification history (the `public.notifications` table).
 *
 * WHY THIS EXISTS SEPARATELY FROM THE WHISPER INBOX ON THE SAME PAGE
 *
 * Everything the server decides to tell you — friend replied to your post, a
 * transfer landed, a call went unanswered, your friend request was accepted —
 * already lands as a row here (that table is the durable half of the
 * notification architecture; pushes are only its delivery). Until now nothing
 * rendered it: unread counts and toasts consumed the rows, and closing the
 * banner closed the record. History means you can leave the app mid-event,
 * come back a day later, and still find every alert where you left it, with
 * the unread badge agreeing.
 *
 * Click marks the row read (that is the only write this list makes — the rows
 * themselves are server-inserted and not client-writable at all, so no one
 * can forge an alert or edit one).
 */

type ActivityRow = {
  id: string;
  type: string;
  source_id: string | null;
  title: string;
  body: string | null;
  metadata: { route?: string; post_id?: string; postId?: string } | null;
  is_read: boolean;
  created_at: string;
};

const ICONS: Record<string, typeof Coins> = {
  public_feed: Sparkles,
  reply: MessageCircle,
  like: Heart,
  repost: Repeat2,
  quote: Quote,
  mention: AtSign,
  friend_request: UserPlus,
  friend_request_accepted: UserPlus,
  coin_transfer: Coins,
  call: Phone,
  whisper: Sparkles,
  message: MessageCircle,
  verification: BadgeCheck,
};

/** Only same-origin absolute-path routes; never a caller-supplied URL. */
function safeRoute(row: ActivityRow): string | null {
  const route = row.metadata?.route;
  if (typeof route === "string" && /^\/[a-zA-Z0-9_\-./?=&%]*$/.test(route)) return route;
  /* Feed-event rows (like, reply, repost, quote, mention) carry the post
     they belong to; if a row predates the stored route, derive the post
     link from that id alone. */
  const postId = row.metadata?.post_id ?? row.metadata?.postId;
  if ((row.type === "like" || row.type === "reply" || row.type === "repost" ||
       row.type === "quote" || row.type === "mention") &&
      typeof postId === "string" && /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(postId)) {
    return `/public-feed?post=${encodeURIComponent(postId)}`;
  }
  return null;
}

/**
 * One row per event.
 *
 * The database now refuses a second row for the same (user, type, source) —
 * `notifications_user_type_source_uniq` plus the `notifications_skip_duplicate`
 * guard in 202610200004. A project whose duplicates predate that index still
 * carries them until the repair runs, and the person reading this list is the
 * one who reported "it fires twice". Collapsing here means the history and the
 * unread badge tell the truth in either state; rows arrive newest-first, so the
 * surviving copy is the newest, the same one the SQL prune keeps.
 */
function collapseDuplicates(rows: ActivityRow[]): ActivityRow[] {
  const seen = new Set<string>();
  const out: ActivityRow[] = [];
  for (const row of rows) {
    const key = row.source_id ? `${row.type}:${row.source_id}` : row.id;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

export type NotificationActivityListProps = {
  /**
   * Fires with the unread count after every read of `public.notifications`,
   * including the one a click triggers. The Activity page's "Alerts" pill needs
   * it: a segmented control whose badge lies is worse than no badge, and this
   * list — not the page — is what owns the rows.
   */
  onUnreadChange?: (unread: number) => void;
  /**
   * Inside a segment the page already says what the section is, so the list
   * drops its own "Recent alerts" heading and its top margin. As a stacked
   * section on any other surface the heading is what makes it read as its own
   * thing, so this stays off by default.
   */
  embedded?: boolean;
};

export default function NotificationActivityList({ onUnreadChange, embedded = false }: NotificationActivityListProps = {}) {
  /* SWR seed: alerts paint instantly on revisit; fresh (<20s) skips the
     query, stale revalidates silently, realtime forces a reload. */
  const [seed] = useState(() => {
    const uid = peekSession()?.user?.id;
    return uid ? peekSwr<ActivityRow[]>(swrKey(uid, "alerts-list")) : null;
  });
  const [rows, setRows] = useState<ActivityRow[]>(seed?.value ?? []);
  /* Three states, not one: this list used to answer "still loading" and
     "loaded and empty" identically — by rendering nothing. On a segmented page
     that is indistinguishable from a broken tab, which is how a blank half of
     the screen gets reported as a bug. */
  const [loaded, setLoaded] = useState(Boolean(seed));

  const load = useCallback(async (force = false) => {
    const session = await getCachedSession();
    if (!session) return;
    const key = swrKey(session.user.id, "alerts-list");
    const cached = peekSwr<ActivityRow[]>(key);
    if (!force && cached && swrFresh(cached, "list")) {
      setRows(cached.value);
      setLoaded(true);
      onUnreadChange?.(cached.value.filter((row) => !row.is_read).length);
      return;
    }
    const { data } = await supabase
      .from("notifications")
      .select("id,type,source_id,title,body,metadata,is_read,created_at")
      .eq("user_id", session.user.id)
      .order("created_at", { ascending: false })
      .limit(24);
    const next = collapseDuplicates((data as ActivityRow[]) || []);
    writeSwr(key, next);
    setRows(next);
    setLoaded(true);
    onUnreadChange?.(next.filter((row) => !row.is_read).length);
  }, [onUnreadChange]);

  useEffect(() => {
    const refresh = () => void load(true);
    window.addEventListener("whisper:activity-cleared", refresh);
    let channel: ReturnType<typeof supabase.channel> | null = null;
    void (async () => {
      const session = await getCachedSession();
      if (!session) return;
      await load();
      channel = supabase
        .channel(`activity-${session.user.id}-${Date.now()}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${session.user.id}` },
          () => void load(true)
        )
        .subscribe();
    })();
    return () => {
      window.removeEventListener("whisper:activity-cleared", refresh);
      if (channel) supabase.removeChannel(channel);
    };
  }, [load]);

  async function dismiss(row: ActivityRow) {
    setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, is_read: true } : r)));
    await supabase.from("notifications").update({ is_read: true }).eq("id", row.id);
    void load(true);
  }

  if (rows.length === 0) {
    if (!loaded) {
      return (
        <div className="mt-8 space-y-1.5" aria-label="Loading alerts" role="status">
          {[0, 1].map((n) => (
            <div key={n} className="skeleton h-[60px] rounded-2xl" />
          ))}
        </div>
      );
    }
    return (
      <GlassPanel className="mt-8 rounded-3xl p-8 text-center">
        <span className="empty-medallion mx-auto mb-4" aria-hidden>
          <Bell size={26} />
        </span>
        <h2 className="text-xl font-bold">No alerts yet</h2>
        <p className="mt-2 text-sm" style={{ color: "var(--theme-text-secondary)" }}>
          Likes, friend requests, transfers and missed calls stay here. Chat and feed alerts clear when you open them.
        </p>
      </GlassPanel>
    );
  }

  return (
    <section className={embedded ? "" : "mb-6"} aria-label="Recent activity">
      {embedded ? null : (
        <div className="mb-2 flex items-center justify-between px-1">
          <h2 className="text-xs font-bold uppercase tracking-wider theme-text-subtle">Recent alerts</h2>
        </div>
      )}
      <ul className="notification-timeline-list">
        {rows.map((row) => {
          const Icon = ICONS[row.type] ?? Sparkles;
          const route = safeRoute(row);
          const inner = (
            <span className="notification-row-main">
              <span
                className={`notification-row-icon ${
                  row.is_read ? "bg-white/5 theme-text-subtle" : "bg-purple-500/15 text-purple-300"
                }`}
              >
                <Icon size={18} />
                {!row.is_read && <span className="notification-unread-dot" aria-hidden />}
              </span>
              <span className="notification-row-copy">
                <span className={`notification-row-title ${row.is_read ? "theme-text-subtle" : "font-semibold text-white"}`}>
                  {row.title}
                </span>
                {row.body ? (
                  <span className="notification-row-body theme-text-subtle">{row.body}</span>
                ) : null}
                <span className="notification-row-date theme-text-subtle">{formatWhen(row.created_at)}</span>
              </span>
            </span>
          );

          return (
            <li
              key={row.id}
              className="notification-row"
              data-unread={!row.is_read}
            >
              {route ? (
                <Link
                  href={route}
                  onClick={() => void dismiss(row)}
                  className="min-w-0 flex-1"
                >
                  {inner}
                </Link>
              ) : (
                <span className="min-w-0 flex-1">{inner}</span>
              )}
              <button
                type="button"
                onClick={() => void dismiss(row)}
                aria-label="Mark as read"
                /* Token colour + an opacity step: `text-white/50` compiles to
                   a variant class the theme bridge never rewrites, so it
                   stayed literal white and vanished on the light canvas. */
                className="notification-row-dismiss no-press"
                style={{ color: "var(--theme-text-muted)" }}
              >
                <X size={13} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function formatWhen(iso: string): string {
  const at = new Date(iso).getTime();
  if (!Number.isFinite(at)) return "";
  const diff = Date.now() - at;
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
}
