"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { motion } from "framer-motion";
import { BarChart3, Settings, ChevronLeft, MoreHorizontal } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { getMyDisplayName } from "@/lib/chatNames";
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
import { getCachedSession, peekSession } from "@/lib/supabase/session";
import {
  peekProfileCache,
  profileCacheFresh,
  revalidateProfileCache,
  writeProfileCache,
} from "@/lib/profilePageCache";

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
 * Theme: the page follows the global appearance setting. Its cover and
 * surfaces use the same semantic theme tokens as the rest of the app.
 * ------------------------------------------------------------------------ */

type ProfileRow = {
  id: string;
  display_name: string | null;
  username: string | null;
  bio: string | null;
  avatar_url: string | null;
};

type OwnProfileSnapshot = {
  profile: ProfileRow;
  verification: VerificationStatus | null;
};

/* Scroll position survives leaving the tab, keyed by account. */
let savedScroll: { userId: string; y: number } | null = null;

export default function ProfilePage() {
  const router = useRouter();
  const reduced = useSafeReducedMotion();

  /* Cache-first revisit: seed synchronously from the session snapshot
     (lib/profilePageCache.ts) so returning to Profile paints instantly —
     no skeleton replay. Seeded only when the signed-in account matches
     the snapshot key, so an account switch never paints the previous
     account. Cold first visit still skeletons once. */
  const [seed] = useState(() => {
    const uid = peekSession()?.user?.id;
    return uid
      ? { uid, entry: peekProfileCache<OwnProfileSnapshot>(`own-profile:${uid}`) }
      : null;
  });
  const seeded = Boolean(seed?.entry?.value);
  const [profile, setProfileState] = useState<ProfileRow | null>(
    seed?.entry?.value.profile ?? null
  );
  const [initialLoad, setInitialLoad] = useState(!seeded);
  const [verification, setVerificationState] = useState<VerificationStatus | null>(
    seed?.entry?.value.verification ?? null
  );
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const verificationRef = useRef(verification);
  verificationRef.current = verification;

  /* Every local edit (avatar, edit sheet, verification) writes through to
     the snapshot, so a revisit never resurrects the pre-edit profile. */
  const setProfile = (
    next: ProfileRow | null | ((current: ProfileRow | null) => ProfileRow | null)
  ) => {
    const value = typeof next === "function" ? next(profileRef.current) : next;
    profileRef.current = value;
    setProfileState(value);
    if (value) {
      writeProfileCache<OwnProfileSnapshot>(`own-profile:${value.id}`, {
        profile: value,
        verification: verificationRef.current,
      });
    }
  };
  const setVerification = (next: VerificationStatus | null) => {
    verificationRef.current = next;
    setVerificationState(next);
    const current = profileRef.current;
    if (current) {
      writeProfileCache<OwnProfileSnapshot>(`own-profile:${current.id}`, {
        profile: current,
        verification: next,
      });
    }
  };

  /* Restore scroll on a seeded revisit; remember it on the way out. */
  useLayoutEffect(() => {
    if (!seeded || !seed || savedScroll?.userId !== seed.uid || savedScroll.y <= 0) return;
    const y = savedScroll.y;
    const frame = requestAnimationFrame(() => window.scrollTo(0, y));
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const uid = seed?.uid ?? profileRef.current?.id;
    if (!uid) return;
    const remember = () => {
      savedScroll = { userId: uid, y: window.scrollY };
    };
    window.addEventListener("scroll", remember, { passive: true });
    return () => {
      remember();
      window.removeEventListener("scroll", remember);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [verificationOpen, setVerificationOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function loadProfile() {
      const session = await getCachedSession();

      if (!session) {
        router.push("/login");
        return;
      }

      /* Fresh snapshot: no refetch at all. Stale snapshot: the seeded
         profile stays painted while this revalidates silently behind it
         (deduped per account) and swaps in place — never a skeleton. */
      const key = `own-profile:${session.user.id}`;
      const cached = peekProfileCache<OwnProfileSnapshot | null>(key);
      if (cached?.value && profileCacheFresh(cached)) {
        setInitialLoad(false);
        return;
      }

      try {
        const snapshot = await revalidateProfileCache<OwnProfileSnapshot | null>(
          key,
          async () => {
            const [{ data }, displayName, status] = await Promise.all([
              supabase
                .from("profiles")
                .select("id, username, bio, avatar_url")
                .eq("id", session.user.id)
                .single(),
              getMyDisplayName().catch(() => null),
              fetchMyVerificationStatus().catch(() => null),
            ]);
            if (!data) return null;
            return {
              profile: { ...data, display_name: displayName } as ProfileRow,
              verification: status,
            };
          }
        );
        if (cancelled) return;
        if (snapshot) {
          /* Write through the refs first so setProfile's cache write does
             not clobber the fresh verification with the seeded one. */
          verificationRef.current = snapshot.verification;
          setVerificationState(snapshot.verification);
          setProfile(snapshot.profile);
        }
      } catch {
        /* A failed revalidate keeps the seeded profile on screen. */
      }
      if (!cancelled) setInitialLoad(false);
    }

    loadProfile();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      <main className="own-profile-page min-h-dvh pb-10" style={{ color: "var(--theme-text)" }}>
        <ProfileCover appearance="own" />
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
      className="own-profile-identity-stack"
      variants={staggerContainer(0.06)}
      initial={reduced || seeded ? false : "hidden"}
      animate="visible"
    >
      <motion.div variants={staggerItem}>
        <div className="lg:hidden">
          <ProfileAvatar
            className="own-profile-avatar"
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
            className="own-profile-avatar"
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
          userId={profile.id}
          appearance="own"
        />
      </motion.div>

      {/* The coin balance, moved here when Coins left the navbar (§4). */}
      <motion.div variants={staggerItem}>
        <WalletChip userId={profile.id} />
      </motion.div>

      {/* ── STATS ───────────────────────────────────────────────── */}
      <motion.div variants={staggerItem}>
        <ProfileStatsRow
          stats={stats}
          friendsHref="/friends?tab=friends"
          appearance="own"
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
          appearance="own"
        />
      </motion.div>

      {/* ── ACTION BUTTONS ──────────────────────────────────────── */}
      <motion.div
        variants={staggerItem}
        className="own-profile-actions flex gap-2"
        style={{ marginTop: 12 }}
      >
        {/* Profile action buttons: COLOURED and CASED, never a stroke. The
            primary CTA is a filled brand gradient with white type — the same
            treatment as the Edit-profile Save button — and the icon buttons
            are solid elevated tiles with full-ink icons, visible in both
            themes. */}
        <Link
          href="/analytics"
          className="own-profile-analytics flex h-12 flex-1 items-center justify-center gap-2 font-bold transition-opacity hover:opacity-90"
          style={{
            borderRadius: 15,
            background: "var(--own-profile-brand-gradient)",
            color: "var(--own-profile-brand-ink, #ffffff)",
            fontSize: 13.5,
            boxShadow: "var(--elev-1)",
          }}
        >
          <BarChart3 size={15} aria-hidden />
          My Analytics
        </Link>

        <Link
          href="/settings"
          aria-label="Settings"
          className="own-profile-icon-action grid h-12 w-12 flex-none place-items-center transition-colors hover:bg-[var(--fill-2)]"
          style={{
            borderRadius: 15,
            background: "var(--theme-glass-strong)",
            border: "1px solid var(--theme-glass-border)",
            color: "var(--theme-text)",
            boxShadow: "var(--elev-1), inset 0 1px 0 var(--theme-glass-sheen)",
          }}
        >
          <Settings size={16} aria-hidden />
        </Link>

        <motion.button
          type="button"
          aria-label="Account options"
          onClick={() => setOptionsOpen(true)}
          
          transition={spring.snappy}
          className="own-profile-icon-action grid h-12 w-12 flex-none place-items-center transition-colors hover:bg-[var(--fill-2)]"
          style={{
            borderRadius: 15,
            background: "var(--theme-glass-strong)",
            border: "1px solid var(--theme-glass-border)",
            color: "var(--theme-text)",
            boxShadow: "var(--elev-1), inset 0 1px 0 var(--theme-glass-sheen)",
          }}
        >
          <MoreHorizontal size={17} aria-hidden />
        </motion.button>
      </motion.div>

      {/* ── WHISPER LINK ROW ────────────────────────────────────── */}
      <motion.div variants={staggerItem}>
        <WhisperLinkRow username={profile.username || "username"} appearance="own" />
      </motion.div>
    </motion.div>
  );

  return (
    <div className="own-profile-page min-h-dvh" style={{ color: "var(--theme-text)" }}>
      <motion.main className="min-h-dvh pb-28" initial="hidden" animate="visible">
        {/* ── MOBILE / TABLET: single column ─────────────────────── */}
        <div className="mx-auto w-full max-w-xl lg:hidden">
          <div className="relative">
            <ProfileCover onEdit={() => setEditOpen(true)} appearance="own" avatarUrl={profile.avatar_url} />
            {canGoBack && (
              <button
                type="button"
                onClick={() => router.back()}
                aria-label="Go back"
                className="own-profile-back absolute left-4 top-4 grid h-10 w-10 place-items-center rounded-full transition-colors"
                style={{
                  background: "var(--own-profile-cover-control-bg)",
                  border: "1px solid var(--own-profile-cover-control-border)",
                  color: "var(--own-profile-cover-control-ink)",
                  backdropFilter: "blur(8px)",
                  WebkitBackdropFilter: "blur(8px)",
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
            <ProfileCover onEdit={() => setEditOpen(true)} appearance="own" avatarUrl={profile.avatar_url} />
            {canGoBack && (
              <button
                type="button"
                onClick={() => router.back()}
                aria-label="Go back"
                className="own-profile-back absolute left-4 top-4 grid h-10 w-10 place-items-center rounded-full transition-colors"
                style={{
                  background: "var(--own-profile-cover-control-bg)",
                  border: "1px solid var(--own-profile-cover-control-border)",
                  color: "var(--own-profile-cover-control-ink)",
                  backdropFilter: "blur(8px)",
                  WebkitBackdropFilter: "blur(8px)",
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
