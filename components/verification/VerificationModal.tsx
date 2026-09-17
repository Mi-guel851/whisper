"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  BadgeCheck,
  CheckCircle2,
  Clock3,
  Coins,
  History,
  Loader2,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import Modal from "@/components/Modal";
import Button from "@/components/Button";
import VerifiedBadge from "./VerifiedBadge";
import { useToast } from "@/components/ToastProvider";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import {
  VERIFICATION_COST,
  VERIFICATION_DAYS,
  applyForVerification,
  fetchMyVerificationStatus,
  formatVerifiedUntil,
  isLiveExpiry,
  type VerificationStatus,
} from "@/lib/verification";

/**
 * The verification center: pitch -> pay -> pending -> verdict, plus history.
 *
 * What it NEVER shows: a badge after payment. Paying buys a review; the badge
 * only appears once a moderator approves, and only until `expires_at` passes
 * (which this component re-checks itself, so an expired sweep can't leave a
 * stale badge on screen).
 *
 * The `onStatusChange` callback lets the hosting page refresh its own badge
 * state after the status moves.
 *
 * Layout: every phase is one composed column on the same grid — icon plate,
 * message, details card, action — so the eye always finds the next step in
 * the same place, and the glass panel reads as one object rather than a
 * stack of unrelated boxes.
 */

type Phase =
  | "loading"
  | "pitch"
  | "applying"
  | "submitted"
  | "pending"
  | "active"
  | "rejected"
  | "expired";

function phaseFromStatus(status: VerificationStatus | null): Phase {
  if (!status) return "pitch";

  if (status.verified && isLiveExpiry(status.expires_at)) return "active";

  const latest = status.latest;
  if (!latest) return "pitch";

  switch (latest.status) {
    case "pending":
      return "pending";
    case "approved":
      /* Approved but past expiry (sweep not yet run) reads as expired. */
      return isLiveExpiry(latest.expires_at) ? "active" : "expired";
    case "rejected":
      return "rejected";
    case "expired":
      return "expired";
    default:
      return "pitch";
  }
}

const PERKS = [
  "Verified badge on your profile",
  "Verified badge on eligible public posts",
  "Longer public posts (up to 600 characters)",
  "Reviewed by Whisper moderators",
  `Verification lasts ${VERIFICATION_DAYS} days`,
];

/* The phase's small plate + heading pair. Every phase opens with the same
   shape — a tinted circle over a bold line — so state changes feel like the
   same card updating, not a new dialog appearing. */
function PhaseLead({
  tone,
  icon,
  title,
  children,
}: {
  tone: "violet" | "amber" | "rose";
  icon: React.ReactNode;
  title: React.ReactNode;
  children?: React.ReactNode;
}) {
  const tones: Record<string, { halo: string; ring: string; color: string }> = {
    violet: {
      halo: "linear-gradient(135deg, rgba(108, 59, 255, 0.3), rgba(217, 70, 239, 0.22))",
      ring: "rgba(139, 92, 246, 0.4)",
      color: "#c4b5fd",
    },
    amber: {
      halo: "rgba(245, 158, 11, 0.14)",
      ring: "rgba(245, 158, 11, 0.3)",
      color: "#fcd34d",
    },
    rose: {
      halo: "rgba(244, 63, 94, 0.14)",
      ring: "rgba(244, 63, 94, 0.3)",
      color: "#fda4af",
    },
  };
  const t = tones[tone];

  return (
    <div className="flex items-start gap-3.5">
      <span
        className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl"
        style={{
          background: t.halo,
          border: `1px solid ${t.ring}`,
          boxShadow: "0 8px 24px rgba(0, 0, 0, 0.25)",
        }}
      >
        {icon}
      </span>
      <div className="min-w-0 pt-0.5">
        <div
          className="flex flex-wrap items-center gap-2 text-[15px] font-bold leading-snug text-white"
          style={{ letterSpacing: "-0.01em" }}
        >
          {title}
        </div>
        {children && (
          <p className="mt-1 text-xs leading-5 text-white/50">{children}</p>
        )}
      </div>
    </div>
  );
}

