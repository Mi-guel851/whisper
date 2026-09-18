"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { BadgeCheck, Camera, Check, ChevronRight, Copy, Link2, Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { useToast } from "@/components/ToastProvider";
import { copyText } from "@/lib/clipboard";
import { formatCount } from "@/lib/formatCount";
import { spring } from "@/lib/motion";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";
import { Skeleton } from "@/components/Skeleton";
import {
  CLOUDINARY_FOLDERS,
  CloudinaryUploadError,
  uploadToCloudinary,
} from "@/lib/cloudinary";
import { formatVerifiedUntil, VERIFICATION_COST, VERIFICATION_DAYS } from "@/lib/verification";

/* --------------------------------------------------------------------------
 * Shared building blocks for the redesigned profile pages
 * (app/profile and app/u/[username]).
 *
 * Everything here is presentational plus one data hook, so the two pages
 * stay thin: fetch the row, decide own-vs-other, and compose.
 * ------------------------------------------------------------------------ */

const AVATAR_BYTES_LIMIT = 5 * 1024 * 1024;

/** First letter of the display name, falling back to the username, to "W". */
function initialOf(displayName: string | null, username: string | null): string {
  const from = (displayName || username || "").trim();
  return (from[0] || "W").toUpperCase();
}

/* --------------------------------------------------------------------------
 * Cover banner
 * ------------------------------------------------------------------------ */

type ProfileCoverProps = {
  /** Only the owner sees the pill; the banner itself is still tappable. */
  onEdit?: () => void;
};

/**
 * Full-width 140px cover.
 *
 * The two glow blobs are Framer-driven (scale 1 → 1.12 → 1, 6s, infinite) as
 * specced; each sits inside a static positioning wrapper because Framer owns
 * the child's transform and a positioning translate on the same element would
 * fight it. The travelling rim reuses the site's own conic technique — the
 * registered `--edge-angle` property and the `edgeSpin` keyframes from
 * globals.css — so the banner rim sweeps exactly like the auth pages' cards.
 */
export function ProfileCover({ onEdit }: ProfileCoverProps) {
  const { showToast } = useToast();
  const reduced = useSafeReducedMotion();

  function handleTap() {
    /* Placeholder for the future cover-photo feature — the surface already
       exists, so the tap answers instead of doing nothing. */
    showToast("Cover photo coming soon");
  }

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Cover photo"
      onClick={handleTap}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          handleTap();
        }
      }}
      className="relative h-[140px] w-full cursor-pointer overflow-hidden"
      style={{
        background: "linear-gradient(120deg, #0f0a2e 0%, #1a0a3e 55%, #0a1428 100%)",
      }}
    >
      {/* Blob 1 — violet, centred, 220px. */}
      <div className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden>
        <motion.div
          className="h-[220px] w-[220px] rounded-full"
          style={{ background: "rgba(139,92,246,0.35)", filter: "blur(42px)" }}
          animate={reduced ? undefined : { scale: [1, 1.12, 1] }}
          transition={{ duration: 6, repeat: Infinity, ease: "easeInOut" }}
        />
      </div>

      {/* Blob 2 — cyan, top-right, 160px. Half a beat out of phase with the
          first so the two never breathe in unison. */}
      <div className="pointer-events-none absolute -right-8 -top-10" aria-hidden>
        <motion.div
          className="h-[160px] w-[160px] rounded-full"
          style={{ background: "rgba(34,211,238,0.2)", filter: "blur(36px)" }}
          animate={reduced ? undefined : { scale: [1, 1.12, 1] }}
          transition={{ duration: 6, repeat: Infinity, ease: "easeInOut", delay: 1.8 }}
        />
      </div>

      {/* Rotating conic rim — same keyframes the auth pages sweep with. */}
      <div className="profile-cover-edge pointer-events-none absolute inset-0" aria-hidden />

      {onEdit && (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onEdit();
          }}
          className="absolute right-4 top-4 flex items-center gap-1.5 font-semibold transition-colors hover:bg-white/20"
          style={{
            background: "rgba(255,255,255,0.1)",
            border: "1px solid rgba(255,255,255,0.15)",
            borderRadius: 20,
            padding: "6px 14px",
            fontSize: 12,
            color: "rgba(255,255,255,0.85)",
            fontWeight: 600,
          }}
        >
          <span aria-hidden>✏️</span> Edit profile
        </button>
      )}
    </div>
  );
}

