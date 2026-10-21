"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { getCachedSession, onSessionChange } from "@/lib/supabase/session";
import { mergeAnnouncementQueue } from "@/lib/announcementQueueCore";

/** The server filters audience and schedule; the client queues active rows one
 * at a time. Dismissals last only for this login, not forever on this device.
 * A refresh can discover new admin messages without resurrecting ones closed in
 * the current session. Signing out resets the queue and the session's dismissals. */

export type Announcement = {
  id: string;
  kind: "info" | "poll" | "cta" | "maintenance";
  title: string;
  body: string;
  image_url: string | null;
  cta_label: string | null;
  cta_href: string | null;
  ends_at: string | null;
  published_at: string | null;
  poll_options: string[];
  my_vote: number | null;
  total_votes: number;
  vote_counts: number[];
};

export function useAnnouncements() {
  const [queue, setQueue] = useState<Announcement[]>([]);
  const current = queue[0] ?? null;
  const [voting, setVoting] = useState(false);
  const seen = useRef(new Set<string>());
  const account = useRef<string | null>(null);
  const request = useRef(0);

  useEffect(() => {
    let mounted = true;

    const load = async (uid: string) => {
      const ticket = ++request.current;
      const { data, error } = await supabase.rpc("active_announcements_for_me");
      if (!mounted || ticket !== request.current || account.current !== uid || error) return;
      const rows = (Array.isArray(data) ? data : []) as Announcement[];
      setQueue((previous) => mergeAnnouncementQueue(previous, rows, seen.current));
    };

    const onSession = (uid: string | null) => {
      if (uid === account.current) return; // token refresh, not a new login
      account.current = uid;
      request.current += 1; // invalidate old account's in-flight RPC
      seen.current.clear();
      setQueue([]);
      if (uid) void load(uid);
    };

    void getCachedSession().then((session) => {
      if (mounted) onSession(session?.user.id ?? null);
    });
    const unsubscribe = onSessionChange((session) => onSession(session?.user.id ?? null));
    // A newly published message should reach a reader already in the app.
    const refresh = setInterval(() => {
      if (account.current && !document.hidden) void load(account.current);
    }, 60_000);

    return () => {
      mounted = false;
      request.current += 1;
      unsubscribe();
      clearInterval(refresh);
    };
  }, []);

  const dismiss = useCallback((id: string) => {
    seen.current.add(id);
    setQueue((previous) => previous.filter((row) => row.id !== id &&
      (!row.ends_at || Date.parse(row.ends_at) > Date.now())));
  }, []);

  // End times are not just a filter on the *next* login: a dialog already on
  // screen disappears when its configured duration ends.
  useEffect(() => {
    if (!current?.ends_at) return;
    const remaining = Date.parse(current.ends_at) - Date.now();
    if (!Number.isFinite(remaining)) return;
    const timer = setTimeout(() => dismiss(current.id), Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [current, dismiss]);

  /**
   * Casts a vote.
   *
   * The limit is NOT enforced here. `cast_announcement_vote`
   * (202609080002 §A4) checks that the poll is open, that the caller is in its
   * audience, and that they have not already voted — backed by a unique index on
   * (announcement_id, user_id). A double-tap, a race, or a hand-written request
   * all hit the same wall. What this function does is reflect the answer.
   */
  const vote = useCallback(
    async (announcementId: string, optionIndex: number): Promise<{ ok: boolean; error?: string }> => {
      setVoting(true);
      try {
        const { data, error } = await supabase.rpc("cast_announcement_vote", {
          p_announcement_id: announcementId,
          p_option_index: optionIndex,
        });

        if (error) {
          return { ok: false, error: error.message };
        }

        const result = data as { already_voted?: boolean; my_vote?: number } | null;

        setQueue((previous) =>
          previous.map((row) => {
            if (row.id !== announcementId) return row;
            const counts = [...(row.vote_counts ?? [])];
            /* A repeat vote is not counted again — the server refused it — so
               the tally only moves when the row says the vote is new. */
            if (!result?.already_voted) {
              counts[optionIndex] = (counts[optionIndex] ?? 0) + 1;
            }
            return {
              ...row,
              my_vote: result?.my_vote ?? optionIndex,
              total_votes: (row.total_votes ?? 0) + (result?.already_voted ? 0 : 1),
              vote_counts: counts,
            };
          })
        );

        return { ok: true };
      } finally {
        setVoting(false);
      }
    },
    []
  );

  return { current, queueLength: queue.length, voting, dismiss, vote };
}
