"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { motion } from "framer-motion";
import { BarChart3, Bell, ChevronLeft, MoreHorizontal } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import BottomNavigation from "@/components/BottomNavigation";
import { Skeleton } from "@/components/Skeleton";
import { staggerContainer, staggerItem, spring } from "@/lib/motion";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";
import VerificationModal from "@/components/verification/VerificationModal";
import WalletChip from "@/components/profile/WalletChip";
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
 * On desktop (lg+) the page grows into a genuine two-column application
 * layout instead of a phone-width strip: the identity summary (avatar,
 * stats, actions, link) becomes a sticky rail on the left, and the tabs +
 * post grid take the remaining width. On smaller screens everything stacks
 * in the single column above.
 *
 * Read-only by design: every edit the old page did inline now happens in the
 * Edit profile sheet (display name, username, bio, Cloudinary avatar), and
 * every account link it listed now lives in the ⋯ sheet. The verification
 * card's five states moved onto the verified row, and logout travels with the
 * account links. Nothing from the old page is gone — it is reorganised.
 *
 * Theme: the page follows the global appearance setting. Every surface reads
 * the semantic --theme-* tokens; the only fixed-dark artwork is the cover
 * banner itself, which is content rather than chrome.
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
      <main className="min-h-dvh pb-10" style={{ color: "var(--theme-text)" }}>
        <ProfileCover />
        <div className="mx-auto w-full max-w-xl px-4 lg:max-w-5xl">
          <div className="mx-auto -mt-11 flex justify-center lg:justify-start lg:pl-6">
            <Skeleton width="5.5rem" height="5.5rem" rounded="full" />
          </div>
          <div className="mt-4 flex flex-col items-center gap-2.5 lg:items-start lg:pl-6">
            <Skeleton height="1.4rem" width="45%" rounded="md" />
            <Skeleton height="0.85rem" width="30%" rounded="sm" />
            <Skeleton className="mt-1" height="0.75rem" width="70%" rounded="sm" />
          </div>
          <div
            className="mt-4"
            style={{
              background: "var(--fill-1)",
              border: "1px solid var(--hairline)",
              borderRadius: 16,
              marginTop: 16,
              padding: 16,
            }}
          >
            <Skeleton height="2rem" width="100%" rounded="lg" />
          </div>
        </div>
      </main>
    );
  }

  const verified = Boolean(verification?.verified);

  /* The identity summary — one tree, rendered in the sticky left rail on
     desktop and inline in the column on mobile. */
  const identity = (
    <motion.div
      variants={staggerContainer(0.06)}
      initial={reduced ? false : "hidden"}
      animate="visible"
    >
      <motion.div variants={staggerItem}>
        <div className="lg:hidden">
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
        </div>
        {/* Desktop: the avatar sits on the cover edge inside the rail. */}
        <div className="hidden lg:block lg:-mt-[84px]">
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
        </div>
      </motion.div>

      <motion.div variants={staggerItem}>
        <IdentityBlock
          displayName={profile.display_name}
          username={profile.username}
          bio={profile.bio}
          verified={verified}
        />
      </motion.div>

      {/* The coin balance, moved here when Coins left the navbar (§4). */}
      <motion.div variants={staggerItem}>
        <WalletChip userId={profile.id} />
      </motion.div>

      {/* ── STATS ───────────────────────────────────────────────── */}
      <motion.div variants={staggerItem}>
        <ProfileStatsRow stats={stats} friendsHref="/friends?tab=friends" />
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
      <motion.div variants={staggerItem} className="flex gap-2" style={{ marginTop: 12 }}>
        {/* Profile action buttons: COLOURED and CASED, never a stroke. The
            primary CTA is a filled brand gradient with white type — the same
            treatment as the Edit-profile Save button — and the icon buttons
            are solid elevated tiles with full-ink icons, visible in both
            themes. */}
        <Link
          href="/analytics"
          className="flex h-11 flex-1 items-center justify-center gap-1.5 font-bold transition-opacity hover:opacity-90"
          style={{
            borderRadius: 14,
            background:
              "linear-gradient(100deg, var(--theme-accent-purple) 0%, var(--theme-accent-to) 45%, var(--theme-accent-from) 100%)",
            color: "#ffffff",
            fontSize: 13.5,
            textShadow: "0 1px 10px rgba(5, 5, 20, 0.28)",
            boxShadow:
              "0 4px 20px color-mix(in srgb, var(--theme-accent-purple) 32%, transparent), inset 0 1px 0 rgba(255,255,255,0.22)",
          }}
        >
          <BarChart3 size={15} aria-hidden />
          My Analytics
        </Link>

        <Link
          href="/settings"
          aria-label="Notification settings"
          className="grid h-11 w-11 flex-none place-items-center transition-colors hover:bg-[var(--fill-2)]"
          style={{
            borderRadius: 14,
            background: "var(--theme-elevated)",
            border: "1px solid var(--theme-border)",
            color: "var(--theme-text)",
            boxShadow: "var(--elev-1)",
          }}
        >
          <Bell size={16} aria-hidden />
        </Link>

        <motion.button
          type="button"
          aria-label="Account options"
          onClick={() => setOptionsOpen(true)}
          whileTap={reduced ? undefined : { scale: 0.96 }}
          transition={spring.snappy}
          className="grid h-11 w-11 flex-none place-items-center transition-colors hover:bg-[var(--fill-2)]"
          style={{
            borderRadius: 14,
            background: "var(--theme-elevated)",
            border: "1px solid var(--theme-border)",
            color: "var(--theme-text)",
            boxShadow: "var(--elev-1)",
          }}
        >
          <MoreHorizontal size={17} aria-hidden />
        </motion.button>
      </motion.div>

      {/* ── WHISPER LINK ROW ────────────────────────────────────── */}
      <motion.div variants={staggerItem}>
        <WhisperLinkRow username={profile.username || "username"} />
      </motion.div>
    </motion.div>
  );

  return (
    <div className="min-h-dvh" style={{ color: "var(--theme-text)" }}>
      <motion.main className="min-h-dvh pb-28" initial="hidden" animate="visible">
        {/* ── MOBILE / TABLET: single column ─────────────────────── */}
        <div className="mx-auto w-full max-w-xl lg:hidden">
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
          <div className="px-4">{identity}</div>
          <div className="px-4">
            <motion.div variants={staggerItem}>
              <ProfileContent profileId={profile.id} myId={profile.id} isOwn />
            </motion.div>
          </div>
        </div>

        {/* ── DESKTOP: full-width cover + two-column body ────────── */}
        <div className="hidden lg:block">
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

          <div className="profile-desktop-shell mx-auto w-full max-w-7xl px-6">
            <div className="grid grid-cols-[minmax(310px,360px)_minmax(0,1fr)] gap-8">
              <div className="pt-0">
                <div className="sticky top-4">{identity}</div>
              </div>
              <motion.div variants={staggerItem} className="min-w-0 pt-4">
                <ProfileContent profileId={profile.id} myId={profile.id} isOwn />
              </motion.div>
            </div>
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
