import { AppState } from "react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";

import { subscribeToAuthChanges, supabase, withAuthTimeout } from "@/lib/supabase";
import { mergeAnnouncementQueue } from "@/lib/announcementQueueCore";

/** One active queue per login. Dismissals are memory-only so every fresh
 * sign-in can show the active admin messages again; polls still enforce one
 * server-side vote per user. A foreground refresh discovers new publications. */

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
  const account = useRef<string | null>(null);
  const seen = useRef(new Set<string>());
  const generation = useRef(0);

  useEffect(() => {
    let mounted = true;

    const load = async (uid: string) => {
      const ticket = ++generation.current;
      const { data, error } = await supabase.rpc("active_announcements_for_me");
      if (!mounted || ticket !== generation.current || account.current !== uid) return;
      if (error) {
        if (!`${error.code}`.startsWith("PGRST") && error.code !== "42883") {
          console.warn("[announcements] load failed:", error.message);
        }
        return;
      }
      const rows = (Array.isArray(data) ? data : []) as Announcement[];
      setQueue((previous) => mergeAnnouncementQueue(previous, rows, seen.current));
    };

    const onSession = (session: Session | null) => {
      const uid = session?.user.id ?? null;
      if (uid === account.current) return; // token refresh / foreground, not a login
      account.current = uid;
      generation.current += 1;
      seen.current.clear();
      setQueue([]);
      if (uid) void load(uid);
    };

    void withAuthTimeout("getSession", () => supabase.auth.getSession())
      .then(({ data }) => { if (mounted) onSession(data.session); })
      .catch((error) => console.warn("[announcements] session read failed:", error));

    const subscription = subscribeToAuthChanges((_event, session) => {
      if (mounted) onSession(session);
    });
    const refresh = setInterval(() => {
      if (account.current && AppState.currentState === "active") void load(account.current);
    }, 60_000);
    const foreground = AppState.addEventListener("change", (state) => {
      if (state === "active" && account.current) void load(account.current);
    });

    return () => {
      mounted = false;
      generation.current += 1;
      clearInterval(refresh);
      foreground.remove();
      subscription.unsubscribe();
    };
  }, []);

  const dismiss = useCallback((id: string) => {
    seen.current.add(id);
    setQueue((previous) => previous.filter((row) => row.id !== id &&
      (!row.ends_at || Date.parse(row.ends_at) > Date.now())));
  }, []);

  useEffect(() => {
    if (!current?.ends_at) return;
    const remaining = Date.parse(current.ends_at) - Date.now();
    if (!Number.isFinite(remaining)) return;
    const timer = setTimeout(() => dismiss(current.id), Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [current, dismiss]);

  const vote = useCallback(async (announcementId: string, optionIndex: number): Promise<{ ok: boolean; error?: string }> => {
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
  }, []);

  return { current, voting, dismiss, vote };
}