/**
 * Rim keyframes for `.profile-cover-edge`. `edgeSpin` and the `--edge-angle`
 * registration already exist globally (globals.css), so only the element and
 * its masked conic copy live here, namespaced so two profile pages on screen
 * at once (sheet open over a profile) cannot collide.
 */
export const COVER_EDGE_CSS = `
.profile-cover-edge {
  border-radius: 0;
}
.profile-cover-edge::before {
  content: "";
  position: absolute;
  inset: 0;
  --edge-angle: 0deg;
  animation: edgeSpin 13s linear infinite;
  background: conic-gradient(
    from var(--edge-angle) at 50% 50%,
    transparent 0deg,
    rgba(34, 211, 238, 0.5) 48deg,
    rgba(255, 255, 255, 0.65) 76deg,
    rgba(168, 85, 247, 0.6) 118deg,
    transparent 190deg,
    transparent 300deg,
    rgba(139, 92, 246, 0.35) 330deg,
    transparent 360deg);
  -webkit-mask:
    linear-gradient(#000 0 0) content-box,
    linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask:
    linear-gradient(#000 0 0) content-box,
    linear-gradient(#000 0 0);
  mask-composite: exclude;
  padding: 1.5px;
}
@media (prefers-reduced-motion: reduce) {
  .profile-cover-edge::before { animation: none; }
}
`;

/* --------------------------------------------------------------------------
 * Avatar
 * ------------------------------------------------------------------------ */

type ProfileAvatarProps = {
  avatarUrl: string | null;
  displayName: string | null;
  username: string | null;
  /** Own profile only: the camera badge opens the existing picker flow. */
  showCamera?: boolean;
  onAvatarUploaded?: (url: string) => void;
};

/**
 * 88px gradient ring (3px padding) around the picture, which overlaps the
 * cover by 40px. The camera badge runs the exact Cloudinary flow the old
 * inline editor used — same folder (`whisper/avatars/<uid>`), same 5MB cap,
 * same toasts — so changing the picture here and in Edit profile always
 * lands in the same place.
 */
