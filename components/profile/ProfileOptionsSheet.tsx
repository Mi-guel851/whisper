"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  FileText,
  Lightbulb,
  LifeBuoy,
  Palette,
  Flag,
  ScrollText,
  Settings,
  Share2,
  ShieldCheck,
  ShieldOff,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { useTheme } from "@/components/ThemeProvider";
import { useToast } from "@/components/ToastProvider";
import Modal from "@/components/Modal";
import LogoutButton from "@/components/LogoutButton";
import { copyText } from "@/lib/clipboard";
import { safeErrorMessage } from "@/lib/safeErrorMessage";
import { PROSE_INPUT_PROPS } from "@/lib/textEntry";
import { blockUser, fetchBlockedIds, unblockUser } from "@/lib/blocks";

/* --------------------------------------------------------------------------
 * The "⋯" sheet.
 *
 * Two modes, one silhouette:
 *
 *   own   — every account link the old /profile page used to list, plus the
 *           logout action. Nothing from the old page is lost: Appearance,
 *           Settings, Feedback, Contact Support, Community Guidelines,
 *           Privacy Policy, Terms of Service and Logout all live here.
 *
 *   other — the profile action set: Share (their link), Report (into
 *           user_reports, same closed reason set as post reports) and
 *           Block/Unblock through the existing lib/blocks RPCs, which are
 *           the only sanctioned way to touch blocked_users.
 * ------------------------------------------------------------------------ */

type ProfileRef = {
  id: string;
  username: string;
  displayName: string | null;
};

type ProfileOptionsSheetProps = {
  open: boolean;
  onClose: () => void;
  mode: "own" | "other";
  /** Required for "other". */
  profile?: ProfileRef | null;
  /** Anonymous label for internal profile pages; the actual link remains available only via Share. */
  identityLabel?: string;
  /** Fired after a block or unblock succeeds, so the page behind the sheet
      can re-read the pair's relationship (the block now changes what the
      profile's action row shows without changing the friendship rows). */
  onRelationChanged?: () => void;
};

const ACCOUNT_LINKS: Array<{
  href: string;
  icon: LucideIcon;
  label: string;
  detail: string | ((ctx: { themeName: string }) => string);
}> = [
  { href: "/appearance", icon: Palette, label: "Appearance", detail: ({ themeName }) => themeName },
  { href: "/settings", icon: Settings, label: "Settings", detail: "Adjust account preferences" },
  { href: "/feedback", icon: Lightbulb, label: "Feedback", detail: "Share your thoughts" },
  {
    href: "/contact-support",
    icon: LifeBuoy,
    label: "Contact Support",
    detail: "Get help with your account",
  },
  {
    href: "/community-guidelines",
    icon: ScrollText,
    label: "Community Guidelines",
    detail: "Read the rules",
  },
  { href: "/privacy", icon: ShieldCheck, label: "Privacy Policy", detail: "How your data is handled" },
  { href: "/terms", icon: FileText, label: "Terms of Service", detail: "Read the app terms" },
];

const REPORT_REASONS: Array<{ key: string; label: string; hint: string }> = [
  { key: "spam", label: "Spam or scam", hint: "Repeated posts, promotion, or a link farm." },
  { key: "harassment", label: "Harassment or hate", hint: "Targeting a person or a group." },
  { key: "sexual", label: "Sexual content", hint: "Explicit or unwanted sexual material." },
  { key: "violence", label: "Violence or threats", hint: "Threatening harm to anyone." },
  {
    key: "self_harm",
    label: "Self-harm or suicide",
    hint: "We review these first. If someone is in danger, please also contact local emergency services.",
  },
  { key: "other", label: "Something else", hint: "Tell us below." },
];

const MAX_DETAILS = 400;

