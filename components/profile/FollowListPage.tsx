"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { supabase } from "@/lib/supabase/client";
import { useToast } from "@/components/ToastProvider";
import BackButton from "@/components/BackButton";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import { Skeleton } from "@/components/Skeleton";
import { staggerContainer, staggerItem, spring } from "@/lib/motion";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";
import { fetchVerifiedAuthors } from "@/lib/verification";
import { avatarOrInitials } from "./ProfileShared";

/* --------------------------------------------------------------------------
 * The followers / following list behind the two clickable stat columns.
 *
 * One component serves all four routes:
 *   /profile/followers, /profile/following            (self mode)
 *   /u/[username]/followers, /u/[username]/following
 *
 * `follows` rows are world-readable (the stats row needs that), and the join
 * back into `profiles` reuses the public profile columns the follow sheet
 * already renders.
 * ------------------------------------------------------------------------ */

type FollowListPageProps = {
  /** "self" resolves the target from the signed-in session. */
  mode?: "self" | "target";
  /** Explicit target — used by the /u/[username] routes. */
  targetId?: string;
  targetUsername?: string;
  kind: "followers" | "following";
};

type Person = {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
};

export default function FollowListPage({
  mode = "self",
  targetId,
  targetUsername,
  kind,
}: FollowListPageProps) {
  const { showToast } = useToast();
  const reduced = useSafeReducedMotion();

  const [selfTarget, setSelfTarget] = useState<{ id: string; username: string } | null>(null);
  const [resolvedTargetId, setResolvedTargetId] = useState<string | null>(null);
  const [people, setPeople] = useState<Person[] | null>(null);
  const [verifiedIds, setVerifiedIds] = useState<Set<string>>(new Set());
  const [myId, setMyId] = useState<string | null>(null);
  const [followingIds, setFollowingIds] = useState<Set<string>>(new Set());
  const [togglingId, setTogglingId] = useState<string | null>(null);

  /* self mode: resolve the target from the signed-in session. */
  const [selfChecked, setSelfChecked] = useState(false);
  useEffect(() => {
    if (mode !== "self") return;
    let alive = true;

    async function run() {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) {
        if (alive) setSelfChecked(true);
        return;
      }
      if (alive) setMyId(session.user.id);
      const { data } = await supabase
        .from("profiles")
        .select("id, username")
        .eq("id", session.user.id)
        .single();
      if (!alive) return;
      if (data) {
        setSelfTarget({ id: data.id, username: data.username });
      }
      setSelfChecked(true);
    }

    void run();
    return () => {
      alive = false;
    };
  }, [mode]);

  /* target mode: the /u routes carry only the username in the URL, so the id
     is resolved once on mount. */
  useEffect(() => {
    if (mode !== "target" || targetId || !targetUsername) return;
    let alive = true;

    async function run() {
      const { data } = await supabase
        .from("profiles")
        .select("id")
        .eq("username", targetUsername)
        .maybeSingle();
      if (alive && data) setResolvedTargetId((data as { id: string }).id);
    }

    void run();
    return () => {
      alive = false;
    };
  }, [mode, targetId, targetUsername]);

  const finalTarget =
    mode === "self"
      ? selfTarget
      : {
          id: targetId ?? resolvedTargetId ?? "",
          username: targetUsername ?? "",
        };

  /* The list itself. Inlined in the effect (the codebase's load pattern):
     every setState sits behind an await, and the alive-flag keeps a slow
     response from a previous target from overwriting the current one. */
  useEffect(() => {
    const targetId = finalTarget?.id ?? "";
    if (!targetId) return;
    let alive = true;

    async function run() {
      /* The embed rides the named FK constraint so the right side of the
         pair is joined regardless of which column the filter sits on. */
      const base = supabase.from("follows").select(
        kind === "followers"
          ? "created_at, profiles!follows_follower_id_fkey(id,username,display_name,avatar_url)"
          : "created_at, profiles!follows_following_id_fkey(id,username,display_name,avatar_url)"
      );

      const { data } = await (kind === "followers"
        ? base.eq("following_id", targetId)
        : base.eq("follower_id", targetId)
      )
        .order("created_at", { ascending: false })
        .limit(100);

      /* A 1:1 embed still types as an array — each row carries its single
         joined profile in position 0. */
      const rows = (data ?? []) as Array<{
        created_at: string;
        profiles?: Person[] | null;
      }>;
      const next = rows
        .map((row) => row.profiles?.[0])
        .filter((person): person is Person => Boolean(person));

      if (next.length > 0) {
        const ids = next.map((person) => person.id);
        const verified = await fetchVerifiedAuthors(ids);
        let following = new Set<string>();
        if (myId) {
          const { data: followRows } = await supabase
            .from("follows")
            .select("following_id")
            .eq("follower_id", myId)
            .in("following_id", ids.slice(0, 500));
          following = new Set(
            (followRows ?? []).map((row) => (row as { following_id: string }).following_id)
          );
        }
        if (!alive) return;
        setVerifiedIds(verified);
        setFollowingIds(following);
        setPeople(next);
        return;
      }

      if (!alive) return;
      setVerifiedIds(new Set());
      setFollowingIds(new Set());
      setPeople(next);
    }

    void run();
    return () => {
      alive = false;
    };
  }, [finalTarget?.id, kind, myId]);

  async function handleToggle(person: Person) {
    if (!myId || person.id === myId) return;
    setTogglingId(person.id);

    const isFollowing = followingIds.has(person.id);
    const result = isFollowing
      ? await supabase
          .from("follows")
          .delete()
          .eq("follower_id", myId)
          .eq("following_id", person.id)
      : await supabase
          .from("follows")
          .insert({ follower_id: myId, following_id: person.id });

    setTogglingId(null);

    if (result.error) {
      const duplicate = result.error.code === "23505";
      if (duplicate) {
        /* Lost a race against a double-tap — the follow already exists. */
        setFollowingIds((current) => new Set(current).add(person.id));
        return;
      }
      showToast("That didn't work. Try again.", { variant: "error" });
      return;
    }

    setFollowingIds((current) => {
      const next = new Set(current);
      if (isFollowing) next.delete(person.id);
      else next.add(person.id);
      return next;
    });
    showToast(isFollowing ? `Unfollowed @${person.username}` : `Following @${person.username}`, {
      variant: "subtle",
    });
  }

  const title =
    kind === "followers" ? "Followers" : "Following";
  const who = finalTarget?.username
    ? mode === "self"
      ? "you"
      : `@${finalTarget.username}`
    : "…";

  /* Signed-out visitor on the self routes — there is no "your" list to show. */
  if (mode === "self" && selfChecked && !selfTarget) {
    return (
      <div className="public-profile-theme min-h-dvh text-white">
        <main className="mx-auto w-full max-w-xl px-4 pb-16 pt-4">
          <BackButton />
          <div
            className="mt-6 flex flex-col items-center gap-3 px-6 py-12 text-center"
            style={{
              background: "rgba(255,255,255,0.03)",
              border: "1px solid rgba(255,255,255,0.06)",
              borderRadius: 14,
            }}
          >
            <span className="text-2xl" aria-hidden>
              👻
            </span>
            <p style={{ fontSize: 14, fontWeight: 600, color: "rgba(255,255,255,0.8)" }}>
              Sign in to see your {title.toLowerCase()}
            </p>
            <a
              href="/login"
              className="mt-1 font-semibold"
              style={{
                fontSize: 13,
                color: "#ffffff",
                background: "linear-gradient(135deg, #22d3ee, #a855f7)",
                borderRadius: 20,
                padding: "8px 22px",
              }}
            >
              Sign in
            </a>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="public-profile-theme min-h-dvh text-white">
      <main className="mx-auto w-full max-w-xl px-4 pb-16 pt-4">
        <BackButton />

        <div className="mt-4">
          <h1 className="page-title" style={{ fontSize: 22, fontWeight: 700 }}>
            {title} of {who}
          </h1>
          <p className="mt-0.5 text-sm" style={{ color: "rgba(255,255,255,0.45)" }}>
            {people === null
              ? "Loading..."
              : people.length === 0
                ? kind === "followers"
                  ? "No followers yet."
                  : "Not following anyone yet."
                : `${people.length} ${people.length === 1 ? "person" : "people"}`}
          </p>
        </div>

        <div className="mt-5 flex flex-col gap-2.5">
          {people === null ? (
            Array.from({ length: 5 }, (_, index) => (
              <div
                key={index}
                className="flex items-center gap-3.5 rounded-2xl p-3.5"
                style={{ background: "rgba(255,255,255,0.04)" }}
              >
                <Skeleton width="3.5rem" height="3.5rem" rounded="full" />
                <div className="flex flex-1 flex-col gap-2">
                  <Skeleton height="0.9rem" width="40%" rounded="sm" />
                  <Skeleton height="0.7rem" width="60%" rounded="sm" />
                </div>
              </div>
            ))
          ) : people.length === 0 ? (
            <div
              className="flex flex-col items-center gap-2 px-6 py-14 text-center"
              style={{
                background: "rgba(255,255,255,0.03)",
                border: "1px solid rgba(255,255,255,0.06)",
                borderRadius: 14,
              }}
            >
              <span className="text-xl" aria-hidden>
                👻
              </span>
              <p style={{ fontSize: 13, fontWeight: 600, color: "rgba(255,255,255,0.7)" }}>
                {kind === "followers" ? "Nobody here yet" : "Nothing here yet"}
              </p>
            </div>
          ) : (
            <motion.div
              variants={staggerContainer(0.05)}
              initial="hidden"
              animate="visible"
              className="flex flex-col gap-2.5"
            >
              {people.map((person) => {
                const isMe = person.id === myId;
                const isFollowing = followingIds.has(person.id);
                return (
                  <FollowRow
                    key={person.id}
                    avatarUrl={avatarOrInitials(person.avatar_url, person.display_name || person.username)}
                    name={person.display_name || person.username}
                    subtitle={`@${person.username}`}
                    verified={verifiedIds.has(person.id)}
                    actions={
                      isMe ? (
                        <span
                          className="rounded-full px-3 py-1.5 font-semibold"
                          style={{
                            fontSize: 12,
                            color: "rgba(255,255,255,0.4)",
                            border: "1px solid rgba(255,255,255,0.1)",
                          }}
                        >
                          You
                        </span>
                      ) : (
                        <motion.button
                          type="button"
                          whileTap={reduced || togglingId === person.id ? undefined : { scale: 0.96 }}
                          transition={spring.snappy}
                          disabled={togglingId === person.id}
                          onClick={() => {
                            void handleToggle(person);
                          }}
                          className="rounded-full font-semibold disabled:opacity-60"
                          style={{
                            fontSize: 12,
                            padding: "6px 16px",
                            color: isFollowing ? "rgba(255,255,255,0.7)" : "#ffffff",
                            background: isFollowing
                              ? "transparent"
                              : "linear-gradient(135deg, #22d3ee, #a855f7)",
                            border: isFollowing ? "1px solid rgba(255,255,255,0.15)" : "none",
                          }}
                        >
                          {togglingId === person.id
                            ? "..."
                            : isFollowing
                              ? "Following"
                              : "Follow"}
                        </motion.button>
                      )
                    }
                  />
                );
              })}
            </motion.div>
          )}
        </div>
      </main>
    </div>
  );
}

function FollowRow({
  avatarUrl,
  name,
  subtitle,
  verified = false,
  actions,
}: {
  avatarUrl: string;
  name: string;
  subtitle: string;
  verified?: boolean;
  actions: React.ReactNode;
}) {
  return (
    <motion.div
      variants={staggerItem}
      className="person-row flex items-center gap-3.5 rounded-2xl p-3.5 sm:gap-4 sm:p-4"
    >
      <div className="relative shrink-0">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={avatarUrl}
          alt=""
          loading="lazy"
          className="h-14 w-14 rounded-full object-cover"
          style={{
            border: "1px solid var(--theme-glass-border)",
            background: "var(--fill-2)",
          }}
        />
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        <div className="min-w-0 flex-1">
          <p className="card-title flex items-center gap-1.5">
            <span className="truncate">{name}</span>
            {verified && <VerifiedBadge size="compact" />}
          </p>
          <p className="truncate text-xs theme-text-muted">{subtitle}</p>
        </div>

        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      </div>
    </motion.div>
  );
}