export function ProfileAvatar({
  avatarUrl,
  displayName,
  username,
  showCamera = false,
  onAvatarUploaded,
}: ProfileAvatarProps) {
  const { showToast } = useToast();
  const reduced = useSafeReducedMotion();
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const objectUrl = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    },
    []
  );

  const effectiveUrl = preview ?? avatarUrl;

  async function handlePick(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      showToast("Please select an image file.", { variant: "error" });
      return;
    }
    if (file.size > AVATAR_BYTES_LIMIT) {
      showToast("Image must be under 5MB.", { variant: "error" });
      return;
    }

    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) {
      showToast("Please sign in again to change your picture.", { variant: "error" });
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = previewUrl;
    setPreview(previewUrl);
    setUploading(true);

    let url: string;
    try {
      const uploaded = await uploadToCloudinary(
        file,
        `${CLOUDINARY_FOLDERS.avatars}/${session.user.id}`
      );
      url = uploaded.url;
    } catch (error) {
      setUploading(false);
      setPreview(null);
      showToast(
        error instanceof CloudinaryUploadError ? error.message : "Image upload failed.",
        { variant: "error" }
      );
      return;
    }

    const { error: updateError } = await supabase
      .from("profiles")
      .update({ avatar_url: url })
      .eq("id", session.user.id);
    setUploading(false);

    if (updateError) {
      setPreview(null);
      showToast(updateError.message, { variant: "error" });
      return;
    }

    setPreview(null);
    if (objectUrl.current) {
      URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = null;
    }
    onAvatarUploaded?.(url);
    showToast("Profile picture updated 👻", { variant: "success" });
  }

  return (
    <div className="relative z-10 mx-auto" style={{ width: 88, height: 88, marginTop: -40 }}>
      <motion.div
        className="h-full w-full rounded-full p-[3px]"
        style={{ background: "linear-gradient(135deg, #22d3ee, #a855f7)" }}
        whileHover={reduced || !showCamera ? undefined : { scale: 1.02 }}
        transition={spring.snappy}
      >
        <div
          className="grid h-full w-full place-items-center overflow-hidden rounded-full"
          style={{
            border: "3px solid #0a0814",
            background:
              "linear-gradient(135deg, rgba(34,211,238,0.28), rgba(168,85,247,0.38))",
          }}
        >
          {effectiveUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={effectiveUrl}
              alt={displayName || username || "Profile picture"}
              className="h-full w-full object-cover"
            />
          ) : (
            <span
              className="select-none text-white"
              style={{ fontSize: 30, fontWeight: 700 }}
              aria-hidden
            >
              {initialOf(displayName, username)}
            </span>
          )}

          {uploading && (
            <div className="absolute inset-0 grid place-items-center rounded-full" style={{ background: "rgba(0,0,0,0.45)" }}>
              <Loader2 size={22} className="animate-spin text-white" />
            </div>
          )}
        </div>
      </motion.div>

      {showCamera && (
        <>
          <label
            htmlFor="profile-avatar-camera"
            aria-label="Change profile picture"
            className="absolute bottom-0 right-0 grid h-8 w-8 cursor-pointer place-items-center rounded-full transition-transform hover:scale-110 active:scale-95"
            style={{
              background: "linear-gradient(135deg, #22d3ee, #a855f7)",
              border: "2px solid #0a0814",
              boxShadow: "0 2px 10px rgba(0,0,0,0.35)",
            }}
          >
            <Camera size={14} className="text-white" />
          </label>
          <input
            id="profile-avatar-camera"
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={handlePick}
            disabled={uploading}
          />
        </>
      )}
    </div>
  );
}

/* --------------------------------------------------------------------------
 * Verified row
 * ------------------------------------------------------------------------ */

export type VerificationRowState =
  | "verified"
  | "pending"
  | "rejected"
  | "expired"
  | "none";

const RENEW_SOON_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Milliseconds until `value` (a negative number means it is in the past).
 * Named rather than inlined: `Date.now()` during render is flagged by the
 * compiler rules, the same reason the feed's time labels live in lib/feed.
 */
function msUntil(value: string): number {
  return new Date(value).getTime() - Date.now();
}

type VerifiedRowProps = {
  state: VerificationRowState;
  expiresAt: string | null;
  /** Own profile: tappable, routes into the existing verification modal. */
  onClick?: () => void;
  label?: string;
  /** Muted second line (own-profile detail text). */
  detail?: string;
};

/**
 * One row, five honest states (own profile) or a single quiet badge (another
 * user's profile — public verification is a boolean there, and the expiry
 * date is private to the owner).
 *
 * Expiry within seven days flips the whole row amber with a "Renew soon"
 * label — the same state the old card buried in a line of small text, but it
 * is the one state that carries a deadline, so it gets the loudest treatment
 * the row has.
 */
