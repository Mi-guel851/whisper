"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  BadgeCheck,
  CheckCircle2,
  Clock3,
  Coins,
  History,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import Modal from "@/components/Modal";
import Button from "@/components/Button";
import VerifiedBadge from "./VerifiedBadge";
import EligibilityCheck from "./EligibilityCheck";
import { useToast } from "@/components/ToastProvider";
import { supabase } from "@/lib/supabase/client";
import { verificationEligibleAt } from "@/lib/verificationEligibility";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import {
  VERIFICATION_COST,
  VERIFICATION_PERIOD,
  applyForVerification,
  fetchMyVerificationStatus,
  formatVerifiedUntil,
  isLiveExpiry,
  setVerificationAutoRenew,
  type VerificationStatus,
} from "@/lib/verification";

/**
 * The verification center: pitch -> pay -> submitted -> pending -> verdict,
 * plus history.
 *
 * What it NEVER shows: a badge after payment. Paying buys a review; the badge
 * only appears once a Whisper Official approves it, and only until `expires_at`
 * passes (which this component re-checks itself, so an expired sweep can't
 * leave a stale badge on screen).
 *
 * THE SUCCESS CONFIRMATION IS A STATE, NOT A FLASH
 *
 * `apply()` used to flip to "submitted" and immediately refresh, whose
 * `phaseFromStatus()` maps a pending application back to "pending" — so the
 * confirmation existed for one round trip and was then overwritten by the
 * status screen. Nobody ever read it. `refresh({ keepPhase: true })` now
 * updates the data underneath without touching the phase, and the
 * confirmation stays until the user answers it.
 *
 * COLOR: every phase reads from the theme tokens (`--bridge-text`,
 * `--fill-*`, `--hairline`, the accent trio) and never from literal white.
 * Hard-coded `text-white` was legible over the dark glass and *invisible*
 * over the light one — white type on a near-white panel, the reported bug.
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

/**
 * WHAT THE BADGE ACTUALLY BUYS.
 *
 * Every line here is a privilege the code enforces today — the 600-character
 * ceiling and the featured flag live in app/api/coins/feed-post/route.ts, photo
 * galleries in 202610010001_verified_feed_photo_galleries.sql — because a perks
 * list is a promise, and a promise the product does not keep is a refund.
 *
 * The list is deliberately long: this is the only place a user is asked to
 * spend coins on something they cannot see, so the value has to be concrete
 * rather than "stand out on Whisper". It closes with PERK_CLOSER for the reader
 * who skims — the point of "and lots more…" is to leave something unlisted.
 */
const PERKS = [
  "A verified badge beside your name on your profile, your public posts and every reply",
  `Public posts up to 600 characters — standard accounts stop at 280`,
  "Up to 4 photos on one public post: photo galleries come with the badge",
  "Flag your public posts as featured so more people see them",
  "Reviewed by a real person at Whisper Officials, not a bot",
  `Badge stays live for ${VERIFICATION_PERIOD} — renew in a tap, auto-renew optional`,
];

/** Last line of the perks list: intrigue, not a feature. */
const PERK_CLOSER = "and lots more…";

/* One accent per phase mood, all derived from the theme so the plates tint
   instead of glare in either theme. */
const TONES = {
  violet: {
    halo: "color-mix(in srgb, var(--theme-accent-purple) 20%, transparent)",
    ring: "color-mix(in srgb, var(--theme-accent-purple) 34%, transparent)",
    col: "var(--theme-accent-purple)",
  },
  amber: {
    halo: "color-mix(in srgb, var(--theme-warning) 16%, transparent)",
    ring: "color-mix(in srgb, var(--theme-warning) 32%, transparent)",
    col: "var(--theme-warning)",
  },
  rose: {
    halo: "color-mix(in srgb, var(--theme-error) 14%, transparent)",
    ring: "color-mix(in srgb, var(--theme-error) 30%, transparent)",
    col: "var(--theme-error)",
  },
  green: {
    halo: "color-mix(in srgb, var(--theme-success) 16%, transparent)",
    ring: "color-mix(in srgb, var(--theme-success) 32%, transparent)",
    col: "var(--theme-success)",
  },
} as const;

