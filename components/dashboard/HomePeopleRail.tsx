"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import FeedAvatar from "@/components/feed/FeedAvatar";
import { supabase } from "@/lib/supabase/client";

/**
 * THE PEOPLE RAIL — the web twin of the native rail: Home's horizontal row of
 * faces, ported from the product screenshot's story rail but fed entirely by
 * real Whisper data.
 *
 *   leading tile  "+" → /friends (Discover people)
 *   friends       `friends` rows, newest first, with their profile face
 *   top-up        Find-a-Match radar candidates (`find_match_candidates`)
 *                 until the rail holds ten faces
 *   green dot     `profiles.last_active_at` inside the presence stamp window
 *                 (the heartbeat re-stamps at most every ten minutes, so
 *                 fifteen minutes means "the app is open right now")
 *
 * Opaque themed tiles, like every other card on the web home; a horizontal
 * overflow row, never a second vertical scroll owner. No friends and no
 * candidates means the rail renders nothing at all — nothing here is mocked.
 */

const ONLINE_WINDOW_MS = 15 * 60_000;
const RAIL_SIZE = 10;

type RailPerson = {
  id: string;
  username: string | null;
  name: string;
  avatarUrl: string | null;
  online: boolean;
};

export default function HomePeopleRail({ userId }: { userId: string }) {
  const [people, setPeople] = useState<RailPerson[]>([]);

  const load = useCallback(async () => {
    try {
      const order: string[] = [];

      const { data: friendRows } = await supabase
        .from("friends")
        .select("friend_id")
        .eq("user_id", userId)
        .order("created_at", { ascending: false });
      for (const row of friendRows ?? []) {
        const id = (row as { friend_id: string }).friend_id;
        if (!order.includes(id)) order.push(id);
      }

      const { data: candidates } = await supabase.rpc("find_match_candidates", { p_page: 0 });
      for (const row of Array.isArray(candidates) ? candidates : []) {
        const id = (row as { profile_id?: string } | null)?.profile_id;
        if (id && id !== userId && !order.includes(id)) order.push(id);
      }

      const wanted = order.slice(0, RAIL_SIZE);
      if (!wanted.length) {
        setPeople([]);
        return;
      }
      const { data } = await supabase
        .from("profiles")
        .select("id, username, display_name, avatar_url, last_active_at")
        .in("id", wanted);
      const byId = new Map((data ?? []).map((row) => [row.id, row]));
      const now = Date.now();
      setPeople(
        wanted.flatMap((id) => {
          const row = byId.get(id) as
            | { id: string; username: string | null; display_name: string | null; avatar_url: string | null; last_active_at: string | null }
            | undefined;
          if (!row) return [];
          return [
            {
              id,
              username: row.username,
              name: (row.display_name || row.username || "Anonymous").split(/\s+/)[0],
              avatarUrl: row.avatar_url,
              online: row.last_active_at ? now - new Date(row.last_active_at).getTime() < ONLINE_WINDOW_MS : false,
            },
          ];
        })
      );
    } catch {
      /* A rail that cannot load simply stays hidden; Home never breaks for it. */
      setPeople([]);
    }
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!people.length) return null;

  return (
    <div className="home-people-rail" role="list" aria-label="People you may know">
      <Link href="/friends" className="home-people-tile" role="listitem" aria-label="Discover people">
        <span className="home-people-add">
          <Plus size={20} />
        </span>
        <span className="home-people-name">Discover</span>
      </Link>
      {people.map((person) => (
        <Link
          key={person.id}
          href={person.username ? `/u/${encodeURIComponent(person.username)}` : "/friends"}
          className="home-people-tile"
          role="listitem"
          aria-label={`Open ${person.name}'s profile`}
        >
          <span className="home-people-avatar">
            <FeedAvatar authorId={person.id} imageUrl={person.avatarUrl} size={52} />
            {person.online ? <span className="home-people-dot" aria-label="Online now" /> : null}
          </span>
          <span className="home-people-name">{person.name}</span>
        </Link>
      ))}
    </div>
  );
}
