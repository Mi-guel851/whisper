"use client";

import Link from "next/link";
import { ArrowRight, Check, UserPlus, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import FeedAvatar from "@/components/feed/FeedAvatar";
import { useToast } from "@/components/ToastProvider";
import { requireOnline } from "@/lib/offline";
import { presenceManager } from "@/lib/realtime/presence";
import { supabase } from "@/lib/supabase/client";
import { sendFriendRequest } from "@/lib/verification";

/**
 * The dashboard's active-people rail, mirroring the native home rail: a
 * leading "Add friends" circle (the reference row's Add-Story slot, rescoped),
 * then the signed-in user's friends as story circles with presence-lit online
 * dots, and — only while there are no friends yet — real suggestions from
 * Whisper's existing Find a Match candidate RPC.
 * The server excludes the viewer, friends, blocks, bans, opt-outs and pending
 * requests; this component only adds profile presentation and the existing
 * rate-limited request action. No online dots are inferred from recent activity.
 */

const RAIL_SIZE = 10;

type Candidate = {
  profile_id: string;
};

type RailPerson = {
  id: string;
  username: string | null;
  name: string;
  avatarUrl: string | null;
};

function validCandidates(value: unknown): Candidate[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (row): row is Candidate =>
      Boolean(row) &&
      typeof row === "object" &&
      typeof (row as Candidate).profile_id === "string"
  );
}

