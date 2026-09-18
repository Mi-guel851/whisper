"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { motion } from "framer-motion";
import { supabase } from "@/lib/supabase/client";
import AmbientFloaters from "@/components/AmbientFloaters";
import WhisperWordCloud from "@/components/WhisperWordCloud";
import BottomNavigation from "@/components/BottomNavigation";
import { Skeleton } from "@/components/Skeleton";
import { fadeUp, respectMotion, spring } from "@/lib/motion";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import { fetchProfileVerified } from "@/lib/verification";
import {
  COVER_EDGE_CSS,
  IdentityBlock,
  ProfileAvatar,
  ProfileCover,
  ProfileStatsRow,
  useProfileStats,
  VerifiedRow,
  WhisperLinkRow,
} from "@/components/profile/ProfileShared";
import ProfileContent from "@/components/profile/ProfileContent";
import ProfileOptionsSheet from "@/components/profile/ProfileOptionsSheet";
import SendWhisperSheet from "@/components/profile/SendWhisperSheet";

/* --------------------------------------------------------------------------
 * The redesigned public profile (another user's /u/[username]).
 *
 * Same layout as /profile, other-user mode:
 *   Cover → Avatar → Name/handle/bio → Stats → Verified row (when verified) →
 *   Send anonymous whisper + Follow + ⋯ → Whisper link row → Tabs → Grid
 *
 * Preserved from the old page, end to end:
 *   - the anonymous send form (rotating placeholder, dice, image attach,
 *     sender context, paper-plane flight, success state) — now opened by the
 *     "✉️ Send anonymous whisper" button, every behaviour intact;
 *   - the realtime profile channel, so a bio or avatar edit crossfades in;
 *   - the profile_views insert on arrival;
 *   - the public verification boolean for the badge;
 *   - the not-found and loading states;
 *   - the ambient floaters and word wall behind the card.
 * ------------------------------------------------------------------------ */

/** The columns this page reads. One list, so the fetch and the realtime
 *  refetch can never drift apart and quietly stop showing a field. */
const PROFILE_COLUMNS = "id, username, avatar_url, display_name, bio";

type PublicProfileRow = {
  id: string;
  username: string;
  avatar_url: string | null;
  display_name: string | null;
  bio: string | null;
};

