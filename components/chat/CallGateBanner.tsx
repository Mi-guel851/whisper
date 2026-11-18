"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import { Lock, Phone, ShieldCheck } from "lucide-react";

import type { CallGate } from "@/lib/calls/callGate";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import { spring } from "@/lib/motion";

/**
 * The 7-day gate, explained in the chat where it lives.
 *
 * Two states, one component:
 *
 *  LOCKED — a compact strip under the header: the rule ("Calls unlock after
 *  7 days of chatting"), a 7-step progress track of the REAL run (server
 *  words, not a client guess), and whether today is already banked for both
 *  sides. A day is a dot; the filled dots are the current run. It never shows
 *  7 dots filled while locked — the server's `eligible` is the truth and the
 *  dots only illustrate it.
 *
 *  UNLOCKED — nothing. An unlocked conversation needs no furniture; the call
 *  buttons in the header are the whole story. (The one-time ceremony is a
 *  separate overlay, ConnectionCeremony, not a persistent banner.)
 *
 * Honesty rules this component: no countdown that implies the run resets at
 * midnight locally (the boundary is UTC, per the server's `day_boundary`), no
 * "you're X days away" claims the client cannot know (the OTHER person has to
 * show up too), and no fake precision.
 */
export default function CallGateBanner({
  gate,
  peerName,
}: {
  gate: CallGate;
  /** Anonymous display name of the other person, when already resolved. */
  peerName: string | null;
}) {
  const reduced = useSafeReducedMotion();
  if (gate.eligible) return null;

  /* Since 2026-11-18 calls are a membership benefit. A Free account is not
     "growing a streak that will open calls" — no streak can — so the strip
     states the upgrade instead of drawing seven dots nobody can fill. The
     streak UI below is kept for an answer from a server that has not been
     migrated yet, which is the only case where it is still true. */
  if (gate.membershipCalls === false) {
    return (
      <div
        className="flex-shrink-0 border-b px-3 py-2.5 md:px-6"
        style={{
          background: "color-mix(in srgb, var(--theme-accent-purple) 7%, var(--bg-1))",
          borderColor: "color-mix(in srgb, var(--theme-accent-purple) 22%, transparent)",
        }}
        data-call-gate="membership"
      >
        <div className="mx-auto flex max-w-3xl items-center gap-2.5">
          <span
            aria-hidden
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
            style={{
              background: "color-mix(in srgb, var(--theme-accent-purple) 16%, transparent)",
              color: "var(--theme-accent-purple)",
            }}
          >
            <Phone size={13} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-bold leading-tight" style={{ color: "var(--text-1)" }}>
              Voice calls come with Premium and Gold
            </p>
            <p className="chat-meta mt-0.5 text-[11px] leading-tight">
              Your chats, messages and friendships stay exactly as they are.
            </p>
          </div>
          <Link
            href="/coins#your-membership"
            className="shrink-0 rounded-full px-3 py-1.5 text-[11px] font-bold"
            style={{
              background: "color-mix(in srgb, var(--theme-accent-purple) 16%, transparent)",
              border: "1px solid color-mix(in srgb, var(--theme-accent-purple) 30%, transparent)",
              color: "var(--theme-accent-purple)",
            }}
          >
            See plans
          </Link>
        </div>
      </div>
    );
  }

  const run = Math.min(gate.currentRun, gate.requiredDays);
  const you = peerName ? peerName : "your friend";

  return (
    <div
      className="flex-shrink-0 border-b px-3 py-2.5 md:px-6"
      style={{
        background: "color-mix(in srgb, var(--theme-accent-purple) 7%, var(--bg-1))",
        borderColor: "color-mix(in srgb, var(--theme-accent-purple) 22%, transparent)",
      }}
      data-call-gate="locked"
      data-run={run}
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-2.5">
          <span
            aria-hidden
            className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
            style={{
              background: "color-mix(in srgb, var(--theme-accent-purple) 16%, transparent)",
              color: "var(--theme-accent-purple)",
            }}
          >
            <Lock size={13} />
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-bold leading-tight" style={{ color: "var(--text-1)" }}>
              Voice calls unlock after 7 days of chatting
            </p>
            <p className="chat-meta mt-0.5 text-[11px] leading-tight">
              {run > 0
                ? `${run} of ${gate.requiredDays} mutual days together`
                : "Chat here together to start your streak"}
              {" · "}
              {gate.mutualToday
                ? "today counts for both of you ✓"
                : `today still needs ${you} to reply`}
            </p>
          </div>
        </div>

        {/* The run, as seven steps. Server-stated, never client-counted. */}
        <div className="flex shrink-0 items-center gap-1.5" aria-hidden>
          {Array.from({ length: gate.requiredDays }, (_, index) => {
            const filled = index < run;
            const isNext = index === run;
            return (
              <motion.span
                key={index}
                className="block h-1.5 rounded-full"
                style={{
                  width: index === run ? 22 : 12,
                  background: filled
                    ? "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-to))"
                    : "var(--fill-2)",
                  opacity: filled ? 1 : isNext ? 0.8 : 0.5,
                }}
                initial={false}
                animate={
                  reduced || !filled
                    ? undefined
                    : { scale: [1, 1.25, 1] }
                }
                transition={reduced ? { duration: 0 } : { duration: 0.45, ease: "easeOut" }}
              />
            );
          })}
        </div>
      </div>

      {/* What is behind the lock, in one line — the same pitch on both
          platforms, so the promise is made once and kept everywhere. */}
      <p
        className="chat-meta mx-auto mt-2 flex max-w-3xl items-center gap-1.5 text-[11px]"
        style={{ color: "var(--text-3)" }}
      >
        <Phone size={11} aria-hidden />
        <span>voice calls</span>
        <span aria-hidden>·</span>
        <ShieldCheck size={11} aria-hidden />
        <span>between the two of you only</span>
      </p>
    </div>
  );
}
