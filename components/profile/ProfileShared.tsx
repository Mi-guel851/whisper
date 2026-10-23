"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  BadgeCheck,
  Camera,
  Check,
  ChevronRight,
  Copy,
  Link2,
  Loader2,
  Pencil,
} from "lucide-react";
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
 *
 * Theme model: every colour in this file resolves through the semantic
 * --theme-* tokens, so the profiles follow the global appearance setting.
 * The only permanently-dark surface left is the cover banner's own artwork —
 * it is content, the way a chosen banner photo is content, not chrome.
 *
 * Relationship model: Whisper uses FRIENDS. The stats row's middle column
 * is a Friends count read from the friends graph (through the
 * `friend_count_for` definer RPC, because the friends table itself is
 * self-only by RLS). There is no follower system anywhere in this file.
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
  /** Only the owner sees the pill; the banner itself is decorative. */
  onEdit?: () => void;
  /** The signed-in profile uses the current app theme rather than a fixed-dark cover. */
  appearance?: "default" | "own";
};

/**
 * Full-width cover. The default artwork stays a fixed brand gradient; the
 * signed-in profile can opt into the theme-aware lavender / midnight treatment.
 * The "Edit profile" pill follows the same appearance.
 *
 * The two glow blobs breathe on a 6s Framer loop; each sits inside a static
 * positioning wrapper because Framer owns the child's transform and a
 * positioning translate on the same element would fight it. The travelling
 * rim reuses the site's own conic technique — the registered `--edge-angle`
 * property and the `edgeSpin` keyframes from globals.css.
 */