export default function VerificationModal({
  open,
  onClose,
  onStatusChange,
}: {
  open: boolean;
  onClose: () => void;
  /** Called with fresh status after applying / refreshing. */
  onStatusChange?: (status: VerificationStatus | null) => void;
}) {
  const { showToast } = useToast();
  const reduced = useSafeReducedMotion();

  const [status, setStatus] = useState<VerificationStatus | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const fresh = await fetchMyVerificationStatus();
    setStatus(fresh);
    setPhase(phaseFromStatus(fresh));
    onStatusChange?.(fresh);
  }, [onStatusChange]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    (async () => {
      const fresh = await fetchMyVerificationStatus();
      if (cancelled) return;
      /* State updates only after the await — never synchronously in the
         effect body. */
      setError(null);
      setStatus(fresh);
      setPhase(phaseFromStatus(fresh));
    })();

    return () => {
      cancelled = true;
    };
  }, [open]);

  const apply = useCallback(async () => {
    setError(null);
    setPhase("applying");

    const result = await applyForVerification();
    if (result.ok) {
      /* Pending Review — the honest state after payment. No badge here. */
      setPhase("submitted");
      void refresh();
      return;
    }

    setError(result.error);
    setPhase(phaseFromStatus(status));
    showToast(result.error, { variant: "error" });
  }, [refresh, showToast, status]);

  const showHistory = useMemo(
    () => (status?.history?.length ?? 0) > 0 && (phase === "rejected" || phase === "expired" || phase === "active" || phase === "pending"),
    [status, phase]
  );

  const pop = reduced
    ? {}
    : {
        initial: { opacity: 0, scale: 0.96, y: 8 },
        animate: { opacity: 1, scale: 1, y: 0 },
        exit: { opacity: 0, scale: 0.98, y: 4 },
        transition: { duration: 0.22, ease: [0.22, 1, 0.36, 1] as const },
      };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Get Verified"
      description="Moderator-approved verification for your profile and public posts."
      size="md"
      glass
    >
      <div className="verification-panel px-6 pb-6">
        <AnimatePresence mode="wait">
          {phase === "loading" && (
            <motion.div
              key="loading"
              {...pop}
              className="flex items-center justify-center gap-2 py-12 text-sm text-white/60"
            >
              <Loader2 size={18} className="animate-spin" aria-hidden />
              Checking your status…
            </motion.div>
          )}

          {(phase === "pitch" || phase === "rejected" || phase === "expired") && (
            <motion.div key={`pitch-${phase}`} {...pop} className="verification-panel">
              {/* Intro line: the dialog header already says "Get Verified", so
                  this stays a sentence, not a second headline. */}
              <div className="flex items-center gap-3">
                <span
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-xl"
                  style={{
                    background: "linear-gradient(135deg, rgba(108, 59, 255, 0.3), rgba(217, 70, 239, 0.22))",
                    border: "1px solid rgba(139, 92, 246, 0.4)",
                    boxShadow: "0 8px 24px rgba(108, 59, 255, 0.22)",
                  }}
                >
                  <BadgeCheck size={20} aria-hidden style={{ color: "#c4b5fd" }} />
                </span>
                <p className="text-[13px] leading-5 text-white/60">
                  {phase === "rejected" && "Your last application wasn't approved — you can submit a new one anytime."}
                  {phase === "expired" && "Your verification has ended — reapply to get your badge back."}
                  {phase === "pitch" && "Stand out on Whisper with a moderator-approved badge next to your name."}
                </p>
              </div>

              {phase === "rejected" && status?.latest?.rejection_reason && (
                <div className="verification-note" style={{ borderColor: "rgba(244, 63, 94, 0.25)", background: "rgba(244, 63, 94, 0.08)" }}>
                  <XCircle size={14} aria-hidden style={{ color: "#fda4af", flex: "none", marginTop: "0.1rem" }} />
                  <span style={{ color: "rgba(255, 220, 226, 0.85)" }}>
                    <span className="font-semibold">Why it wasn&apos;t approved:</span>{" "}
                    {status.latest.rejection_reason}
                  </span>
                </div>
              )}

              <ul className="verification-perks">
                {PERKS.map((perk) => (
                  <li key={perk}>
                    <CheckCircle2 size={15} aria-hidden />
                    <span>{perk}</span>
                  </li>
                ))}
              </ul>

              <div className="verification-note">
                <ShieldCheck size={14} aria-hidden />
                <span>
                  Payment does not guarantee approval — every application is
                  reviewed by Whisper moderators, and the badge only appears
                  after approval.
                </span>
              </div>

              {error && (
                <div
                  className="verification-note"
                  style={{ borderColor: "rgba(245, 158, 11, 0.3)", background: "rgba(245, 158, 11, 0.08)", color: "#fde68a" }}
                >
                  {error}
                </div>
              )}

              <Button
                variant="primary"
                className="w-full"
                onClick={apply}
                aria-label={`Apply and pay ${VERIFICATION_COST} coins`}
              >
                <Coins size={16} aria-hidden />
                {phase === "rejected"
                  ? `Apply Again — ${VERIFICATION_COST} Coins`
                  : phase === "expired"
                    ? `Get Verified Again — ${VERIFICATION_COST} Coins`
                    : `Apply & Pay ${VERIFICATION_COST} Coins`}
              </Button>
            </motion.div>
          )}

          {phase === "applying" && (
            <motion.div {...pop} key="applying" className="flex flex-col items-center justify-center py-12 text-center">
              <Loader2 size={26} className="mb-3 animate-spin" aria-hidden style={{ color: "#c4b5fd" }} />
              <p className="text-sm font-semibold text-white">Processing your application…</p>
              <p className="mt-1 text-xs text-white/45">Deducting {VERIFICATION_COST} coins securely.</p>
            </motion.div>
          )}

          {phase === "submitted" && (
            <motion.div {...pop} key="submitted" className="verification-panel">
              <PhaseLead
                tone="violet"
                icon={
                  <motion.span
                    className="grid place-items-center"
                    initial={reduced ? false : { scale: 0.6, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: "spring", stiffness: 260, damping: 18 }}
                  >
                    <CheckCircle2 size={24} aria-hidden style={{ color: "#c4b5fd" }} />
                  </motion.span>
                }
                title="Application submitted successfully"
              >
                Your verification application is now being reviewed by Whisper
                moderators. Your verified badge will appear on your profile
                once it has been approved — you&apos;ll receive a notification
                when the review is completed.
              </PhaseLead>

              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.035] px-4 py-3">
                <span className="text-xs font-medium text-white/50">Current status</span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/25 bg-amber-400/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.08em] text-amber-200/90">
                  <Clock3 size={12} aria-hidden /> Pending Review
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <Button variant="secondary" onClick={onClose}>
                  Close
                </Button>
                <Button variant="primary" onClick={() => void refresh()}>
                  View Status
                </Button>
              </div>
            </motion.div>
          )}

          {phase === "pending" && (
            <motion.div {...pop} key="pending" className="verification-panel">
              <PhaseLead
                tone="amber"
                icon={<Clock3 size={24} aria-hidden style={{ color: "#fcd34d" }} />}
                title="Application under review"
              >
                Your application is being reviewed by Whisper moderators.
                You&apos;ll receive a notification once the review is completed.
              </PhaseLead>

              {status?.latest?.submitted_at && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.035] px-4 py-3 text-xs">
                  <span className="font-medium text-white/50">
                    Submitted {new Date(status.latest.submitted_at).toLocaleString()}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-white/70">
                    <Coins size={12} aria-hidden /> {VERIFICATION_COST} paid
                  </span>
                </div>
              )}
            </motion.div>
          )}

          {phase === "active" && (
            <motion.div {...pop} key="active" className="verification-panel">
              <PhaseLead
                tone="violet"
                icon={
                  <motion.span
                    className="grid place-items-center"
                    initial={reduced ? false : { scale: 0.6, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: "spring", stiffness: 260, damping: 18 }}
                  >
                    <Sparkles size={22} aria-hidden style={{ color: "#c4b5fd" }} />
                  </motion.span>
                }
                title={
                  <>
                    You&apos;re Verified <VerifiedBadge size="sm" />
                  </>
                }
              >
                After your verification ends, the badge expires automatically.
                Apply again to stay verified.
              </PhaseLead>

              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.035] px-4 py-3 text-xs">
                <span className="font-medium text-white/50">Verified until</span>
                <span className="font-bold text-white">
                  {formatVerifiedUntil(status?.expires_at ?? status?.latest?.expires_at ?? null)}
                </span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {showHistory && status?.history && status.history.length > 0 && (
          <div className="border-t border-white/[0.07] pt-4">
            <p className="mb-2.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.1em] text-white/40">
              <History size={12} aria-hidden /> Verification history
            </p>
            <div className="verification-history">
              {status.history.slice(0, 5).map((application) => (
                <div key={application.id} className="verification-history-row">
                  <span>
                    {application.status === "approved" && <ShieldCheck size={13} className="text-emerald-300" aria-hidden />}
                    {application.status === "pending" && <Clock3 size={13} className="text-amber-300" aria-hidden />}
                    {application.status === "rejected" && <XCircle size={13} className="text-rose-300" aria-hidden />}
                    {application.status === "expired" && <History size={13} className="text-white/40" aria-hidden />}
                    <span className="capitalize">{application.status}</span>
                  </span>
                  <span>
                    {new Date(application.submitted_at).toLocaleDateString()} · {application.amount_paid} coins
                    {application.status === "approved" && application.expires_at
                      ? ` · until ${new Date(application.expires_at).toLocaleDateString()}`
                      : ""}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
