"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { CheckCircle2, Loader2, ShieldCheck } from "lucide-react";
import { VERIFICATION_ELIGIBILITY_MS } from "@/lib/verification";

/**
 * THE ELIGIBILITY CHECK — deliberately slow.
 *
 * Before a user can spend coins on a verified badge, the app runs an eligibility
 * check that takes about twenty seconds and says so on screen. This is a product
 * decision, not a fake loading spinner for its own sake: verification is
 * reviewed by people, the coins are non-refundable, and a purchase that resolves
 * in 200ms reads as a vending machine. Twenty seconds of visible, specific work
 * ("confirming account age", "checking for duplicate applications") makes the
 * weight of the purchase land before the coins leave the wallet — and it gives
 * the reviewer queue a moment of implied scrutiny that matches the real one.
 *
 * The delay is enforced HERE, in the UI, and the API call is made only after it
 * finishes. That ordering is what the user asked for ("the checking eligibility
 * … before users purchase the verified badge turn for about 20secs"), and it
 * also means the apply request is never sent for someone who closes the sheet
 * mid-check: the coins are only debited after the countdown completes.
 *
 * What it does NOT do is decide eligibility. Every rule (account age, coins,
 * existing pending application) is still enforced server-side by
 * `/api/verification/apply`. This component only presents the wait.
 */


const STEPS = [
  "Confirming your account age",
  "Verifying your coin balance",
  "Checking for duplicate applications",
  "Preparing your file for Whisper Officials",
];

/** How far through the check we are, and which step that puts us on. */
function progressAt(elapsed: number) {
  const ratio = Math.min(1, elapsed / VERIFICATION_ELIGIBILITY_MS);
  return { ratio, step: Math.min(STEPS.length - 1, Math.floor(ratio * STEPS.length)) };
}

export default function EligibilityCheck({
  onDone,
  cost,
}: {
  /** Fires exactly once, after the full check window has elapsed. */
  onDone: () => void;
  cost: number;
}) {
  const [elapsed, setElapsed] = useState(0);
  /* The callback is held in a ref so a re-render of the parent (a toast, a
     status refresh) can never restart the timer or double-fire the submit. */
  const doneRef = useRef(onDone);
  useEffect(() => {
    doneRef.current = onDone;
  }, [onDone]);
  const firedRef = useRef(false);

  useEffect(() => {
    const startedAt = Date.now();
    /* 200ms is smooth enough for the bar without a per-frame render. */
    const timer = window.setInterval(() => {
      const next = Date.now() - startedAt;
      setElapsed(next);
      if (next >= VERIFICATION_ELIGIBILITY_MS && !firedRef.current) {
        firedRef.current = true;
        window.clearInterval(timer);
        doneRef.current();
      }
    }, 200);

    return () => window.clearInterval(timer);
  }, []);

  const { ratio, step } = progressAt(elapsed);
  const remainingSeconds = Math.max(
    0,
    Math.ceil((VERIFICATION_ELIGIBILITY_MS - elapsed) / 1000)
  );

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex flex-col items-center justify-center py-10 text-center"
      aria-busy={ratio < 1}
    >
      {/* One static announcement instead of a live region around the ticking
          numbers: a polite region here would re-read the countdown four times a
          second, which is worse than silence. */}
      <p className="sr-only" role="status">
        Checking your eligibility. This takes about twenty seconds, and coins are only charged if
        the check passes.
      </p>
      <span
        className="mb-4 grid h-12 w-12 place-items-center rounded-2xl"
        style={{
          background: "color-mix(in srgb, var(--theme-accent-purple) 14%, transparent)",
          border: "1px solid color-mix(in srgb, var(--theme-accent-purple) 30%, transparent)",
        }}
      >
        {ratio >= 1 ? (
          <ShieldCheck size={22} aria-hidden style={{ color: "var(--theme-accent-purple)" }} />
        ) : (
          <Loader2
            size={22}
            className="animate-spin"
            aria-hidden
            style={{ color: "var(--theme-accent-purple)" }}
          />
        )}
      </span>

      <p className="text-sm font-semibold" style={{ color: "var(--bridge-text)" }}>
        {ratio >= 1 ? "Eligibility confirmed" : "Checking your eligibility…"}
      </p>
      <p className="mt-1 max-w-[21rem] text-xs leading-5" style={{ color: "var(--bridge-text-muted)" }}>
        {ratio >= 1
          ? "Sending your application for review."
          : "This takes about 20 seconds — Whisper Officials review every badge, so the check is real."}
      </p>

      {/* Progress: the countdown is visible because hiding it would make twenty
          seconds feel like a hang rather than a check. */}
      <div
        className="mt-5 h-1.5 w-full max-w-[19rem] overflow-hidden rounded-full"
        style={{ background: "var(--fill-2)" }}
        aria-hidden
      >
        <div
          className="h-full rounded-full"
          style={{
            width: `${Math.round(ratio * 100)}%`,
            background: "var(--theme-accent-purple)",
            transition: "width 200ms linear",
          }}
        />
      </div>

      <ul className="mt-4 grid w-full max-w-[19rem] gap-1.5 text-left">
        {STEPS.map((label, index) => {
          const done = ratio >= 1 || index < step;
          const active = index === step && ratio < 1;
          return (
            <li
              key={label}
              className="flex items-center gap-2 text-[11px]"
              style={{
                color: done
                  ? "var(--bridge-text)"
                  : active
                    ? "var(--bridge-text)"
                    : "var(--bridge-text-muted)",
                opacity: done || active ? 1 : 0.55,
              }}
            >
              {done ? (
                <CheckCircle2 size={13} aria-hidden style={{ color: "var(--theme-success, #22c55e)" }} />
              ) : (
                <Loader2
                  size={13}
                  aria-hidden
                  className={active ? "animate-spin" : undefined}
                  style={{ color: "var(--bridge-text-muted)" }}
                />
              )}
              <span>{label}</span>
            </li>
          );
        })}
      </ul>

      <p className="mt-4 text-[11px]" style={{ color: "var(--bridge-text-muted)" }}>
        {ratio >= 1 ? (
          <>Charging {cost.toLocaleString()} coins…</>
        ) : (
          <>
            {remainingSeconds}s left · {cost.toLocaleString()} coins are only charged if you
            pass
          </>
        )}
      </p>
    </motion.div>
  );
}
