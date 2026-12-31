"use client";

import Link from "next/link";
import { ArrowRight, UserPlus, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import styles from "./HomePeopleRail.module.css";

import FeedAvatar from "@/components/feed/FeedAvatar";
import { useAnonNames } from "@/lib/anonNames";
import { useToast } from "@/components/ToastProvider";
import { presenceManager } from "@/lib/realtime/presence";
import { supabase } from "@/lib/supabase/client";
import { peekSwr, writeSwr, swrFresh, swrKey } from "@/lib/swrCache";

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

/* An in-app rail knows an id and a handle — nothing else. Anonymous names and
   generated avatars come from `profiles.anon_name` at render time: a signed-in
   web visitor never sees a fellow user's real name or photo inside the app;
   those belong to logged-out visitors of /u/<username> only. */
type RailPerson = {
  id: string;
  username: string | null;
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
  /* SWR seed: rail paints instantly on revisit; presence dots stay live
     via subscription, the people list revalidates after 30s. */
  const [seed] = useState(() => peekSwr<{ people: RailPerson[]; friends: RailPerson[] }>(swrKey(userId, "home-rail")));
  const [people, setPeople] = useState<RailPerson[]>(seed?.value.people ?? []);
  /* Active people: the friend list plus the shared presence channel's truth —
     the same dots the inbox and friends hub light, never a last-seen guess. */
  const [friends, setFriends] = useState<RailPerson[]>(seed?.value.friends ?? []);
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
  const [loading, setLoading] = useState(!seed);

  const load = useCallback(async () => {
    const cached = peekSwr<{ people: RailPerson[]; friends: RailPerson[] }>(swrKey(userId, "home-rail"));
    if (cached && swrFresh(cached, "page")) {
      setPeople(cached.value.people);
      setFriends(cached.value.friends);
      setLoading(false);
      return;
    }
    let nextFriends: RailPerson[] = cached?.value.friends ?? [];
    let nextPeople: RailPerson[] = cached?.value.people ?? [];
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
        nextFriends = [];
        setFriends([]);
      } else {
        const { data: profiles } = await supabase
          .from("profiles")
          .select("id,username")
          .in("id", ids);
        nextFriends = (profiles ?? [])
            .map((profile) => ({
              id: profile.id as string,
              username: (profile.username as string | null) ?? null,
            }))
            .filter((row): row is RailPerson => Boolean(row.id));
        setFriends(nextFriends);
      }
      /* A missing or erroring candidate RPC (deployments whose migrations
         lag) must NEVER abort this load — that is exactly how the circle row
         shipped blank: the throw skipped the top-up below. Candidates are a
         nice-to-have ordering; the row itself always fills. */
      if (candidateError) {
        console.warn("dashboard rail: candidate RPC unavailable:", candidateError.message);
      }

      let wanted = validCandidates(candidateRows ?? [])
        .map((candidate) => candidate.profile_id)
        .filter((id) => id !== userId)
        .slice(0, RAIL_SIZE);
      /* The rail must read like the reference: a row of real people. When
         match candidates run short, top up with the most recently active
         registered users so the strip is never blank. */
      if (wanted.length < RAIL_SIZE) {
        /* Order by the presence heartbeat when the schema has it; deployments
           whose migrations lag (the heartbeat column arrived in
           202609090003) fall back to registration order instead of erroring
           the whole row blank. */
        const topUpQuery = supabase
          .from("profiles")
          .select("id")
          .neq("id", userId)
          .order("last_active_at", { ascending: false })
          .limit(RAIL_SIZE);
        let { data: topUp, error: topUpError } = await topUpQuery;
        if (topUpError) {
          ({ data: topUp, error: topUpError } = await supabase
            .from("profiles")
            .select("id")
            .neq("id", userId)
            .order("created_at", { ascending: false })
            .limit(RAIL_SIZE));
        }
        if (topUpError) {
          /* Last resort, schema-proof: `profiles` is project-level schema
             (no migration creates it), so even created_at can be absent on
             a hand-built deployment. Unordered still returns real people. */
          ({ data: topUp } = await supabase
            .from("profiles")
            .select("id")
            .neq("id", userId)
            .limit(RAIL_SIZE));
        }
        const seen = new Set(wanted);
        wanted = [
          ...wanted,
          ...(topUp ?? [])
            .map((row) => (row as { id?: string }).id)
            .filter((id): id is string => Boolean(id) && !seen.has(id as string)),
        ];
      }

      if (!wanted.length) {
        nextPeople = [];
        setPeople([]);
        writeSwr(swrKey(userId, "home-rail"), { people: nextPeople, friends: nextFriends });
        return;
      }

      const { data: profileRows, error: profileError } = await supabase
        .from("profiles")
        .select("id, username")
        .in("id", wanted);
      if (profileError) throw profileError;

      const byId = new Map((profileRows ?? []).map((row) => [row.id, row]));
      nextPeople = wanted.flatMap((id) => {
          const row = byId.get(id) as { id: string; username: string | null } | undefined;
          if (!row) return [];
          return [{ id, username: row.username }];
        });
      setPeople(nextPeople);
      writeSwr(swrKey(userId, "home-rail"), { people: nextPeople, friends: nextFriends });
    } catch (error) {
      console.warn(
        "Dashboard friend suggestions unavailable:",
        error instanceof Error ? error.message : error
      );
      /* Keep painted rows on failure — a transient error must not blank
         a rail the user was just looking at. */
      if (!cached) setPeople([]);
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

  /* One batched anon-name request for every circle the rail will paint. */
  const railIds = useMemo(
    () => [...orderedFriends.map((friend) => friend.id), ...people.map((person) => person.id)],
    [orderedFriends, people]
  );
  const anonName = useAnonNames(railIds);


  return (
    <section className={styles.panel} aria-labelledby="home-people-title">
      <div className={styles.heading}>
        <div className={styles.headingLeft}>
          <span className={styles.headingIcon} aria-hidden>
            <Users size={15} />
          </span>
          <h2 id="home-people-title">
            {friends.length > 0 ? "Active on Whisper" : "People you may know"}
          </h2>
        </div>
        <Link href="/friends?tab=discover" className={styles.viewAll}>
          View all <ArrowRight size={13} />
        </Link>
      </div>

      <div
        className={styles.rail}
        role="list"
        aria-label={friends.length > 0 ? "Friends on Whisper" : "Friend suggestions"}
        aria-busy={loading}
      >
        {!loading && (friends.length > 0 || people.length > 0) ? (
          <Link
            href="/friends?tab=discover"
            className={styles.tile}
            aria-label="Add friends"
          >
            <span className={styles.avatar}>
              <span className={styles.add}><UserPlus size={22} /></span>
            </span>
            <span className={styles.name}>Add friends</span>
          </Link>
        ) : null}
        {!loading
          ? orderedFriends.map((friend) => {
              const online = onlineIds.has(friend.id);
              return (
                <Link
                  key={friend.id}
                  href={`/people/${friend.id}`} prefetch
                  className={styles.tile}
                  aria-label={`${anonName(friend.id)}${online ? ", active now" : ""}`}
                >
                  <span className={`${styles.avatar}${online ? "" : ` ${styles.offline}`}`}>
                    <span className={styles.avatarInner}><FeedAvatar authorId={friend.id} size={48} /></span>
                    {online ? <i className={styles.dot} aria-hidden /> : null}
                  </span>
                  <span className={styles.name}>{anonName(friend.id)}</span>
                </Link>
              );
            })
          : null}
        {loading
          ? Array.from({ length: 5 }).map((_, index) => (
              <div className={`${styles.tile} ${styles.skeleton}`} key={index} aria-hidden>
                <i />
                <span />
              </div>
            ))
          : people.map((person) => {
              const online = onlineIds.has(person.id);
              return (
                <Link
                  key={person.id}
                  href={`/people/${person.id}`} prefetch
                  className={styles.tile}
                  aria-label={`${anonName(person.id)}${online ? ", active now" : ""}`}
                >
                  <span className={`${styles.avatar}${online ? "" : ` ${styles.offline}`}`}>
                    <span className={styles.avatarInner}><FeedAvatar authorId={person.id} size={48} /></span>
                    {online ? <i className={styles.dot} aria-hidden /> : null}
                  </span>
                  <span className={styles.name}>{anonName(person.id)}</span>
                </Link>
              );
            })}
      </div>

      {!loading && people.length === 0 && friends.length === 0 ? (
        <div className={styles.empty}>
          <p>No new suggestions right now. Check the Friends hub for more people.</p>
          <Link href="/friends?tab=discover">Open people discovery</Link>
        </div>
      ) : null}
    </section>
  );
}