export function VerifiedRow({ state, expiresAt, onClick, label, detail }: VerifiedRowProps) {
  const [title, detailText] = stateRowCopy(state, expiresAt, label, detail);
  if (!title) return null;

  const expiringSoon =
    state === "verified" && expiresAt !== null && msUntil(expiresAt) < RENEW_SOON_MS;

  const background =
    state === "verified"
      ? expiringSoon
        ? "rgba(245,158,11,0.08)"
        : "rgba(139,92,246,0.08)"
      : "rgba(255,255,255,0.04)";
  const border =
    state === "verified"
      ? expiringSoon
        ? "1px solid rgba(245,158,11,0.35)"
        : "1px solid rgba(139,92,246,0.2)"
      : "1px solid rgba(255,255,255,0.07)";
  const iconColor =
    state === "verified" ? (expiringSoon ? "#f59e0b" : "#a855f7") : "rgba(255,255,255,0.55)";

  const content = (
    <>
      <span
        className="grid h-8 w-8 flex-none place-items-center rounded-full"
        style={{
          background:
            state === "verified"
              ? "linear-gradient(135deg, #22d3ee, #a855f7)"
              : "rgba(255,255,255,0.06)",
          color: state === "verified" ? "#ffffff" : iconColor,
        }}
      >
        <BadgeCheck size={16} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold text-white">
          {title}
          {state === "verified" && expiringSoon && (
            <span className="ml-2" style={{ color: "#f59e0b" }}>
              Renew soon ⚠️
            </span>
          )}
        </span>
        {detailText && (
          <span className="block truncate text-[11px]" style={{ color: "rgba(255,255,255,0.4)" }}>
            {detailText}
          </span>
        )}
      </span>
      {onClick && <ChevronRight size={16} className="flex-none" style={{ color: "rgba(255,255,255,0.3)" }} aria-hidden />}
    </>
  );

  const rowStyle = {
    background,
    border,
    borderRadius: 12,
    padding: "10px 14px",
    marginTop: 16,
  } as const;

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="flex w-full items-center gap-3 text-left transition-colors hover:brightness-110"
        style={rowStyle}
      >
        {content}
      </button>
    );
  }
  return <div className="flex w-full items-center gap-3" style={rowStyle}>{content}</div>;
}

function stateRowCopy(
  state: VerificationRowState,
  expiresAt: string | null,
  label?: string,
  detail?: string
): [string, string | null] {
  switch (state) {
    case "verified":
      return [
        `Verified until ${formatVerifiedUntil(expiresAt)}`,
        label ?? "Whisper Officials–approved badge",
      ];
    case "pending":
      return ["Application Under Review", "Whisper Officials are reviewing your application."];
    case "rejected":
      return ["Application Not Approved", "Apply again to request a new review."];
    case "expired":
      return ["Verification Expired", "Your badge expired — renew to keep it."];
    case "none":
      return [
        "Get Verified",
        detail ?? `Whisper Officials–approved badge · ${VERIFICATION_COST} coins · ${VERIFICATION_DAYS} days`,
      ];
  }
}

/* --------------------------------------------------------------------------
 * Whisper link row
 * ------------------------------------------------------------------------ */

type WhisperLinkRowProps = {
  username: string;
};

/**
 * The share link with a copy affordance — the same link the Home LinkCard
 * has always shown, compressed to one row for the profile. Copy feedback is
 * button state (a repeated action does not deserve a toast stack); only the
 * failure path toasts, because a button that silently does nothing is worse
 * than either.
 */
