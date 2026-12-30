import { useEffect, useState } from "react";

import { fetchUnreadCount as fetchUnreadAlerts } from "./notifications";
import { fetchUnreadCounts } from "./dms";
import { subscribePostgres } from "./realtimeDispatch";
import { registerResumeTask } from "./resumeCoordinator";
import { supabase } from "./supabase";

/**
 * Unread badges, in one store.
 *
 * The tab bar needs four numbers that come from three different tables, and it
 * needs them without owning a query: a tab bar that fetches on mount is a tab
 * bar that refetches on every tab switch. So the counts live here, outliving any
 * single mount, and the bar subscribes.
 *
 * The counts:
 *
 *   unreadMessages   unread direct messages, summed across conversations
 *                    (`unread_message_counts` — one row per conversation, not
 *                    one row per message).
 *   unreadWhispers   unread anonymous whispers (`messages.is_read = false`).
 *   unreadAlerts     unread rows in `notifications`.
 *
 * A realtime subscription keeps them honest: a message arriving while the app is
 * open moves the badge without the user having to visit the tab.
 */

export type Badges = {
  unreadMessages: number;
  unreadWhispers: number;
  unreadAlerts: number;
};

const EMPTY: Badges = { unreadMessages: 0, unreadWhispers: 0, unreadAlerts: 0 };

let current: Badges = EMPTY;
let subscribers = new Set<() => void>();
let refreshPromise: Promise<void> | null = null;
let channelStops: Array<() => void> = [];
let watching: string | null = null;

/** A burst of INSERTs is one badge change.
 *
 * Every `direct_messages` / `messages` / `notifications` INSERT used to trigger
 * its own `refreshBadges`: three counted queries plus a per-conversation unread
 * read, per event. Ten messages arriving in a chatty minute meant ten waves of
 * reads, and each completed wave re-rendered the tab bar. A short trailing
 * debounce collapses a burst into the single refresh it represents; the badge
 * is still live (400 ms after the first event of a burst, at the latest). */
const REFRESH_DEBOUNCE_MS = 400;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

function notify() {
  for (const subscriber of subscribers) subscriber();
}

function setBadges(next: Partial<Badges>) {
  const merged = { ...current, ...next };
  if (
    merged.unreadMessages === current.unreadMessages &&
    merged.unreadWhispers === current.unreadWhispers &&
    merged.unreadAlerts === current.unreadAlerts
  ) {
    return;
  }
  current = merged;
  notify();
}

/** Reads all three counts. Coalesced, so three calls in one tick cost one read. */
let refreshFor: string | null = null;

/**
 * FRESHNESS TTL. A refresh is at least four requests (whisper count, alert
 * count, conversation list, per-conversation unread), and nearly every tab
 * focus asked for one — tab-hopping paid four requests per hop for numbers
 * the realtime channel already keeps honest. Focus/prefetch refreshes now
 * reuse a result younger than the TTL; callers that KNOW something changed
 * (a realtime event, a mark-read, a delete) pass `force` and always read.
 */
export const BADGE_REFRESH_TTL_MS = 15_000;
let lastRefreshAt = 0;
let lastRefreshFor: string | null = null;

export function refreshBadges(userId: string, options?: { force?: boolean }): Promise<void> {
  /* Coalesce only within one account: joining the previous account's
     in-flight refresh after a switch published its counts and never reran. */
  if (refreshPromise && refreshFor === userId) return refreshPromise;
  if (!options?.force && lastRefreshFor === userId && Date.now() - lastRefreshAt < BADGE_REFRESH_TTL_MS) {
    return Promise.resolve();
  }
  refreshFor = userId;

  refreshPromise = (async () => {
    try {
      const [whispers, alerts, conversations] = await Promise.all([
        supabase
          .from("messages")
          .select("id", { count: "exact", head: true })
          .eq("recipient_id", userId)
          .eq("is_read", false),
        fetchUnreadAlerts(userId),
        supabase.from("conversations").select("id").or(`user_a.eq.${userId},user_b.eq.${userId}`).limit(300),
      ]);

      const conversationIds = (conversations.data ?? []).map((row) => (row as { id: string }).id);
      const unread = await fetchUnreadCounts(conversationIds, userId);

      // FIX: badge = number of conversations with unread, not total messages.
      // Web's navBadges.ts does distinct conversation count to avoid 15 badge from one user.
      const distinctUnread = Object.values(unread).filter((count) => (Number(count) || 0) > 0).length;

      lastRefreshAt = Date.now();
      lastRefreshFor = userId;
      if (watching === null || watching === userId) {
        setBadges({
          unreadWhispers: whispers.count ?? 0,
          unreadAlerts: alerts,
          unreadMessages: distinctUnread,
        });
      }
    } catch (error) {
      /* A badge is not worth an error banner. The next refresh — a realtime
         event, a tab focus, a manual pull — will try again. */
      console.warn("[badges] refresh failed:", error);
    } finally {
      if (refreshFor === userId) {
        refreshPromise = null;
        refreshFor = null;
      }
    }
  })();

  return refreshPromise;
}

/**
 * Starts the realtime subscriptions for one user.
 *
 * Shared per-table dispatch bindings (phase 4) — the same channels the
 * sync engine and activity tab already hold. The direct_messages binding
 * is filtered to other senders: RLS already scopes delivery to my
 * conversations, but my own sends cannot raise my badge and no longer
 * wake the watcher. Insert-only where only an insert can raise a badge.
 */
export function watchBadges(userId: string): () => void {
  if (watching === userId) return () => {};

  stopWatching();
  watching = userId;

  void refreshBadges(userId);

  channelStops = [
    subscribePostgres(
      { table: "direct_messages", event: "INSERT", filter: `sender_id=neq.${userId}` },
      () => scheduleBadgeRefresh(userId)
    ),
    subscribePostgres(
      { table: "messages", filter: `recipient_id=eq.${userId}` },
      () => scheduleBadgeRefresh(userId)
    ),
    subscribePostgres(
      { table: "notifications", filter: `user_id=eq.${userId}` },
      payload => {
        scheduleBadgeRefresh(userId);
        if ((payload.new as { type?: string })?.type === "verification") {
          void import("./account").then(account => account.refreshAccountVerification(userId)).catch(() => {});
        }
      }
    ),
    /* Resume catch-up joins the coordinated pass (TTL-gated inside
       refreshBadges, so a warm resume costs nothing). */
    registerResumeTask(`badges:${userId}`, () => {
      if (watching === userId) void refreshBadges(userId);
    }),
  ];

  return stopWatching;
}

/** Trailing debounce around {@link refreshBadges}, for realtime events. */
export function scheduleBadgeRefresh(userId: string) {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    if (watching === userId) void refreshBadges(userId, { force: true });
  }, REFRESH_DEBOUNCE_MS);
}

function stopWatching() {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  for (const stop of channelStops) stop();
  channelStops = [];
  watching = null;
}

/** Clears every badge — used on sign-out. */
export function resetBadges() {
  stopWatching();
  lastRefreshAt = 0;
  lastRefreshFor = null;
  setBadges(EMPTY);
}

/** Subscribe to the counts. */
export function subscribeBadges(listener: () => void) {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

export function getBadges(): Badges {
  return current;
}

/**
 * The badge counts, live.
 *
 * `watchBadges` is the caller's job (the root navigator starts it once a session
 * exists) — this hook only reads.
 */
export function useBadges(): Badges {
  const [badges, setLocal] = useState<Badges>(current);

  useEffect(() => {
    setLocal(current);
    return subscribeBadges(() => setLocal(current));
  }, []);

  return badges;
}