/* The phase's small plate + heading pair. Every phase opens with the same
   shape — a tinted circle over a bold line — so state changes feel like the
   same card updating, not a new dialog appearing. */
function PhaseLead({
  tone,
  icon,
  title,
  children,
}: {
  tone: keyof typeof TONES;
  icon: React.ReactNode;
  title: React.ReactNode;
  children?: React.ReactNode;
}) {
  const t = TONES[tone];

  return (
    <div className="flex items-start gap-3.5">
      <span
        className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl"
        style={{
          background: t.halo,
          border: `1px solid ${t.ring}`,
          boxShadow: "var(--elev-2)",
        }}
      >
        {icon}
      </span>
      <div className="min-w-0 pt-0.5">
        <div
          className="flex flex-wrap items-center gap-2 text-[15px] font-bold leading-snug"
          style={{ color: "var(--bridge-text)", letterSpacing: "-0.01em" }}
        >
          {title}
        </div>
        {children && (
          <p
            className="mt-1 text-xs leading-5"
            style={{ color: "var(--bridge-text-secondary)" }}
          >
            {children}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * The confirmation seal. A gradient disc, a spring-scaled tick, and one
 * expanding ring — the whole vocabulary of "it went through", in three
 * elements, and nothing at all for reduced-motion users.
 */
function SuccessSeal({ reduced }: { reduced: boolean }) {
  return (
    <span className="verification-seal-wrap" aria-hidden>
      {!reduced && <span className="verification-seal-ring" />}
      <motion.span
        className="verification-seal"
        initial={reduced ? false : { scale: 0.5, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 240, damping: 16 }}
      >
        <motion.span
          className="grid place-items-center"
          initial={reduced ? false : { scale: 0.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: "spring", stiffness: 300, damping: 18, delay: reduced ? 0 : 0.12 }}
        >
          <CheckCircle2 size={30} strokeWidth={2.4} style={{ color: "#ffffff" }} />
        </motion.span>
      </motion.span>
    </span>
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
  const [eligibleAt, setEligibleAt] = useState<Date | null>(null);
  const [eligibilityCheckedAt, setEligibilityCheckedAt] = useState(0);
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);
  /* The moment of submission, captured locally so the confirmation can say
     "just now" even before the refreshed status arrives. */
  const [submittedAt, setSubmittedAt] = useState<string | null>(null);
  /* Auto-renew: when the badge expires, charge VERIFICATION_COST again and
     submit a fresh application automatically. Off by default; the user
     decides at apply time and can flip it later from the active screen. */
  const [autoRenew, setAutoRenew] = useState(false);
  const [savingAutoRenew, setSavingAutoRenew] = useState(false);

  const refresh = useCallback(
    async (options?: { keepPhase?: boolean }) => {
      const fresh = await fetchMyVerificationStatus();
      setStatus(fresh);
      /* `keepPhase` is what lets the confirmation survive its own refresh —
         see the note at the top of the file. */
      if (!options?.keepPhase) setPhase(phaseFromStatus(fresh));
      onStatusChange?.(fresh);
    },
    [onStatusChange]
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    (async () => {
      const [fresh, auth] = await Promise.all([fetchMyVerificationStatus(), supabase.auth.getUser()]);
      if (cancelled) return;
      setEligibleAt(verificationEligibleAt(auth.data.user?.created_at));
      setEligibilityCheckedAt(Date.now());
      /* State updates only after the await — never synchronously in the
         effect body. */
      setError(null);
      setStatus(fresh);
      setAutoRenew(Boolean(fresh?.auto_renew));
      setPhase(phaseFromStatus(fresh));
    })();

    return () => {
      cancelled = true;
    };
  }, [open]);

  /* The charge, once the eligibility check has finished. Never called directly
     from the button — see `apply` below. */
  const submitApplication = useCallback(async () => {
    /* A ref, not state: the check fires from a timer, and a re-render between
       the timer and this callback must not be able to buy the badge twice. */
    if (submittingRef.current) return;
    submittingRef.current = true;

    const result = await applyForVerification(autoRenew);
    submittingRef.current = false;
    if (result.ok) {
      /* Pending Review — the honest state after payment. No badge here. */
      setSubmittedAt(new Date().toISOString());
      setPhase("submitted");
      showToast("Application submitted — Whisper Officials are reviewing it.", {
        variant: "success",
      });
      void refresh({ keepPhase: true });
      return;
    }

    setError(result.error);
    setPhase(phaseFromStatus(status));
    showToast(result.error, { variant: "error" });
  }, [autoRenew, refresh, showToast, status]);

  /**
   * The button only starts the check; it never buys anything itself.
   *
   * Twenty seconds of visible eligibility checking run before the apply request
   * is sent (components/verification/EligibilityCheck.tsx), so a user who closes
   * the sheet mid-check is never charged, and nobody can buy the badge by
   * double-tapping a button that resolves instantly.
   */
  const apply = useCallback(() => {
    if (phase === "applying") return;
    setError(null);
    setPhase("applying");
  }, [phase]);

  /* Flipping the toggle while a badge/application is live persists at once;
     before applying it is only local state that rides along with the payment. */
  const toggleAutoRenew = useCallback(async () => {
    const next = !autoRenew;
    setAutoRenew(next);
    if (phase !== "active" && phase !== "pending" && phase !== "submitted") return;
    setSavingAutoRenew(true);
    const ok = await setVerificationAutoRenew(next);
    setSavingAutoRenew(false);
    if (!ok) {
      setAutoRenew(!next);
      showToast("Couldn't update auto-renew. Try again.", { variant: "error" });
      return;
    }
    showToast(next ? "Auto-renew on — your badge will re-apply itself." : "Auto-renew off.", {
      variant: "success",
    });
  }, [autoRenew, phase, showToast]);

  // Check time in an effect/async callback, not during render. Keep the
  // guidance current even if the dialog stays open across the exact one-month
  // boundary (and chunk very long timers so browsers do not overflow them).
  useEffect(() => {
    if (!open || !eligibleAt) return;
    const remaining = eligibleAt.getTime() - eligibilityCheckedAt;
    if (remaining <= 0) return;
    const timer = setTimeout(() => setEligibilityCheckedAt(Date.now()), Math.min(remaining + 5, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [open, eligibleAt, eligibilityCheckedAt]);
  const tooNew = Boolean(eligibleAt && eligibleAt.getTime() > eligibilityCheckedAt);

  const autoRenewRow = (
    <div
      className="verification-note"
      style={{ alignItems: "center", justifyContent: "space-between", gap: 12 }}
    >
      <span className="flex min-w-0 items-start gap-2">
        <RefreshCw size={14} aria-hidden style={{ marginTop: 2 }} />
        <span className="min-w-0">
          <span className="block font-semibold">Auto-renew</span>
          <span className="block text-[12px]" style={{ color: "var(--bridge-text-secondary)" }}>
            When your badge expires, pay {VERIFICATION_COST} coins again and re-apply automatically.
            If your wallet can&apos;t cover it, nothing is charged and we&apos;ll let you know.
          </span>
        </span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={autoRenew}
        aria-label="Auto-renew verification"
        onClick={() => void toggleAutoRenew()}
        disabled={savingAutoRenew || phase === "applying"}
        /* Theme tokens, not literal whites: a white track and knob vanished
           on the light panel. The off track is the shared fill, the on track
           the brand purple, and the knob the theme ink — visible in both
           themes. */
        className="no-press relative box-border h-6 w-11 shrink-0 rounded-full border-0 p-0 transition-colors disabled:opacity-50"
        style={{
          background: autoRenew ? "var(--theme-accent-purple)" : "var(--fill-4)",
        }}
      >
        <motion.span
          className="absolute top-0.5 left-0.5 h-5 w-5 rounded-full shadow"
          style={{ background: "var(--theme-text)" }}
          animate={{ x: autoRenew ? 20 : 0 }}
          transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 30 }}
        />
      </button>
    </div>
  );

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

  /* The submitted row's timestamp: the refresh may not have landed yet, so the
     local capture stands in until it does. */
  const submittedLine = submittedAt
    ? new Date(submittedAt).toLocaleString([], { hour: "numeric", minute: "2-digit" })
    : "Just now";

  return (
    <Modal
      open={open}
      onClose={onClose}
      variant="page"
      title={phase === "submitted" ? "You're all set" : "Get Verified"}
      description="Whisper Officials review every verification application."
      size="md"
      glass
    >
      <div className="verification-panel modal-page-body px-6 pb-8">
        <AnimatePresence mode="wait">
          {phase === "loading" && (
            <motion.div
              key="loading"
              {...pop}
              className="flex items-center justify-center gap-2 py-12 text-sm"
              style={{ color: "var(--bridge-text-secondary)" }}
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
                    background: TONES.violet.halo,
                    border: `1px solid ${TONES.violet.ring}`,
                    boxShadow: "var(--elev-1)",
                  }}
                >
                  <BadgeCheck size={20} aria-hidden style={{ color: TONES.violet.col }} />
                </span>
                <p className="text-[13px] leading-5" style={{ color: "var(--bridge-text-secondary)" }}>
                  {phase === "rejected" && "Your last application wasn't approved — you can submit a new one anytime."}
                  {phase === "expired" && "Your verification has ended — reapply to get your badge back."}
                  {phase === "pitch" && "Stand out on Whisper with a Whisper Officials–approved badge next to your name."}
                </p>
              </div>

              {phase === "rejected" && status?.latest?.rejection_reason && (
                <div
                  className="verification-note"
                  style={{
                    borderColor: "color-mix(in srgb, var(--theme-error) 28%, transparent)",
                    background: "color-mix(in srgb, var(--theme-error) 8%, transparent)",
                    color: "var(--bridge-text)",
                  }}
                >
                  <XCircle size={14} aria-hidden style={{ color: "var(--theme-error)" }} />
                  <span>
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
                {/* No tick on this one: it is deliberately not a claim, it is
                    the promise that the list is not the whole list. */}
                <li style={{ color: "var(--bridge-text-muted)" }}>
                  <Sparkles size={15} aria-hidden />
                  <span style={{ fontStyle: "italic" }}>{PERK_CLOSER}</span>
                </li>
              </ul>

              <div className="verification-note">
                <ShieldCheck size={14} aria-hidden />
                <span>
                  Payment does not guarantee approval — every application is
                  reviewed by Whisper Officials, and the badge only appears
                  after approval.
                </span>
              </div>

              {autoRenewRow}

              {error && (
                <div
                  className="verification-note"
                  role="alert"
                  style={{
                    borderColor: "color-mix(in srgb, var(--theme-warning) 32%, transparent)",
                    background: "color-mix(in srgb, var(--theme-warning) 9%, transparent)",
                    color: "var(--bridge-text)",
                  }}
                >
                  <XCircle size={14} aria-hidden style={{ color: "var(--theme-warning)" }} />
                  <span>{error}</span>
                </div>
              )}

              <p className="verification-note text-sm" role="note">
                Your Whisper account must be at least one month old before you can apply.
                {tooNew && eligibleAt ? ` You can apply from ${eligibleAt.toLocaleDateString()}. No coins will be charged before then.` : ""}
              </p>
              <Button
                variant="primary"
                className="w-full"
                disabled={tooNew}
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
            <EligibilityCheck key="applying" cost={VERIFICATION_COST} onDone={() => void submitApplication()} />
          )}

          {phase === "submitted" && (
            <motion.div {...pop} key="submitted" className="verification-panel">
              <div className="verification-confirm" role="status">
                <SuccessSeal reduced={reduced} />

                <div className="text-center">
                  <p className="verification-confirm-title">Thanks for applying</p>
                  <p className="verification-confirm-copy">
                    Your application has been submitted and is now being
                    reviewed by <strong>Whisper Officials</strong>. Your badge
                    appears on your profile the moment it&apos;s approved —
                    you&apos;ll get a notification either way.
                  </p>
                </div>

                <div className="verification-receipt">
                  <div className="verification-receipt-row">
                    <span>Status</span>
                    <span className="verification-pill is-pending">
                      <Clock3 size={12} aria-hidden /> Pending review
                    </span>
                  </div>
                  <div className="verification-receipt-row">
                    <span>Coins paid</span>
                    <span className="verification-receipt-strong">
                      <Coins size={12} aria-hidden /> {VERIFICATION_COST}
                    </span>
                  </div>
                  <div className="verification-receipt-row">
                    <span>Submitted</span>
                    <span className="verification-receipt-strong">{submittedLine}</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <Button variant="secondary" onClick={onClose}>
                  Done
                </Button>
                <Button variant="primary" onClick={() => void refresh()}>
                  View status
                </Button>
              </div>
            </motion.div>
          )}

          {phase === "pending" && (
            <motion.div {...pop} key="pending" className="verification-panel">
              <PhaseLead
                tone="amber"
                icon={<Clock3 size={24} aria-hidden style={{ color: TONES.amber.col }} />}
                title="Application under review"
              >
                Your application is being reviewed by Whisper Officials.
                You&apos;ll receive a notification once the review is completed.
              </PhaseLead>

              {status?.latest?.submitted_at && (
                <div className="verification-receipt">
                  <div className="verification-receipt-row">
                    <span>
                      Submitted {new Date(status.latest.submitted_at).toLocaleString()}
                    </span>
                    <span className="verification-receipt-strong">
                      <Coins size={12} aria-hidden /> {status.latest.amount_paid ?? VERIFICATION_COST} paid
                    </span>
                  </div>
                </div>
              )}

              {autoRenewRow}
            </motion.div>
          )}

          {phase === "active" && (
            <motion.div {...pop} key="active" className="verification-panel">
              <PhaseLead
                tone="green"
                icon={
                  <motion.span
                    className="grid place-items-center"
                    initial={reduced ? false : { scale: 0.6, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: "spring", stiffness: 260, damping: 18 }}
                  >
                    <Sparkles size={22} aria-hidden style={{ color: TONES.green.col }} />
                  </motion.span>
                }
                title={
                  <>
                    You&apos;re Verified <VerifiedBadge size="compact" />
                  </>
                }
              >
                {autoRenew
                  ? `When your verification ends, ${VERIFICATION_COST} coins are charged and a new application is submitted for you.`
                  : "After your verification ends, the badge expires automatically. Apply again to stay verified."}
              </PhaseLead>

              <div className="verification-receipt">
                <div className="verification-receipt-row">
                  <span>Verified until</span>
                  <span className="verification-receipt-strong">
                    {formatVerifiedUntil(status?.expires_at ?? status?.latest?.expires_at ?? null)}
                  </span>
                </div>
                <div className="verification-receipt-row">
                  <span>Auto-renew</span>
                  <span className="verification-receipt-strong">{autoRenew ? "On" : "Off"}</span>
                </div>
              </div>

              {autoRenewRow}
            </motion.div>
          )}
        </AnimatePresence>

        {showHistory && status?.history && status.history.length > 0 && (
          <div className="verification-history-block">
            <p className="verification-history-title">
              <History size={12} aria-hidden /> Verification history
            </p>
            <div className="verification-history">
              {status.history.slice(0, 5).map((application) => (
                <div key={application.id} className="verification-history-row">
                  <span>
                    {application.status === "approved" && <ShieldCheck size={13} aria-hidden style={{ color: "var(--theme-success)" }} />}
                    {application.status === "pending" && <Clock3 size={13} aria-hidden style={{ color: "var(--theme-warning)" }} />}
                    {application.status === "rejected" && <XCircle size={13} aria-hidden style={{ color: "var(--theme-error)" }} />}
                    {application.status === "expired" && <History size={13} aria-hidden style={{ color: "var(--bridge-text-muted)" }} />}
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
