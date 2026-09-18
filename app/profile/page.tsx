"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { motion } from "framer-motion";
import { ChevronLeft } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import BottomNavigation from "@/components/BottomNavigation";
import { Skeleton } from "@/components/Skeleton";
import { staggerContainer, staggerItem, spring } from "@/lib/motion";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";
import VerificationModal from "@/components/verification/VerificationModal";
import { fetchMyVerificationStatus, type VerificationStatus } from "@/lib/verification";
import EditProfileModal from "@/components/EditProfileModal";
import ProfileOptionsSheet from "@/components/profile/ProfileOptionsSheet";
import {
  COVER_EDGE_CSS,
  IdentityBlock,
  ProfileAvatar,
  ProfileCover,
  ProfileStatsRow,
  useProfileStats,
  VerifiedRow,
  WhisperLinkRow,
  type VerificationRowState,
} from "@/components/profile/ProfileShared";
import ProfileContent from "@/components/profile/ProfileContent";

/* --------------------------------------------------------------------------
 * The redesigned own-profile page.
 *
 * Layout, top to bottom:
 *   Cover banner → Avatar overlapping cover → Name/handle/bio → Stats row →
 *   Verified row → Action buttons → Whisper link row → Tab bar → Content grid
 *
 * Read-only by design: every edit the old page did inline now happens in the
 * Edit profile sheet (display name, username, bio, Cloudinary avatar), and
 * every account link it listed now lives in the ⋯ sheet. The verification
 * card's five states moved onto the verified row, and logout travels with the
 * account links. Nothing from the old page is gone — it is reorganised.
 *
 * The page runs inside `public-profile-theme`, the same deliberate dark
 * isolation the /u pages use: the design's palette (cyan→purple on deep
 * navy) is the brand, and it must render identically whatever the user's
 * appearance setting is.
 * ------------------------------------------------------------------------ */

type ProfileRow = {
  id: string;
  display_name: string | null;
  username: string | null;
  bio: string | null;
  avatar_url: string | null;
};