export function WhisperLinkRow({ username }: WhisperLinkRowProps) {
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  const link =
    typeof window !== "undefined" ? `${window.location.origin}/u/${username}` : "";

  async function handleCopy() {
    const ok = await copyText(link);
    if (!ok) {
      showToast("Couldn't copy — long-press the link to copy it manually.");
      return;
    }
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div
      className="flex items-center gap-3"
      style={{
        background: "rgba(255,255,255,0.04)",
        border: "1px solid rgba(255,255,255,0.07)",
        borderRadius: 14,
        padding: "8px 10px 8px 8px",
        marginTop: 12,
      }}
    >
      <span
        className="grid h-9 w-9 flex-none place-items-center rounded-[10px]"
        style={{ background: "rgba(139,92,246,0.14)", color: "#c4b5fd" }}
        aria-hidden
      >
        <Link2 size={16} />
      </span>
      <span
        className="min-w-0 flex-1 truncate"
        style={{ fontSize: 13.5, fontWeight: 500, color: "#c084fc" }}
      >
        whisper.app/u/{username}
      </span>
      <button
        type="button"
        onClick={handleCopy}
        aria-label="Copy Whisper link"
        className="flex flex-none items-center gap-1.5 font-semibold transition-colors"
        style={{
          border: "1px solid rgba(255,255,255,0.12)",
          borderRadius: 9,
          padding: "5px 12px",
          fontSize: 12,
          color: copied ? "#6ee7b7" : "rgba(255,255,255,0.7)",
          background: "transparent",
        }}
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/* --------------------------------------------------------------------------
 * Stats row
 * ------------------------------------------------------------------------ */

export type ProfileStats = {
  whispers: number;
  followers: number;
  following: number;
  reactions: number;
  loaded: boolean;
};

const EMPTY_STATS: ProfileStats = {
  whispers: 0,
  followers: 0,
  following: 0,
  reactions: 0,
  loaded: false,
};

/**
 * The profile's four headline numbers.
 *
 * Each count is an independent head-request against the table the spec names;
 * a missing table or column answers with an error rather than throwing, and
 * that figure simply holds 0 — a stat the database cannot answer must not
 * take the rest of the row down with it.
 */
export function useProfileStats(profileId: string | null): ProfileStats {
  const [stats, setStats] = useState<ProfileStats>(EMPTY_STATS);

  useEffect(() => {
    if (!profileId) return;
    let alive = true;

    async function load() {
      const [whispers, followers, following] = await Promise.all([
        supabase
          .from("public_feed_posts")
          .select("id", { count: "exact", head: true })
          .eq("author_id", profileId),
        supabase
          .from("follows")
          .select("follower_id", { count: "exact", head: true })
          .eq("following_id", profileId),
        supabase
          .from("follows")
          .select("following_id", { count: "exact", head: true })
          .eq("follower_id", profileId),
      ]);

      /* Reactions = likes received across the user's posts. Two steps: the
         post ids first, then a head-count of likes per id chunk (PostgREST
         caps `.in()` lists, so 200 keeps a large archive inside one round
         trip per chunk). */
      let reactions = 0;
      const { data: postRows } = await supabase
        .from("public_feed_posts")
        .select("id")
        .eq("author_id", profileId);

      if (postRows && postRows.length > 0) {
        const ids = postRows.map((row) => (row as { id: string }).id);
        for (let start = 0; start < ids.length; start += 200) {
          const { count } = await supabase
            .from("public_feed_likes")
            .select("post_id", { count: "exact", head: true })
            .in("post_id", ids.slice(start, start + 200));
          reactions += count ?? 0;
        }
      }

      if (!alive) return;
      setStats({
        whispers: whispers.count ?? 0,
        followers: followers.count ?? 0,
        following: following.count ?? 0,
        reactions,
        loaded: true,
      });
    }

    void load();
    return () => {
      alive = false;
    };
  }, [profileId]);

  return stats;
}

type ProfileStatsRowProps = {
  stats: ProfileStats;
  followersHref?: string;
  followingHref?: string;
};

const STAT_LABELS = ["Whispers", "Followers", "Following", "Reactions"] as const;

/**
 * Four equal columns with 1px dividers in one pill. Followers and Following
 * are links to the list pages; the other two are display-only, because a
 * number with nowhere honest to go is a fake affordance.
 */
export function ProfileStatsRow({ stats, followersHref, followingHref }: ProfileStatsRowProps) {
  const values = [stats.whispers, stats.followers, stats.following, stats.reactions];
  const hrefs: (string | undefined)[] = [undefined, followersHref, followingHref, undefined];

  return (
    <div
      className="flex w-full items-stretch"
      style={{
        background: "rgba(255,255,255,0.04)",
        border: "1px solid rgba(255,255,255,0.07)",
        borderRadius: 16,
        marginTop: 16,
        overflow: "hidden",
      }}
    >
      {values.map((value, index) => {
        const href = hrefs[index];
        const cell = (
          <>
            {stats.loaded ? (
              <span className="block" style={{ fontSize: 17, fontWeight: 700, color: "#ffffff" }}>
                {formatCount(value)}
              </span>
            ) : (
              <Skeleton className="ml-auto mr-auto" height="0.95rem" width="55%" rounded="sm" />
            )}
            <span
              className="block"
              style={{
                fontSize: 10,
                color: "rgba(255,255,255,0.4)",
                fontWeight: 600,
                letterSpacing: "0.5px",
                textTransform: "uppercase",
                marginTop: 3,
              }}
            >
              {STAT_LABELS[index]}
            </span>
          </>
        );

        const style = {
          flex: 1,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: "12px 4px",
          borderLeft: index > 0 ? "1px solid rgba(255,255,255,0.07)" : "none",
        } as const;

        if (href) {
          return (
            <Link
              key={STAT_LABELS[index]}
              href={href}
              aria-label={`${STAT_LABELS[index]} list`}
              className="transition-colors hover:bg-white/5"
              style={style}
            >
              {cell}
            </Link>
          );
        }
        return (
          <div key={STAT_LABELS[index]} style={style}>
            {cell}
          </div>
        );
      })}
    </div>
  );
}

/* --------------------------------------------------------------------------
 * Bio with a two-line clamp
 * ------------------------------------------------------------------------ */

type BioBlockProps = {
  bio: string;
  fallback?: string;
};

/**
 * 13px, centred, two lines with a "...more" toggle. The clamp is a style
 * rather than a class so it survives the theme-scope isolation the profile
 * pages run under.
 */
export function BioBlock({ bio, fallback }: BioBlockProps) {
  const [expanded, setExpanded] = useState(false);
  const text = bio?.trim() || fallback || "";

  if (!text) return null;

  return (
    <div className="mt-2" style={{ textAlign: "center" }}>
      <p
        style={{
          fontSize: 13,
          color: "rgba(255,255,255,0.55)",
          lineHeight: 1.5,
          whiteSpace: "pre-line",
          ...(expanded
            ? {}
            : {
                display: "-webkit-box",
                WebkitLineClamp: 2,
                WebkitBoxOrient: "vertical" as const,
                overflow: "hidden",
              }),
        }}
      >
        {text}
      </p>
      {text.length > 80 && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="mt-1"
          style={{ fontSize: 12, fontWeight: 600, color: "#c084fc" }}
        >
          {expanded ? "less" : "...more"}
        </button>
      )}
    </div>
  );
}

/**
 * The identity block under the avatar: name (+ verified mark), handle, bio.
 * Read-only on both pages — editing lives behind the Edit profile sheet, and
 * saying so explicitly here is what keeps the page from looking like a form
 * nobody styled.
 */
type IdentityBlockProps = {
  displayName: string | null;
  username: string | null;
  bio: string | null;
  verified: boolean;
};

export function IdentityBlock({ displayName, username, bio, verified }: IdentityBlockProps) {
  const name = displayName?.trim() || "New User";

  return (
    <div className="mt-3">
      <div
        className="flex flex-wrap items-center justify-center gap-2"
        style={{ fontSize: 20, fontWeight: 700, color: "#ffffff" }}
      >
        <span className="max-w-full truncate">{name}</span>
        {verified && (
          <span className="flex flex-none items-center gap-1.5">
            <span
              className="grid place-items-center rounded-full"
              style={{
                width: 18,
                height: 18,
                background: "linear-gradient(135deg, #22d3ee, #a855f7)",
              }}
              aria-hidden
            >
              <Check size={11} strokeWidth={3.5} className="text-white" />
            </span>
            <span style={{ fontSize: 13, fontWeight: 600, color: "#c084fc" }}>Verified</span>
          </span>
        )}
      </div>

      <p className="mt-1" style={{ fontSize: 14, fontWeight: 500, color: "#c084fc", textAlign: "center" }}>
        @{username || "username"}
      </p>

      <BioBlock bio={bio || ""} fallback="Just here for the honest whispers ✨" />
    </div>
  );
}

/**
 * Small initial data-URI for list rows whose user has no avatar. A generated
 * SVG (rather than a <User> icon) keeps PersonRow's <img> working untouched.
 */
export function initialsAvatar(name: string): string {
  const letter = (name.trim()[0] || "W").toUpperCase();
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="112" height="112">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="#22d3ee"/><stop offset="1" stop-color="#a855f7"/>` +
    `</linearGradient></defs>` +
    `<rect width="112" height="112" fill="url(#g)"/>` +
    `<text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" ` +
    `font-family="system-ui, sans-serif" font-size="48" font-weight="700" fill="#fff">${letter}</text>` +
    `</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Convenience: a non-null avatar for row components. */
export function avatarOrInitials(avatarUrl: string | null, name: string): string {
  return avatarUrl || initialsAvatar(name);
}