export default function PublicProfile() {
  const params = useParams();
  const username = params.username as string;
  const reduced = useSafeReducedMotion();

  const [profile, setProfile] = useState<PublicProfileRow | null>(null);
  const [checkingProfile, setCheckingProfile] = useState(true);
  /* Server-computed (profile_is_verified_by_username): true only while the
     owner has Whisper Officials–approved verification that hasn't expired. */
  const [ownerVerified, setOwnerVerified] = useState(false);
  const [myId, setMyId] = useState<string | null>(null);
  const [following, setFollowing] = useState<boolean | null>(null);
  const [sendOpen, setSendOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);

  const itemVariants = useMemo(() => respectMotion(fadeUp, reduced), [reduced]);

  useEffect(() => {
    let cancelled = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    async function loadProfile() {
      const { data: { session } } = await supabase.auth.getSession();
      if (!cancelled && session) setMyId(session.user.id);

      const { data } = await supabase
        .from("profiles")
        .select(PROFILE_COLUMNS)
        .eq("username", username)
        .single<PublicProfileRow>();

      if (cancelled) return;

      if (data) {
        setProfile(data);

        /* Fire-and-forget: the badge is one boolean, answered by the server.
           Fails quiet — a fetch error reads as "not verified", never as a
           broken page. */
        fetchProfileVerified(username)
          .then((verified) => {
            if (!cancelled) setOwnerVerified(verified);
          })
          .catch(() => {});

        /* Subscribe by id rather than username, so the filter keeps matching if
           the owner renames themselves mid-visit — and so the row this page is
           actually showing is the only one it listens to.

           Filtered server-side: an unfiltered `profiles` subscription would push
           every profile edit in the app to every open link page.

           Degrades quietly. Until
           202608190001_profiles_realtime_public_fields.sql is applied, profiles
           isn't in the realtime publication and this channel simply never fires
           — the bio still renders from the fetch above, just not live. */
        channel = supabase
          .channel(`public-profile-${data.id}-${Date.now()}`)
          .on(
            "postgres_changes",
            {
              event: "UPDATE",
              schema: "public",
              table: "profiles",
              filter: `id=eq.${data.id}`,
            },
            (payload) => {
              if (cancelled) return;
              /* Merged, not replaced. `payload.new` carries only the columns
                 the publication publishes, which is a deliberately narrow list
                 (see the migration) and could narrow further. Merging means a
                 partial payload updates what it covers instead of blanking the
                 avatar on a bio-only edit. */
              setProfile((current) =>
                current
                  ? { ...current, ...(payload.new as Partial<PublicProfileRow>) }
                  : current
              );
            }
          )
          .subscribe();

        /* Fire-and-forget: a view count is not worth delaying first paint for. */
        void supabase.from("profile_views").insert({ profile_id: data.id });
      }

      setCheckingProfile(false);
    }

    loadProfile();

    return () => {
      cancelled = true;
      if (channel) supabase.removeChannel(channel);
    };
  }, [username]);

  const profileId = profile?.id ?? null;

  /* Does the viewer follow this user? Read on arrival so the button never
     flashes the wrong state. */
  useEffect(() => {
    if (!myId || !profileId) return;
    let alive = true;

    async function run() {
      const { data } = await supabase
        .from("follows")
        .select("following_id")
        .eq("follower_id", myId)
        .eq("following_id", profileId)
        .maybeSingle();
      if (alive) setFollowing(Boolean(data));
    }

    void run();
    return () => {
      alive = false;
    };
  }, [myId, profileId]);

  const stats = useProfileStats(profileId);

  if (checkingProfile) {
    return (
      <div className="public-profile-theme">
        <main className="relative min-h-dvh overflow-hidden text-white">
          <AmbientFloaters />
          <WhisperWordCloud />
          <div className="relative z-10">
            <ProfileCover />
            <div className="mx-auto w-full max-w-xl px-4">
              <div className="mx-auto -mt-11" style={{ width: 88, height: 88 }}>
                <Skeleton width="5.5rem" height="5.5rem" rounded="full" />
              </div>
              <div className="mt-4 flex flex-col items-center gap-2.5">
                <Skeleton height="1.4rem" width="45%" rounded="md" />
                <Skeleton height="0.85rem" width="30%" rounded="sm" />
                <Skeleton className="mt-1" height="0.75rem" width="70%" rounded="sm" />
              </div>
              <div
                className="mt-4"
                style={{
                  background: "rgba(255,255,255,0.04)",
                  border: "1px solid rgba(255,255,255,0.07)",
                  borderRadius: 16,
                  padding: 16,
                }}
              >
                <Skeleton height="2rem" width="100%" rounded="lg" />
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="public-profile-theme">
        <main className="flex min-h-dvh items-center justify-center px-6 text-center text-white">
          <div>
            <h1 className="page-title mb-2">User not found</h1>
            <p className="page-subtitle">
              @{username} doesn&apos;t exist on Whisper.
            </p>
          </div>
        </main>
      </div>
    );
  }

  async function handleFollowToggle() {
    if (!myId || !profileId) return;

    const next = !following;
    const result = next
      ? await supabase
          .from("follows")
          .insert({ follower_id: myId, following_id: profileId })
      : await supabase
          .from("follows")
          .delete()
          .eq("follower_id", myId)
          .eq("following_id", profileId);

    if (result.error) {
      /* 23505 = already followed (a double-tap race). Treat as success. */
      if (result.error.code !== "23505") return;
    }
    setFollowing(next);
  }

  return (
    <div className="public-profile-theme">
      <main className="relative min-h-dvh overflow-x-clip pb-10 text-white">
        {/* Behind everything, as before: the drifting emoji and the word wall. */}
        <AmbientFloaters />
        <WhisperWordCloud />

        <motion.div
          className="relative z-10 mx-auto w-full max-w-xl"
          initial="hidden"
          animate="visible"
          transition={{ staggerChildren: 0.06, delayChildren: 0.04 }}
        >
          {/* ── COVER ─────────────────────────────────────────────────── */}
          <motion.div variants={itemVariants}>
            <ProfileCover />
          </motion.div>

          <div className="px-4">
            {/* ── AVATAR + IDENTITY ───────────────────────────────────── */}
            <motion.div variants={itemVariants}>
              <ProfileAvatar
                avatarUrl={profile.avatar_url}
                displayName={profile.display_name}
                username={profile.username}
              />
            </motion.div>

            <motion.div variants={itemVariants}>
              <IdentityBlock
                displayName={profile.display_name}
                username={profile.username}
                bio={profile.bio}
                verified={ownerVerified}
              />
            </motion.div>

            {/* ── STATS ───────────────────────────────────────────────── */}
            <motion.div variants={itemVariants}>
              <ProfileStatsRow
                stats={stats}
                followersHref={`/u/${encodeURIComponent(username)}/followers`}
                followingHref={`/u/${encodeURIComponent(username)}/following`}
              />
            </motion.div>

            {/* ── VERIFIED ROW (when the owner is verified) ─────────────── */}
            {ownerVerified && (
              <motion.div variants={itemVariants}>
                <VerifiedRow
                  state="verified"
                  expiresAt={null}
                  label="Verified by Whisper Officials"
                />
              </motion.div>
            )}

            {/* ── ACTION BUTTONS ──────────────────────────────────────── */}
            <motion.div
              variants={itemVariants}
              className="flex gap-2"
              style={{ marginTop: 12 }}
            >
              <motion.button
                type="button"
                onClick={() => setSendOpen(true)}
                whileTap={reduced ? undefined : { scale: 0.985 }}
                transition={spring.snappy}
                className="flex flex-1 items-center justify-center font-semibold text-white"
                style={{
                  height: 40,
                  borderRadius: 12,
                  fontSize: 13.5,
                  fontWeight: 600,
                  background: "linear-gradient(135deg, #22d3ee 0%, #a855f7 100%)",
                  boxShadow: "0 4px 20px rgba(168,85,247,0.3)",
                }}
              >
                <span aria-hidden>✉️</span> Send anonymous whisper
              </motion.button>

              {/* Follow toggle — fills with the brand gradient while
                  following; the bell keeps its spot from the old row. */}
              <motion.button
                type="button"
                aria-label={following ? "Unfollow" : "Follow"}
                aria-pressed={Boolean(following)}
                onClick={() => {
                  void handleFollowToggle();
                }}
                disabled={!myId || following === null}
                whileTap={reduced || !myId ? undefined : { scale: 0.96 }}
                transition={spring.snappy}
                className="grid flex-none place-items-center text-[15px] disabled:opacity-60"
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 12,
                  background: following
                    ? "linear-gradient(135deg, #22d3ee, #a855f7)"
                    : "rgba(255,255,255,0.06)",
                  border: following
                    ? "1px solid transparent"
                    : "1px solid rgba(255,255,255,0.1)",
                }}
              >
                <span aria-hidden>🔔</span>
              </motion.button>

              <motion.button
                type="button"
                aria-label="Profile options"
                onClick={() => setOptionsOpen(true)}
                whileTap={reduced ? undefined : { scale: 0.96 }}
                transition={spring.snappy}
                className="grid flex-none place-items-center font-bold text-white transition-colors hover:bg-white/10"
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 12,
                  background: "rgba(255,255,255,0.06)",
                  border: "1px solid rgba(255,255,255,0.1)",
                  fontSize: 16,
                }}
              >
                <span aria-hidden>⋯</span>
              </motion.button>
            </motion.div>

            {/* ── WHISPER LINK ROW ────────────────────────────────────── */}
            <motion.div variants={itemVariants}>
              <WhisperLinkRow username={profile.username} />
            </motion.div>

            {/* ── TABS + CONTENT GRID ─────────────────────────────────── */}
            <motion.div variants={itemVariants}>
              <ProfileContent profileId={profile.id} myId={myId} isOwn={false} />
            </motion.div>
          </div>
        </motion.div>

        {/* The tab bar arrives with signed-in users, exactly as on /profile.
            Anonymous visitors get the page chrome-free, as before. */}
        {myId && <BottomNavigation />}
      </main>

      {/* ── Overlays ──────────────────────────────────────────────────── */}
      <SendWhisperSheet
        open={sendOpen}
        onClose={() => setSendOpen(false)}
        receiver={{
          id: profile.id,
          username: profile.username,
          displayName: profile.display_name,
          avatarUrl: profile.avatar_url,
          verified: ownerVerified,
        }}
      />

      <ProfileOptionsSheet
        open={optionsOpen}
        onClose={() => setOptionsOpen(false)}
        mode="other"
        profile={{
          id: profile.id,
          username: profile.username,
          displayName: profile.display_name,
        }}
      />

      <style>{COVER_EDGE_CSS}</style>
    </div>
  );
}