export default function HomePeopleRail({ userId }: { userId: string }) {
  const { showToast } = useToast();
  const [people, setPeople] = useState<RailPerson[]>([]);
  /* Active people: the friend list plus the shared presence channel's truth —
     the same dots the inbox and friends hub light, never a last-seen guess. */
  const [friends, setFriends] = useState<RailPerson[]>([]);
  const [onlineIds, setOnlineIds] = useState<ReadonlySet<string>>(
    () => new Set(presenceManager.getUsers().map((user) => user.id))
  );
  useEffect(
    () =>
      presenceManager.subscribe((users) => {
        setOnlineIds(new Set(users.map((user) => user.id)));
      }),
    []
  );
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [requested, setRequested] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const { data: candidateRows, error: candidateError } = await supabase.rpc("find_match_candidates", { p_page: 0 });
      /* Two-step on purpose: an embedded-resource join that errors (an older
         schema, a renamed constraint) must never blank the circle row. Ids
         first, then the profiles themselves — friends always render, active
         or not. */
      const { data: friendIds } = await supabase
        .from("friends")
        .select("friend_id")
        .eq("user_id", userId);
      const ids = (friendIds ?? [])
        .map((row) => (row as { friend_id?: string }).friend_id)
        .filter((id): id is string => Boolean(id));
      if (ids.length === 0) {
        setFriends([]);
      } else {
        const { data: profiles } = await supabase
          .from("profiles")
          .select("id,username,display_name,avatar_url")
          .in("id", ids);
        setFriends(
          (profiles ?? [])
            .map((profile) => ({
              id: profile.id as string,
              username: (profile.username as string | null) ?? null,
              name:
                (profile.display_name as string | null) ||
                (profile.username as string | null) ||
                "Anonymous",
              avatarUrl: (profile.avatar_url as string | null) ?? null,
            }))
            .filter((row): row is RailPerson => Boolean(row.id))
        );
      }
      if (candidateError) throw candidateError;

      const wanted = validCandidates(candidateRows)
        .map((candidate) => candidate.profile_id)
        .filter((id) => id !== userId)
        .slice(0, RAIL_SIZE);

      if (!wanted.length) {
        setPeople([]);
        return;
      }

      const { data: profileRows, error: profileError } = await supabase
        .from("profiles")
        .select("id, username, display_name, avatar_url")
        .in("id", wanted);
      if (profileError) throw profileError;

      const byId = new Map((profileRows ?? []).map((row) => [row.id, row]));
      setPeople(
        wanted.flatMap((id) => {
          const row = byId.get(id) as
            | {
                id: string;
                username: string | null;
                display_name: string | null;
                avatar_url: string | null;
              }
            | undefined;
          if (!row) return [];
          return [
            {
              id,
              username: row.username,
              name: row.display_name || row.username || "Anonymous",
              avatarUrl: row.avatar_url,
            },
          ];
        })
      );
    } catch (error) {
      console.warn(
        "Dashboard friend suggestions unavailable:",
        error instanceof Error ? error.message : error
      );
      setPeople([]);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void load();
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const orderedFriends = useMemo(
    () => [...friends].sort((a, b) => Number(onlineIds.has(b.id)) - Number(onlineIds.has(a.id))),
    [friends, onlineIds]
  );

  async function addFriend(personId: string) {
    if (busyId || requested.has(personId)) return;
    if (!requireOnline(showToast, "Sending a friend request")) return;
    if (!userId || userId === personId) return;

    setBusyId(personId);
    /* The existing server route applies rate limiting and the database RPC
       enforces self, block, friendship and duplicate-request rules. */
    const result = await sendFriendRequest(personId);

    if (result.ok) {
      setRequested((current) => new Set(current).add(personId));
      showToast(
        result.duplicate ? "Already sent — it's still waiting for them." : "Friend request sent.",
        { variant: "success" }
      );
      setBusyId(null);
      return;
    }

    if (result.rateLimited) {
      showToast("Slow down! You're sending friend requests too quickly. Try again shortly.", {
        variant: "warning",
      });
    } else {
      showToast(result.error || "Friend request failed.", { variant: "error" });
    }
    setBusyId(null);
  }

  return (
    <section className="home-people-section" aria-labelledby="home-people-title">
      <div className="home-people-heading">
        <div>
          <span className="home-people-heading-icon" aria-hidden>
            <Users size={15} />
          </span>
          <h2 id="home-people-title">
            {friends.length > 0 ? "Active on Whisper" : "People you may know"}
          </h2>
        </div>
        <Link href="/friends?tab=discover" className="home-people-view-all">
          View all <ArrowRight size={13} />
        </Link>
      </div>

      <div
        className="home-people-rail"
        role="list"
        aria-label="Friend suggestions"
        aria-busy={loading}
      >
        {!loading ? (
          <Link
            href="/friends?tab=discover"
            className="home-people-circle"
            aria-label="Add friends"
          >
            <span className="home-people-add">
              <UserPlus size={20} />
            </span>
            <span className="home-people-name">Add friends</span>
          </Link>
        ) : null}
        {!loading
          ? orderedFriends.map((friend) => {
              const online = onlineIds.has(friend.id);
              return (
                <Link
                  key={friend.id}
                  href={friend.username ? `/u/${encodeURIComponent(friend.username)}` : "/friends"}
                  className="home-people-circle"
                  aria-label={`${friend.name}${online ? ", active now" : ""}`}
                >
                  <span className={`home-people-avatar${online ? "" : " is-offline"}`}>
                    <FeedAvatar authorId={friend.id} imageUrl={friend.avatarUrl} size={56} />
                    {online ? <i className="home-people-dot" aria-hidden /> : null}
                  </span>
                  <span className="home-people-name">{friend.name}</span>
                </Link>
              );
            })
          : null}
        {loading
          ? Array.from({ length: 5 }).map((_, index) => (
              <div className="home-people-tile home-people-skeleton" key={index} aria-hidden>
                <i />
                <span />
                <b />
              </div>
            ))
          : friends.length === 0
            ? people.map((person) => {
              const sent = requested.has(person.id);
              const pending = busyId === person.id;
              return (
                <div className="home-people-tile" role="listitem" key={person.id}>
                  <Link
                    href={person.username ? `/u/${encodeURIComponent(person.username)}` : "/friends?tab=discover"}
                    className="home-people-profile"
                    aria-label={`Open ${person.name}'s profile`}
                  >
                    <span className="home-people-avatar">
                      <FeedAvatar authorId={person.id} imageUrl={person.avatarUrl} size={56} />
                    </span>
                    <span className="home-people-name">{person.name}</span>
                  </Link>
                  <button
                    type="button"
                    className={`home-people-request${sent ? " is-sent" : ""}`}
                    onClick={() => void addFriend(person.id)}
                    disabled={busyId !== null || sent}
                    aria-label={
                      sent
                        ? `Friend request sent to ${person.name}`
                        : `Add ${person.name} as a friend`
                    }
                  >
                    {sent ? <Check size={14} /> : <UserPlus size={14} />}
                    <span>{pending ? "Sending…" : sent ? "Requested" : "Add Friend"}</span>
                  </button>
                </div>
              );
            })
            : null}
      </div>

      {!loading && people.length === 0 && friends.length === 0 ? (
        <div className="home-people-empty">
          <p>No new suggestions right now. Check the Friends hub for more people.</p>
          <Link href="/friends?tab=discover">Open people discovery</Link>
        </div>
      ) : null}
    </section>
  );
}