export default function ProfileOptionsSheet({
  open,
  onClose,
  mode,
  profile,
  identityLabel,
  onRelationChanged,
}: ProfileOptionsSheetProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const { theme } = useTheme();

  const [reporting, setReporting] = useState(false);
  const [reportReason, setReportReason] = useState<string | null>(null);
  const [reportDetails, setReportDetails] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);

  const [blocked, setBlocked] = useState<boolean | null>(null);
  const [blocking, setBlocking] = useState(false);

  /* Reset the report form when the sheet is dismissed, so a reason picked for
     one user can never be submitted against the next. Done in the close
     handler (an event) rather than an effect that re-writes state on open. */
  const resetReportForm = useCallback(() => {
    setReporting(false);
    setReportReason(null);
    setReportDetails("");
    setReportSubmitting(false);
  }, []);

  const handleClose = useCallback(() => {
    resetReportForm();
    onClose();
  }, [resetReportForm, onClose]);

  /* Is this user already blocked? Read through the server, never a local
     flag — the block's consequences are enforced in the database. */
  useEffect(() => {
    if (!open || mode !== "other" || !profile) return;
    const target = profile;
    let alive = true;

    async function run() {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session || !alive) {
        setBlocked(null);
        return;
      }
      const ids = await fetchBlockedIds(session.user.id);
      if (alive) setBlocked(ids.has(target.id));
    }

    void run();
    return () => {
      alive = false;
    };
  }, [open, mode, profile]);

  const closeReport = useCallback(() => {
    setReporting(false);
    setReportReason(null);
    setReportDetails("");
  }, []);

  async function handleShare() {
    if (!profile) return;
    const link = `${window.location.origin}/u/${profile.username}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Whisper | @${profile.username}`,
          text: `Send @${profile.username} an anonymous message 👻`,
          url: link,
        });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        /* Fall through to copy. */
      }
    }
    const ok = await copyText(link);
    showToast(ok ? "Link copied" : "Couldn't copy — long-press to share manually.");
  }

  async function handleReport() {
    if (!profile || !reportReason) return;
    setReportSubmitting(true);

    const { error } = await supabase.from("user_reports").insert({
      reporter_id: /* resolved server-side by RLS; the column exists for the
         queue and is written by the authenticated caller's identity. */
      (await currentUserId()) as string,
      reported_user_id: profile.id,
      reason: reportReason,
      details: reportDetails.trim() ? reportDetails.trim() : null,
    });

    setReportSubmitting(false);

    if (error) {
      /* 23505 = already reported this person once. */
      const duplicate = error.code === "23505";
      showToast(duplicate ? "You already reported this user." : safeErrorMessage(error), {
        variant: "error",
      });
      return;
    }
    showToast("Report submitted. Thank you — a moderator will review it.", { variant: "success" });
    closeReport();
  }

  async function handleToggleBlock() {
    if (!profile) return;
    setBlocking(true);

    const result = blocked
      ? await unblockUser(profile.id)
      : await blockUser(profile.id);

    setBlocking(false);

    if (!result.ok) {
      showToast(result.error, { variant: "error" });
      return;
    }
    setBlocked(!blocked);
    onRelationChanged?.();
    showToast(
      blocked
        ? result.friendshipRestored
          ? `Unblocked ${identityLabel ?? `@${profile.username}`} — you're friends again.`
          : `Unblocked ${identityLabel ?? `@${profile.username}`}`
        : `Blocked ${identityLabel ?? `@${profile.username}`}. Messages and calls are paused; your friendship waits for the unblock.`,
      { variant: "success" }
    );
  }

  const selectedReason = REPORT_REASONS.find((entry) => entry.key === reportReason);

  return (
    <>
      <Modal
        open={open}
        onClose={handleClose}
        variant="sheet"
        size="md"
        glass
        title={mode === "own" ? "Account options" : profile ? identityLabel ?? `@${profile.username}` : "Profile"}
        description={
          mode === "own"
            ? "Everything the old profile page listed, in one place."
            : "What you can do with this profile."
        }
      >
        <div className="feed-sheet-body">
          {mode === "own" ? (
            <>
              <div className="flex flex-col">
                {ACCOUNT_LINKS.map(({ href, icon: Icon, label, detail }) => (
                  <SheetRow
                    key={href}
                    icon={Icon}
                    label={label}
                    detail={typeof detail === "function" ? detail({ themeName: theme.name }) : detail}
                    onClick={() => {
                      onClose();
                      router.push(href);
                    }}
                  />
                ))}
              </div>

              <div className="mt-4" style={{ borderTop: "1px solid var(--hairline)" }} />

              <div className="mt-4">
                <LogoutButton />
              </div>
            </>
          ) : (
            <>
              {blocked === null ? (
                /* No session — the only honest action is to sign in first. */
                <SheetRow
                  icon={UserPlus}
                  label="Sign in"
                  detail="To add, report or block this user"
                  onClick={() => {
                    onClose();
                    router.push("/login");
                  }}
                />
              ) : (
                <div className="flex flex-col">
                  <SheetRow
                    icon={Share2}
                    label="Share profile"
                    detail="Send them a Whisper link"
                    onClick={() => {
                      void handleShare();
                    }}
                  />
                  <SheetRow
                    icon={Flag}
                    label="Report user"
                    detail="Send to moderators"
                    danger={false}
                    onClick={() => {
                      setReportReason(null);
                      setReportDetails("");
                      setReporting(true);
                    }}
                  />
                  <SheetRow
                    icon={blocked ? ShieldOff : ShieldCheck}
                    label={blocking ? "Working..." : blocked ? "Unblock" : "Block"}
                    detail={
                      blocked
                        ? "Messages, calls and the friendship resume"
                        : "Pauses messages and calls; the friendship waits"
                    }
                    danger={Boolean(!blocked)}
                    onClick={() => {
                      void handleToggleBlock();
                    }}
                  />
                </div>
              )}
            </>
          )}
        </div>
      </Modal>

      {/* Nested report panel — its own sheet on top, same reason vocabulary
          the feed uses so both queues sort identically. */}
      <Modal
        open={reporting}
        onClose={closeReport}
        variant="sheet"
        size="md"
        glass
        title={`Report ${identityLabel ?? `@${profile?.username ?? ""}`}`}
        description="Reports are anonymous. They never see who reported them."
      >
        <div className="feed-sheet-body">
          <div role="radiogroup" aria-label="Reason" className="flex flex-col gap-2">
            {REPORT_REASONS.map((entry) => (
              <button
                key={entry.key}
                type="button"
                role="radio"
                aria-checked={reportReason === entry.key}
                onClick={() => setReportReason(entry.key)}
                className={`feed-report-reason${reportReason === entry.key ? " is-active" : ""}`}
              >
                <span className="feed-report-reason-label">{entry.label}</span>
                <span className="feed-report-reason-hint">{entry.hint}</span>
              </button>
            ))}
          </div>

          <label className="feed-report-details mt-4">
            <span className="feed-report-details-label">
              {selectedReason?.key === "other" ? "What happened?" : "Anything else? (optional)"}
            </span>
            <textarea
              {...PROSE_INPUT_PROPS}
              value={reportDetails}
              onChange={(event) => setReportDetails(event.target.value.slice(0, MAX_DETAILS))}
              maxLength={MAX_DETAILS}
              rows={3}
              className="feed-report-textarea"
              placeholder="Add context for the moderators"
            />
          </label>

          <button
            type="button"
            disabled={!reportReason || reportSubmitting}
            onClick={() => {
              void handleReport();
            }}
            className="mt-4 w-full font-semibold disabled:opacity-50"
            style={{
              height: 44,
              color: "var(--theme-accent-contrast)",
              borderRadius: 12,
              background:
                "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-purple))",
              fontSize: 14,
            }}
          >
            {reportSubmitting ? "Submitting..." : "Submit report"}
          </button>
        </div>
      </Modal>
    </>
  );
}

