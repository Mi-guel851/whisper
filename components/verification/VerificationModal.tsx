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
  "Reviewed by Whisper moderators",
  "Verified badge on your profile",
  "Verified badge on eligible public posts",
  "Longer public posts (up to 600 characters)",
  `Verification lasts ${VERIFICATION_DAYS} days`,
];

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
    <Modal open={open} onClose={onClose} title="Get Verified" size="md">
      <div className="px-1 pb-2">
        <AnimatePresence mode="wait">
          {phase === "loading" && (
            <motion.div key="loading" {...pop} className="flex items-center justify-center py-12 text-sm text-white/60">
              <Loader2 size={18} className="mr-2 animate-spin" aria-hidden /> Checking your status…
            </motion.div>
          )}

          {(phase === "pitch" || phase === "rejected" || phase === "expired") && (
            <motion.div key={`pitch-${phase}`} {...pop}>
              <div className="mb-3 flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400/20 to-purple-500/20 ring-1 ring-white/10">
                  <BadgeCheck size={22} className="text-cyan-300" aria-hidden />
                </span>
                <div>
                  <p className="text-sm font-semibold text-white">Apply for a Whisper verified badge.</p>
                  <p className="text-xs text-white/55">
                    {phase === "rejected" && "You can submit a new application anytime."}
                    {phase === "expired" && "Your last verification has ended — reapply to get your badge back."}
                    {phase === "pitch" && "Stand out on Whisper with moderator-approved verification."}
                  </p>
                </div>
              </div>

              {phase === "rejected" && status?.latest?.rejection_reason && (
                <div className="mb-3 rounded-xl border border-rose-400/20 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-200">
                  <span className="font-semibold">Why it wasn&apos;t approved:</span>{" "}
                  {status.latest.rejection_reason}
                </div>
              )}

              <ul className="verification-perks">
                {PERKS.map((perk) => (
                  <li key={perk}>
                    <CheckCircle2 size={14} aria-hidden />
                    <span>{perk}</span>
                  </li>
                ))}
              </ul>

              <div className="mb-3 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-xs leading-relaxed text-white/60">
                Payment does not guarantee approval — every application is reviewed by Whisper
                moderators, and the badge only appears after approval.
              </div>

              {error && (
                <div className="mb-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200">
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
            <motion.div key="applying" {...pop} className="flex flex-col items-center justify-center py-12">
              <Loader2 size={26} className="mb-3 animate-spin text-cyan-300" aria-hidden />
              <p className="text-sm text-white/70">Processing your application…</p>
              <p className="mt-1 text-xs text-white/45">Deducting {VERIFICATION_COST} coins securely.</p>
            </motion.div>
          )}

          {phase === "submitted" && (
            <motion.div key="submitted" {...pop} className="text-center">
              <motion.span
                className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-cyan-400/25 to-purple-500/25 ring-1 ring-cyan-300/30"
                initial={reduced ? false : { scale: 0.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ type: "spring", stiffness: 260, damping: 18 }}
              >
                <CheckCircle2 size={28} className="text-cyan-300" aria-hidden />
              </motion.span>
              <h3 className="text-base font-bold text-white">Application submitted successfully!</h3>
              <p className="mx-auto mt-2 max-w-xs text-xs leading-relaxed text-white/60">
                Your verification application is now being reviewed by Whisper moderators. Your
                verified badge will appear on your profile once your application has been approved.
                You&apos;ll receive a notification when the review is completed.
              </p>
              <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-[0.6875rem] font-semibold uppercase tracking-wide text-amber-200/90">
                <Clock3 size={12} aria-hidden /> Pending Review
              </div>
              <div className="mt-4 flex gap-2">
                <Button variant="secondary" className="flex-1" onClick={onClose}>
                  Close
                </Button>
                <Button variant="primary" className="flex-1" onClick={() => void refresh()}>
                  View Application Status
                </Button>
              </div>
            </motion.div>
          )}

          {phase === "pending" && (
            <motion.div key="pending" {...pop} className="text-center">
              <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-amber-400/10 ring-1 ring-amber-300/25">
                <Clock3 size={26} className="text-amber-300" aria-hidden />
              </span>
              <h3 className="text-base font-bold text-white">Application Under Review</h3>
              <p className="mx-auto mt-2 max-w-xs text-xs leading-relaxed text-white/60">
                Your application is being reviewed by Whisper moderators. You&apos;ll receive a
                notification once the review is completed.
              </p>
              {status?.latest?.submitted_at && (
                <p className="mt-2 text-[0.6875rem] text-white/40">
                  Submitted {new Date(status.latest.submitted_at).toLocaleString()} ·{" "}
                  {VERIFICATION_COST} coins paid
                </p>
              )}
            </motion.div>
          )}

          {phase === "active" && (
            <motion.div key="active" {...pop} className="text-center">
              <motion.span
                className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-cyan-400/25 to-purple-500/25 ring-1 ring-cyan-300/30"
                initial={reduced ? false : { scale: 0.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ type: "spring", stiffness: 260, damping: 18 }}
              >
                <Sparkles size={26} className="text-cyan-300" aria-hidden />
              </motion.span>
              <div className="flex items-center justify-center gap-2">
                <h3 className="text-base font-bold text-white">You&apos;re Verified</h3>
                <VerifiedBadge size="sm" />
              </div>
              <p className="mt-2 text-xs text-white/60">
                Verified until{" "}
                <span className="font-semibold text-white">
                  {formatVerifiedUntil(status?.expires_at ?? status?.latest?.expires_at ?? null)}
                </span>
              </p>
              <p className="mx-auto mt-2 max-w-xs text-[0.6875rem] leading-relaxed text-white/40">
                After that your badge expires automatically. Apply again to stay verified.
              </p>
            </motion.div>
          )}
        </AnimatePresence>

        {showHistory && status?.history && status.history.length > 0 && (
          <div className="mt-5 border-t border-white/8 pt-4">
            <p className="mb-2 flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-wider text-white/40">
              <History size={12} aria-hidden /> Verification history
            </p>
            <div className="grid gap-1.5">
              {status.history.slice(0, 5).map((application) => (
                <div key={application.id} className="verification-history-row">
                  <span className="flex items-center gap-1.5 text-white/70">
                    {application.status === "approved" && <ShieldCheck size={13} className="text-emerald-300" aria-hidden />}
                    {application.status === "pending" && <Clock3 size={13} className="text-amber-300" aria-hidden />}
                    {application.status === "rejected" && <XCircle size={13} className="text-rose-300" aria-hidden />}
                    {application.status === "expired" && <History size={13} className="text-white/40" aria-hidden />}
                    <span className="capitalize">{application.status}</span>
                  </span>
                  <span className="text-white/40">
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