export default function ProfilePage() {
  const router = useRouter();
  const reduced = useSafeReducedMotion();

  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [initialLoad, setInitialLoad] = useState(true);
  const [verification, setVerification] = useState<VerificationStatus | null>(null);
  const [verificationOpen, setVerificationOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function loadProfile() {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session) {
        router.push("/login");
        return;
      }

      const { data } = await supabase
        .from("profiles")
        .select("id, display_name, username, bio, avatar_url")
        .eq("id", session.user.id)
        .single();

      if (cancelled) return;

      if (data) setProfile(data as ProfileRow);
      setInitialLoad(false);

      /* Non-blocking: the row shows "Get Verified" while this resolves. */
      fetchMyVerificationStatus()
        .then((status) => {
          if (!cancelled) setVerification(status);
        })
        .catch(() => {});
    }

    loadProfile();
    return () => {
      cancelled = true;
    };
  }, [router]);

  const stats = useProfileStats(profile?.id ?? null);

  const verificationState: VerificationRowState =
    verification?.verified
      ? "verified"
      : verification?.latest?.status === "pending"
        ? "pending"
        : verification?.latest?.status === "rejected"
          ? "rejected"
          : verification?.latest
            ? verification.latest.status === "expired"
              ? "expired"
              : "none"
            : verification
              ? "none"
              : "none";

  /* The old page was a sub-screen with a back button; the new one is a home
     tab (BottomNavigation), but a deep-linked visitor who arrives here from a
     share link keeps a way out. */
  const canGoBack = typeof window !== "undefined" && window.history.length > 1;

  if (initialLoad || !profile) {
    return (
      <div className="public-profile-theme min-h-dvh text-white">
        <main className="min-h-dvh pb-10">
          <ProfileCover />
          <div className="mx-auto w-full max-w-xl px-4">
            <div className="mx-auto -mt-11 flex justify-center" style={{ width: 88, height: 88 }}>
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
                marginTop: 16,
                padding: 16,
              }}
            >
              <Skeleton height="2rem" width="100%" rounded="lg" />
            </div>
          </div>
        </main>
      </div>
    );
  }

  const verified = Boolean(verification?.verified);

  return (
    <div className="public-profile-theme min-h-dvh text-white">
      <motion.main
        className="min-h-dvh pb-28"
        initial="hidden"
        animate="visible"
      >
        <div className="mx-auto w-full max-w-xl">
          {/* ── COVER ─────────────────────────────────────────────────── */}
          <div className="relative">
            <ProfileCover onEdit={() => setEditOpen(true)} />
            {canGoBack && (
              <button
                type="button"
                onClick={() => router.back()}
                aria-label="Go back"
                className="absolute left-4 top-4 grid h-8 w-8 place-items-center rounded-full transition-colors hover:bg-white/15"
                style={{
                  background: "rgba(255,255,255,0.1)",
                  border: "1px solid rgba(255,255,255,0.15)",
                  color: "rgba(255,255,255,0.85)",
                }}
              >
                <ChevronLeft size={18} />
              </button>
            )}
          </div>

          <div className="px-4">
            {/* ── AVATAR + IDENTITY ─────────────────────────────────────── */}
            <motion.div
              variants={staggerContainer(0.06)}
              initial={reduced ? false : "hidden"}
              animate="visible"
            >
              <motion.div variants={staggerItem}>
                <ProfileAvatar
                  avatarUrl={profile.avatar_url}
                  displayName={profile.display_name}
                  username={profile.username}
                  showCamera
                  onAvatarUploaded={(url) =>
                    setProfile((current) =>
                      current ? { ...current, avatar_url: url } : current
                    )
                  }
                />
              </motion.div>

              <motion.div variants={staggerItem}>
                <IdentityBlock
                  displayName={profile.display_name}
                  username={profile.username}
                  bio={profile.bio}
                  verified={verified}
                />
              </motion.div>

              {/* ── STATS ───────────────────────────────────────────────── */}
              <motion.div variants={staggerItem}>
                <ProfileStatsRow
                  stats={stats}
                  followersHref="/profile/followers"
                  followingHref="/profile/following"
                />
              </motion.div>

              {/* ── VERIFIED ROW ──────────────────────────────────────────
                  Own profile: the row is the verification entry point in all
                  five states (the old card's full behaviour, one row). */}
              <motion.div variants={staggerItem}>
                <VerifiedRow
                  state={verificationState}
                  expiresAt={verification?.expires_at ?? null}
                  onClick={() => setVerificationOpen(true)}
                />
              </motion.div>

              {/* ── ACTION BUTTONS ──────────────────────────────────────── */}
              <motion.div
                variants={staggerItem}
                className="flex gap-2"
                style={{ marginTop: 12 }}
              >
                <Link
                  href="/analytics"
                  className="flex flex-1 items-center justify-center transition-opacity hover:opacity-90"
                  style={{
                    height: 40,
                    borderRadius: 12,
                    border: "1px solid transparent",
                    background:
                      "linear-gradient(#0a0814, #0a0814) padding-box, linear-gradient(to right, #22d3ee, #a855f7) border-box",
                    fontWeight: 600,
                    fontSize: 13.5,
                  }}
                >
                  <span aria-hidden>📊</span>
                  <span
                    style={{
                      background: "linear-gradient(to right, #22d3ee, #a855f7)",
                      WebkitBackgroundClip: "text",
                      backgroundClip: "text",
                      color: "transparent",
                    }}
                  >
                    My Analytics
                  </span>
                </Link>

                <Link
                  href="/settings"
                  aria-label="Notification settings"
                  className="grid flex-none place-items-center text-[15px] transition-colors hover:bg-white/10"
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 12,
                    background: "rgba(255,255,255,0.06)",
                    border: "1px solid rgba(255,255,255,0.1)",
                  }}
                >
                  <span aria-hidden>🔔</span>
                </Link>

                <motion.button
                  type="button"
                  aria-label="Account options"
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
              <motion.div variants={staggerItem}>
                <WhisperLinkRow username={profile.username || "username"} />
              </motion.div>

              {/* ── TABS + CONTENT GRID ─────────────────────────────────── */}
              <motion.div variants={staggerItem}>
                <ProfileContent profileId={profile.id} myId={profile.id} isOwn />
              </motion.div>
            </motion.div>
          </div>
        </div>

        <BottomNavigation />
      </motion.main>

      {/* ── Overlays ──────────────────────────────────────────────────── */}
      <EditProfileModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        initial={{
          displayName: profile.display_name || "",
          username: profile.username || "",
          bio: profile.bio || "",
        }}
        onSaved={(next) =>
          setProfile((current) =>
            current
              ? {
                  ...current,
                  display_name: next.displayName,
                  username: next.username,
                  bio: next.bio,
                }
              : current
          )
        }
      />

      <ProfileOptionsSheet open={optionsOpen} onClose={() => setOptionsOpen(false)} mode="own" />

      <VerificationModal
        open={verificationOpen}
        onClose={() => setVerificationOpen(false)}
        onStatusChange={setVerification}
      />

      <style>{COVER_EDGE_CSS}</style>
    </div>
  );
}