async function currentUserId(): Promise<string | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return session?.user?.id ?? null;
}

type SheetRowProps = {
  icon: LucideIcon;
  label: string;
  detail: string;
  danger?: boolean;
  onClick: () => void;
};

function SheetRow({ icon: Icon, label, detail, danger = false, onClick }: SheetRowProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3.5 p-3 text-left transition-colors hover:bg-[var(--fill-2)]"
      style={{ borderBottom: "1px solid var(--hairline)" }}
    >
      <span
        className="grid h-9 w-9 flex-none place-items-center rounded-[10px]"
        style={{
          background: danger
            ? "color-mix(in srgb, var(--theme-error) 12%, transparent)"
            : "color-mix(in srgb, var(--theme-accent-purple) 14%, transparent)",
          color: danger ? "var(--theme-error)" : "var(--theme-accent-purple)",
        }}
      >
        <Icon size={17} />
      </span>
      <span className="min-w-0 flex-1">
        <span
          className="block truncate"
          style={{
            fontSize: 14,
            fontWeight: 600,
            color: danger ? "var(--theme-error)" : "var(--theme-text)",
          }}
        >
          {label}
        </span>
        <span className="block truncate" style={{ fontSize: 12, color: "var(--theme-text-muted)" }}>
          {detail}
        </span>
      </span>
    </button>
  );
}