export function ProfileCover({ onEdit, appearance = "default" }: ProfileCoverProps) {
  const reduced = useSafeReducedMotion();
  const ownAppearance = appearance === "own";

  return (
    <div
      aria-hidden={!onEdit}
      className={`relative h-[140px] w-full overflow-hidden sm:h-[170px]${
        ownAppearance ? " own-profile-cover" : ""
      }`}
      style={{
        /* Both appearances wear the brand ramp. `/u/[username]` used to keep a
           fixed violet night plate of its own; a shared profile link now opens
           the same cover the owner sees, and neither page carries a second
           gradient. */
        background: "var(--profile-cover-bg)",
      }}
    >
      {/* Blob 1 — violet, centred, 220px. */}
      <div className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden>
        <motion.div
          className="h-[220px] w-[220px] rounded-full"
          style={{
            background: "var(--profile-cover-glow)",
            filter: "blur(42px)",
          }}
          animate={reduced ? undefined : { scale: [1, 1.12, 1] }}
          transition={{ duration: 6, repeat: Infinity, ease: "easeInOut" }}
        />
      </div>

      {/* Blob 2 — cyan, top-right, 160px. Half a beat out of phase with the
          first so the two never breathe in unison. */}
      <div className="pointer-events-none absolute -right-8 -top-10" aria-hidden>
        <motion.div
          className="h-[160px] w-[160px] rounded-full"
          style={{
            background: "var(--profile-cover-glow-secondary)",
            filter: "blur(36px)",
          }}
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
          className={`profile-cover-edit-button absolute right-4 top-4 flex items-center gap-1.5 font-semibold transition-colors${
            ownAppearance ? " own-profile-cover-edit" : ""
          }`}
          style={{
            background: "var(--profile-cover-control-bg)",
            border: "1px solid var(--profile-cover-control-border)",
            borderRadius: 20,
            padding: ownAppearance ? "8px 15px" : "6px 14px",
            fontSize: 12,
            color: "var(--profile-cover-control-ink)",
            fontWeight: 600,
            backdropFilter: "blur(8px)",
            WebkitBackdropFilter: "blur(8px)",
          }}
        >
          <Pencil size={12} aria-hidden /> Edit profile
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
  /* The rim is the brand ramp travelling round the banner: cyan at the start,
     white at the highlight, purple where it leaves. Both cover variants use
     it, so the two profile pages share one seam. */
  background: conic-gradient(
    from var(--edge-angle) at 50% 50%,
    transparent 0deg,
    color-mix(in srgb, var(--brand-cyan) 55%, transparent) 48deg,
    color-mix(in srgb, var(--theme-text) 62%, transparent) 76deg,
    color-mix(in srgb, var(--brand-purple) 62%, transparent) 118deg,
    transparent 190deg,
    transparent 300deg,
    color-mix(in srgb, var(--brand-blue) 38%, transparent) 330deg,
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
.own-profile-cover .profile-cover-edge::before {
  background: conic-gradient(
    from var(--edge-angle) at 50% 50%,
    transparent 0deg,
    color-mix(in srgb, var(--brand-cyan) 62%, transparent) 50deg,
    color-mix(in srgb, var(--theme-text) 46%, transparent) 82deg,
    color-mix(in srgb, var(--brand-purple) 60%, transparent) 126deg,
    transparent 190deg,
    transparent 300deg,
    color-mix(in srgb, var(--brand-blue) 40%, transparent) 330deg,
    transparent 360deg);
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
  className?: string;
  /** Own profile only: the camera badge opens the existing picker flow. */
  showCamera?: boolean;
  onAvatarUploaded?: (url: string) => void;
};

/**
 * 88px gradient ring (3px padding) around the picture, overlapping the
 * cover by 40px. The ring's gap colour and the camera badge's rim both read
 * `--theme-bg`, so the cut-out reads correctly in light and dark alike.
 * The camera badge runs the exact Cloudinary flow the old inline editor
 * used — same folder (`whisper/avatars/<uid>`), same 5MB cap, same toasts —
 * so changing the picture here and in Edit profile always lands in the same
 * place.
 */
export function ProfileAvatar({
  avatarUrl,
  displayName,
  username,
  className,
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
    showToast("Profile picture updated.", { variant: "success" });
  }

  return (
    <div
      className={`relative z-10 mx-auto${className ? ` ${className}` : ""}`}
      style={{ width: 88, height: 88, marginTop: -40 }}
    >
      <motion.div
        className="profile-avatar-ring h-full w-full rounded-full p-[3px]"
        style={{
          background:
            "var(--profile-avatar-accent, var(--profile-brand-gradient))",
        }}
        whileHover={reduced || !showCamera ? undefined : { scale: 1.02 }}
        transition={spring.snappy}
      >
        <div
          className="grid h-full w-full place-items-center overflow-hidden rounded-full"
          style={{
            border: "3px solid var(--theme-bg)",
            background:
              "linear-gradient(135deg, color-mix(in srgb, var(--brand-cyan) 26%, transparent), color-mix(in srgb, var(--brand-purple) 34%, transparent))",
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
              className="select-none"
              style={{ fontSize: 30, fontWeight: 700, color: "var(--theme-text)" }}
              aria-hidden
            >
              {initialOf(displayName, username)}
            </span>
          )}

          {uploading && (
            <div
              className="absolute inset-0 grid place-items-center rounded-full"
              style={{ background: "rgba(0,0,0,0.45)" }}
            >
              <Loader2 size={22} className="animate-spin" style={{ color: "#ffffff" }} />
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
              background:
                "var(--profile-avatar-accent, var(--profile-brand-gradient))",
              border: "2px solid var(--theme-bg)",
              boxShadow: "var(--elev-2)",
            }}
          >
            <Camera size={14} style={{ color: "var(--profile-brand-ink)" }} />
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
  appearance?: "default" | "own";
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
export function VerifiedRow({
  state,
  expiresAt,
  onClick,
  label,
  detail,
  appearance = "default",
}: VerifiedRowProps) {
  const [title, detailText] = stateRowCopy(state, expiresAt, label, detail);
  if (!title) return null;

  const ownAppearance = appearance === "own";
  const expiringSoon =
    state === "verified" && expiresAt !== null && msUntil(expiresAt) < RENEW_SOON_MS;

  /* Verified is the brand's state on the profile: a cyan → blue wash, a blue
     hairline, and the badge itself in the ramp. The amber renew-soon variant is
     the one exception — a deadline is not a brand moment. */
  const background =
    state === "verified"
      ? expiringSoon
        ? "color-mix(in srgb, var(--theme-warning) 9%, transparent)"
        : "linear-gradient(120deg, color-mix(in srgb, var(--brand-cyan) 8%, transparent), color-mix(in srgb, var(--brand-blue) 10%, transparent))"
      : "var(--fill-1)";
  const border =
    state === "verified"
      ? expiringSoon
        ? "1px solid color-mix(in srgb, var(--theme-warning) 40%, transparent)"
        : "1px solid color-mix(in srgb, var(--brand-blue) 32%, transparent)"
      : "1px solid var(--hairline)";
  const iconColor =
    state === "verified"
      ? expiringSoon
        ? "var(--theme-warning)"
        : "var(--profile-brand-blue-ink)"
      : "var(--theme-text-secondary)";

  const content = (
    <>
      <span
        className={`profile-verified-icon grid h-8 w-8 flex-none place-items-center rounded-full${
          ownAppearance ? " own-profile-verified-icon" : ""
        }`}
        style={{
          background:
            state === "verified" ? "var(--profile-brand-gradient)" : "var(--fill-2)",
          color:
            state === "verified" ? "var(--profile-brand-ink)" : iconColor,
        }}
      >
        <BadgeCheck size={16} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span
          className="profile-verified-title block truncate text-[13px] font-semibold"
          style={{ color: "var(--theme-text)" }}
        >
          {title}
          {state === "verified" && expiringSoon && (
            <span
              className={`profile-verified-renew ml-2 inline-flex items-center gap-1${
                ownAppearance ? " own-profile-verified-renew" : ""
              }`}
              style={{ color: "var(--theme-warning)" }}
            >
              <AlertTriangle size={11} aria-hidden /> Renew soon
            </span>
          )}
        </span>
        {detailText && (
          <span
            className="block truncate text-[11px]"
            style={{ color: "var(--theme-text-muted)" }}
          >
            {detailText}
          </span>
        )}
      </span>
      {onClick && (
        <ChevronRight
          size={16}
          className="flex-none"
          style={{ color: "var(--theme-text-muted)" }}
          aria-hidden
        />
      )}
    </>
  );

  const rowStyle = {
    background: ownAppearance
      ? expiringSoon
        ? "linear-gradient(125deg, color-mix(in srgb, var(--theme-warning) 7%, var(--theme-glass-film)), var(--theme-glass-film))"
        : "linear-gradient(125deg, color-mix(in srgb, var(--brand-cyan) 8%, var(--theme-glass-film)), color-mix(in srgb, var(--brand-blue) 10%, var(--theme-glass-film)))"
      : background,
    border: ownAppearance
      ? `1px solid color-mix(in srgb, ${expiringSoon ? "var(--theme-warning)" : "var(--brand-blue)"} 30%, var(--theme-glass-border))`
      : border,
    borderRadius: ownAppearance ? 17 : 12,
    padding: ownAppearance ? "12px 14px" : "10px 14px",
    marginTop: 16,
    boxShadow: ownAppearance
      ? "var(--elev-1), inset 0 1px 0 color-mix(in srgb, var(--theme-glass-sheen) 64%, transparent)"
      : undefined,
  } as const;

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`flex w-full items-center gap-3 text-left transition-colors hover:brightness-110${
          ownAppearance ? " own-profile-verified" : ""
        }`}
        style={rowStyle}
      >
        {content}
      </button>
    );
  }
  return (
    <div
      className={`flex w-full items-center gap-3${ownAppearance ? " own-profile-verified" : ""}`}
      style={rowStyle}
    >
      {content}
    </div>
  );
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
  appearance?: "default" | "own";
};

/**
 * The share link with a copy affordance — the same link the Home LinkCard
 * has always shown, compressed to one row for the profile. Copy feedback is
 * button state (a repeated action does not deserve a toast stack); only the
 * failure path toasts, because a button that silently does nothing is worse
 * than either.
 */
export function WhisperLinkRow({ username, appearance = "default" }: WhisperLinkRowProps) {
  const { showToast } = useToast();
  const ownAppearance = appearance === "own";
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
      className={`flex items-center gap-3${ownAppearance ? " own-profile-link-row" : ""}`}
      style={{
        background: ownAppearance ? "var(--theme-glass)" : "var(--fill-1)",
        border: ownAppearance
          ? "1px solid var(--theme-glass-border)"
          : "1px solid var(--hairline)",
        borderRadius: ownAppearance ? 17 : 14,
        padding: ownAppearance ? "10px 11px 10px 10px" : "8px 10px 8px 8px",
        marginTop: 12,
        boxShadow: ownAppearance
          ? "var(--elev-1), inset 0 1px 0 color-mix(in srgb, var(--theme-glass-sheen) 56%, transparent)"
          : undefined,
      }}
    >
      <span
        className="grid h-9 w-9 flex-none place-items-center rounded-[10px]"
        style={{
          /* The link tile is the ramp, the way the share sheet's header and the
             wallet's primary controls are: one filled brand object per row. */
          background: "var(--profile-brand-gradient)",
          color: "var(--profile-brand-ink)",
        }}
        aria-hidden
      >
        <Link2 size={16} />
      </span>
      <span
        className="min-w-0 flex-1 truncate"
        style={{
          fontSize: 13.5,
          fontWeight: ownAppearance ? 600 : 500,
          color: "var(--profile-brand-blue-ink)",
        }}
      >
        whisper.app/u/{username}
      </span>
      <button
        type="button"
        onClick={handleCopy}
        aria-label="Copy Whisper link"
        className="flex flex-none items-center gap-1.5 font-bold transition-colors"
        style={{
          /* Cased tile like the screenshot's Copy control — a solid elevated
             surface with full-ink type, not a transparent stroke. */
          border: ownAppearance
            ? "1px solid var(--theme-glass-border)"
            : "1px solid var(--theme-border)",
          borderRadius: ownAppearance ? 12 : 10,
          padding: ownAppearance ? "8px 14px" : "7px 14px",
          fontSize: 12,
          color: copied ? "var(--theme-success)" : "var(--theme-text)",
          background: ownAppearance ? "var(--theme-glass-strong)" : "var(--theme-elevated)",
          boxShadow: ownAppearance
            ? "var(--elev-1), inset 0 1px 0 color-mix(in srgb, var(--theme-glass-sheen) 55%, transparent)"
            : "var(--elev-1)",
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
  friends: number;
  reactions: number;
  loaded: boolean;
};

const EMPTY_STATS: ProfileStats = {
  whispers: 0,
  friends: 0,
  reactions: 0,
  loaded: false,
};

/**
 * The profile's three headline numbers: Whispers, Friends, Reactions.
 *
 * Whisper's relationship model is friends — there is no follower count to
 * show, by design. Friends are read through the `friend_count_for` definer
 * RPC: the friends table is self-only by RLS (the roster is private), but
 * the count is a public profile stat, so the RPC answers it without exposing
 * any rows. On an un-migrated database the RPC answers "function not found"
 * and the figure simply holds 0 — a stat the database cannot answer must not
 * take the rest of the row down with it.
 *
 * Whispers and Reactions remain independent head-requests against their own
 * tables, exactly as before.
 */
export function useProfileStats(profileId: string | null): ProfileStats {
  const [stats, setStats] = useState<ProfileStats>(EMPTY_STATS);

  useEffect(() => {
    if (!profileId) return;
    let alive = true;

    async function load() {
      const [whispers, friendCount] = await Promise.all([
        supabase
          .from("public_feed_posts")
          .select("id", { count: "exact", head: true })
          .eq("author_id", profileId)
          /* Official announcements are not the author's own whispers — the
             profile grid excludes them server-side (profile_posts_for,
             202610220002) and the counts exclude them here. */
          .neq("author_role", "whisper_creator"),
        supabase.rpc("friend_count_for", { p_user: profileId } as never),
      ]);

      let friends = 0;
      if (!friendCount.error && typeof friendCount.data === "number") {
        friends = friendCount.data;
      }

      /* Reactions = likes received across the user's posts. Two steps: the
         post ids first, then a head-count of likes per id chunk (PostgREST
         caps `.in()` lists, so 200 keeps a large archive inside one round
         trip per chunk). */
      let reactions = 0;
      const { data: postRows } = await supabase
        .from("public_feed_posts")
        .select("id")
        .eq("author_id", profileId)
        .neq("author_role", "whisper_creator");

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
        friends,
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
  appearance?: "default" | "own";
  /** Own profile: where the Friends column links (the friends hub). Other
      people's rosters are private by RLS, so their count has no list to go
      to — a number with nowhere honest to go is a fake affordance, and the
      column simply stays display-only there. */
  friendsHref?: string;
};

const STAT_LABELS = ["Whispers", "Friends", "Reactions"] as const;

/**
 * Three equal columns with 1px dividers in one pill. Friends links to the
 * friends hub on the viewer's own profile; Whispers and Reactions are
 * display-only.
 */
export function ProfileStatsRow({ stats, friendsHref, appearance = "default" }: ProfileStatsRowProps) {
  const ownAppearance = appearance === "own";
  const values = [stats.whispers, stats.friends, stats.reactions];
  const hrefs: (string | undefined)[] = [undefined, friendsHref, undefined];

  return (
    <div
      className={`flex w-full items-stretch${ownAppearance ? " own-profile-stats" : ""}`}
      style={{
        background: ownAppearance ? "var(--theme-glass)" : "var(--fill-1)",
        border: ownAppearance
          ? "1px solid var(--theme-glass-border)"
          : "1px solid var(--hairline)",
        borderRadius: ownAppearance ? 18 : 16,
        marginTop: 16,
        overflow: "hidden",
        boxShadow: ownAppearance
          ? "var(--elev-1), inset 0 1px 0 color-mix(in srgb, var(--theme-glass-sheen) 54%, transparent)"
          : undefined,
      }}
    >
      {values.map((value, index) => {
        const href = hrefs[index];
        const cell = (
          <>
            {stats.loaded ? (
              <span
                className="block"
                style={{
                  fontSize: ownAppearance ? 19 : 17,
                  fontWeight: ownAppearance ? 750 : 700,
                  letterSpacing: ownAppearance ? "-0.02em" : undefined,
                  color: "var(--theme-text)",
                }}
              >
                {formatCount(value)}
              </span>
            ) : (
              <Skeleton className="ml-auto mr-auto" height="0.95rem" width="55%" rounded="sm" />
            )}
            <span
              className="block"
              style={{
                fontSize: ownAppearance ? 10.5 : 10,
                color: "var(--theme-text-muted)",
                fontWeight: 600,
                letterSpacing: ownAppearance ? "0.065em" : "0.5px",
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
          padding: ownAppearance ? "14px 4px" : "12px 4px",
          borderLeft:
            index > 0
              ? ownAppearance
                ? "1px solid color-mix(in srgb, var(--brand-blue) 16%, var(--hairline))"
                : "1px solid var(--hairline)"
              : "none",
        } as const;

        if (href) {
          return (
            <Link
              key={STAT_LABELS[index]}
              href={href}
              aria-label="Friends list"
              className="transition-colors hover:bg-[var(--fill-2)]"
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
  appearance?: "default" | "own";
};

/**
 * 13px, centred, two lines with a "...more" toggle. The clamp is a style
 * rather than a class so it survives anywhere the block is composed.
 */
export function BioBlock({ bio, fallback, appearance = "default" }: BioBlockProps) {
  const [expanded, setExpanded] = useState(false);
  const ownAppearance = appearance === "own";
  const text = bio?.trim() || fallback || "";

  if (!text) return null;

  return (
    <div className="mt-2" style={{ textAlign: "center" }}>
      <p
        style={{
          fontSize: ownAppearance ? 13.5 : 13,
          color: "var(--theme-text-secondary)",
          lineHeight: ownAppearance ? 1.58 : 1.5,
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
          style={{ fontSize: 12, fontWeight: 600, color: "var(--profile-brand-blue-ink)" }}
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
  anonymous?: boolean;
  appearance?: "default" | "own";
};

export function IdentityBlock({
  displayName,
  username,
  bio,
  verified,
  anonymous = false,
  appearance = "default",
}: IdentityBlockProps) {
  const ownAppearance = appearance === "own";
  const name = displayName?.trim() || "New User";

  return (
    <div className={`mt-3${ownAppearance ? " own-profile-identity" : ""}`}>
      <div
        className="flex flex-wrap items-center justify-center gap-2"
        style={{
          fontSize: ownAppearance ? 22 : 20,
          fontWeight: ownAppearance ? 750 : 700,
          letterSpacing: ownAppearance ? "-0.025em" : undefined,
          color: "var(--theme-text)",
        }}
      >
        <span className="max-w-full truncate">{name}</span>
        {verified && (
          <span className="flex flex-none items-center gap-1.5">
            <span
              className="grid place-items-center rounded-full"
              style={{
                width: 18,
                height: 18,
                background: "var(--profile-brand-gradient)",
              }}
              aria-hidden
            >
              <Check
                size={11}
                strokeWidth={3.5}
                style={{ color: "var(--profile-brand-ink)" }}
              />
            </span>
            <span
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: "var(--profile-brand-blue-ink)",
              }}
            >
              Verified
            </span>
          </span>
        )}
      </div>

      {!anonymous && <p
        className="mt-1"
        style={{
          fontSize: 14,
          fontWeight: 500,
          color: "var(--profile-brand-blue-ink)",
          textAlign: "center",
        }}
      >
        @{username || "username"}
      </p>}

      {!anonymous && (
        <BioBlock
          bio={bio || ""}
          fallback="Just here for the honest whispers"
          appearance={appearance}
        />
      )}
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
