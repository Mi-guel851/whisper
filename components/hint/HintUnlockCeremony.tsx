"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Lock, LockOpen, MapPin, ShieldCheck } from "lucide-react";
import React, { useEffect, useMemo, useRef, useState } from "react";

import {
  CEREMONY_CELEBRATE_AT_MS,
  CEREMONY_HOLD_AT_MS,
  CEREMONY_REDUCED_MS,
  CEREMONY_REVEAL_AT_MS,
  CEREMONY_TOTAL_MS,
  ceremonyMessageAt,
  ceremonyPhaseAt,
} from "@/lib/hintCeremony";

/**
 * THE PREMIUM HINT-UNLOCK CEREMONY (web).
 *
 * Six choreographed phases over ~15s: secure init, decryption, location-signal
 * tracing, final analysis, unlock + birthday-grade confetti, and the reveal.
 * The presentation is pure theatre around the REAL transaction: the caller
 * reports `backend` state, and nothing protected renders before
 * `backend === "success"` AND the clock passes CEREMONY_REVEAL_AT_MS. If the
 * server is slow, the show holds at "Finalizing secure reveal..." rather than
 * celebrating a charge that has not confirmed.
 *
 * Performance: one rAF clock, state commits only when the visible phase or
 * status line changes; every moving part is transform/opacity CSS or Framer
 * Motion; confetti is 90 pre-computed pieces on a single keyframe; the whole
 * tree unmounts (and the clock cancels) on close.
 */

export type CeremonyBackend = "pending" | "success" | "error";

const CONFETTI_COLORS = ["#8B5CF6", "#22D3EE", "#EC4899", "#FBBF24", "#4ADE80", "#F472B6", "#A78BFA"];

type Piece = { left: number; delay: number; duration: number; drift: number; size: number; color: string; round: boolean; spin: number };

function makePieces(count: number): Piece[] {
  const pieces: Piece[] = [];
  for (let i = 0; i < count; i += 1) {
    pieces.push({
      left: (i * 97) % 100,
      delay: ((i * 37) % 70) / 100,
      duration: 1.5 + ((i * 13) % 90) / 100,
      drift: (((i * 53) % 40) - 20) * 4,
      size: 6 + ((i * 7) % 8),
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      round: i % 4 === 0,
      spin: 360 + ((i * 91) % 720),
    });
  }
  return pieces;
}

export function HintUnlockCeremony({
  backend,
  error,
  reveal,
  onDone,
  onRetry,
  onClose,
}: {
  backend: CeremonyBackend;
  error?: string;
  /** The platform's existing hint reveal markup — rendered only after authorization + clock. */
  reveal: React.ReactNode;
  onDone: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const reduced = useReducedMotion();
  const [elapsed, setElapsed] = useState(0);
  const [finished, setFinished] = useState(false);
  const clock = useRef<{ raf: number; base: number; held: number } | null>(null);
  const backendRef = useRef(backend);
  backendRef.current = backend;

  /* ONE clock. Holds at CEREMONY_HOLD_AT_MS while the backend is in flight;
     resumes (rebased) the moment success lands; stops on error. */
  useEffect(() => {
    if (backend === "error") {
      if (clock.current) cancelAnimationFrame(clock.current.raf);
      clock.current = null;
      return;
    }
    const start = performance.now() - (clock.current?.held ?? 0);
    const step = (now: number) => {
      let ms = now - start;
      if (ms >= CEREMONY_HOLD_AT_MS && backendRef.current === "pending") {
        ms = CEREMONY_HOLD_AT_MS; // hold: never celebrate an unconfirmed charge
        if (clock.current) clock.current.held = ms;
      } else if (clock.current) {
        clock.current.held = ms;
      }
      setElapsed((prev) => {
        const phaseChanged = ceremonyPhaseAt(prev).id !== ceremonyPhaseAt(ms).id;
        const messageChanged = ceremonyMessageAt(prev) !== ceremonyMessageAt(ms);
        return phaseChanged || messageChanged || Math.abs(prev - ms) > 250 ? ms : prev;
      });
      if (ms >= CEREMONY_TOTAL_MS) {
        setFinished(true);
        return;
      }
      if (clock.current) clock.current.raf = requestAnimationFrame(step);
    };
    clock.current = { raf: requestAnimationFrame(step), base: start, held: clock.current?.held ?? 0 };
    return () => {
      if (clock.current) cancelAnimationFrame(clock.current.raf);
    };
  }, [backend]);

  useEffect(() => () => {
    if (clock.current) cancelAnimationFrame(clock.current.raf);
  }, []);

  const pieces = useMemo(() => makePieces(90), []);
  const phase = ceremonyPhaseAt(elapsed).id;
  /* Reduced motion: a calm, short wait on the backend, then the reveal - no
     confetti, no radar, no 15-second clock. */
  const celebrating = !reduced && backend === "success" && elapsed >= CEREMONY_CELEBRATE_AT_MS;
  const revealing = backend === "success" && (reduced ? true : elapsed >= CEREMONY_REVEAL_AT_MS);
  const message = reduced
    ? backend === "success"
      ? "Hint successfully unlocked!"
      : "Preparing your hint..."
    : backend === "success" && elapsed >= CEREMONY_CELEBRATE_AT_MS
      ? "Hint successfully unlocked!"
      : ceremonyMessageAt(elapsed);
  const progress = Math.min(100, (elapsed / CEREMONY_TOTAL_MS) * 100);

  return (
    <AnimatePresence>
      <motion.div
        className="fixed inset-0 z-[90] flex items-center justify-center overflow-hidden"
        style={{
          background:
            "radial-gradient(120% 90% at 50% 10%, color-mix(in srgb, var(--theme-accent-purple) 18%, var(--theme-bg)) 0%, var(--theme-bg) 55%, color-mix(in srgb, var(--theme-text) 10%, var(--theme-bg)) 100%)",
        }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: reduced ? 0.15 : 0.45 }}
        role="dialog"
        aria-modal="true"
        aria-label="Unlocking your hint"
      >
        <style>{HC_KEYFRAMES}</style>

        {/* concentric rings + scanning line + particles: the atmospheric base */}
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          {[0, 1, 2].map((ring) => (
            <div
              key={ring}
              className="absolute left-1/2 top-1/2 rounded-full border"
              style={{
                width: 180 + ring * 90,
                height: 180 + ring * 90,
                marginLeft: -(180 + ring * 90) / 2,
                marginTop: -(180 + ring * 90) / 2,
                borderColor: ring === 1 ? "rgba(34,211,238,0.22)" : "rgba(139,92,246,0.25)",
                animation: reduced ? undefined : `hc-pulse ${2.4 + ring * 0.6}s ease-in-out infinite`,
              }}
            />
          ))}
          {!reduced && <div className="hc-scanline" aria-hidden />}
          {!reduced &&
            [0, 1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className="hc-mote"
                style={{
                  left: `${12 + i * 15}%`,
                  top: `${20 + ((i * 23) % 55)}%`,
                  animationDelay: `${i * 0.7}s`,
                  background: i % 2 ? "#22D3EE" : "#8B5CF6",
                }}
                aria-hidden
              />
            ))}
        </div>

        {/* phase 3: radar sweep + tracing paths + converging particles */}
        {(phase === "trace" || phase === "analyze") && !reduced && (
          <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" aria-hidden>
            <div className="hc-radar" style={{ width: 260, height: 260 }} />
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="hc-tracer" style={{ animationDelay: `${i * 0.55}s`, ["--rot" as string]: `${i * 90}deg` }} />
            ))}
            <MapPin size={22} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" color="#22D3EE" />
          </div>
        )}

        {/* confetti: birthday-grade, screen-wide, one keyframe */}
        {celebrating && !reduced && (
          <div className="pointer-events-none absolute inset-0" aria-hidden>
            <div className="hc-burst" />
            {pieces.map((p, i) => (
              <span
                key={i}
                className="hc-confetti"
                style={{
                  left: `${p.left}%`,
                  width: p.size,
                  height: p.round ? p.size : p.size * 0.45,
                  background: p.color,
                  borderRadius: p.round ? "50%" : 2,
                  animationDelay: `${p.delay}s`,
                  animationDuration: `${p.duration}s`,
                  ["--drift" as string]: `${p.drift}px`,
                  ["--spin" as string]: `${p.spin}deg`,
                }}
              />
            ))}
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <span key={`s${i}`} className="hc-spark" style={{ ["--rot" as string]: `${i * 45}deg`, animationDelay: `${i * 0.05}s` }} aria-hidden>
                ✦
              </span>
            ))}
          </div>
        )}

        {/* centre stage */}
        <div className="relative z-10 flex w-full max-w-md flex-col items-center gap-5 px-6 text-center">
          {backend === "error" ? (
            <motion.div initial={{ scale: 0.92, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="flex flex-col items-center gap-4">
              <ShieldCheck size={44} color="#EF4444" />
              <p className="text-base font-bold" style={{ color: "var(--theme-text)" }}>The unlock didn&apos;t complete</p>
              <p className="text-sm" style={{ color: "var(--theme-text-secondary)" }}>{error || "Something interrupted the secure connection."}</p>
              <p className="text-xs" style={{ color: "color-mix(in srgb, var(--theme-text-secondary) 80%, transparent)" }}>No hint was revealed. If coins were spent, the unlock is already yours — retry loads it without a second charge.</p>
              <div className="flex gap-3">
                <button type="button" onClick={onRetry} className="rounded-xl bg-[#8B5CF6] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#7C4DEB]">
                  Try again
                </button>
                <button type="button" onClick={onClose} className="rounded-xl border px-5 py-2.5 text-sm font-bold transition hover:opacity-80" style={{ borderColor: "var(--theme-border)", color: "var(--theme-text-secondary)" }}>
                  Close
                </button>
              </div>
            </motion.div>
          ) : revealing ? (
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 14 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              transition={{ type: "spring", stiffness: 180, damping: 20 }}
              className="hc-reveal-glow w-full rounded-2xl p-1"
            >
              <div className="w-full">{reveal}</div>
              <button type="button" onClick={onDone} className="mt-4 w-full rounded-xl bg-[#8B5CF6] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#7C4DEB]">
                Continue
              </button>
            </motion.div>
          ) : (
            <>
              <motion.div
                key={celebrating ? "open" : "locked"}
                initial={{ scale: 0.8, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ type: "spring", stiffness: 220, damping: 18 }}
                className="relative flex h-24 w-24 items-center justify-center rounded-full"
                style={{ background: "rgba(139,92,246,0.16)", boxShadow: celebrating ? "0 0 60px rgba(139,92,246,0.55)" : "0 0 34px rgba(34,211,238,0.25)" }}
              >
                {celebrating ? <LockOpen size={38} color="#FBBF24" /> : <Lock size={34} color="#22D3EE" className={reduced ? undefined : "hc-lockpulse"} />}
              </motion.div>
              <p className="min-h-[22px] text-sm font-semibold tracking-wide" style={{ color: "color-mix(in srgb, var(--theme-text) 86%, transparent)" }} aria-live="polite">
                {message}
              </p>
              <div className="h-1 w-56 overflow-hidden rounded-full" style={{ background: "color-mix(in srgb, var(--theme-text) 12%, transparent)" }}>
                <div className="h-full rounded-full" style={{ width: `${progress}%`, background: "linear-gradient(90deg,#22D3EE,#8B5CF6,#EC4899)", transition: "width 240ms linear" }} />
              </div>
            </>
          )}
        </div>

        {finished && revealing ? (
          <button type="button" onClick={onDone} className="absolute bottom-8 rounded-xl border px-4 py-2 text-xs font-bold hover:opacity-80" style={{ borderColor: "var(--theme-border)", color: "var(--theme-text-secondary)" }}>
            Back to Whisper
          </button>
        ) : null}
      </motion.div>
    </AnimatePresence>
  );
}

const HC_KEYFRAMES = `
@keyframes hc-pulse { 0%,100% { opacity:.35; transform:scale(1);} 50% { opacity:.8; transform:scale(1.04);} }
@keyframes hc-scan { 0% { transform:translateY(-46vh);} 100% { transform:translateY(46vh);} }
.hc-scanline { position:absolute; left:0; right:0; top:50%; height:2px; background:linear-gradient(90deg,transparent,rgba(34,211,238,.5),transparent); animation:hc-scan 3.2s linear infinite; }
@keyframes hc-mote { 0%,100% { opacity:.15; transform:translateY(0);} 50% { opacity:.6; transform:translateY(-14px);} }
.hc-mote { position:absolute; width:3px; height:3px; border-radius:50%; animation:hc-mote 3.4s ease-in-out infinite; }
@keyframes hc-radar-spin { to { transform:rotate(360deg);} }
.hc-radar { border-radius:50%; border:1px solid rgba(34,211,238,.25); background:conic-gradient(from 0deg, rgba(34,211,238,0) 0deg, rgba(34,211,238,.35) 40deg, rgba(34,211,238,0) 70deg); animation:hc-radar-spin 2.4s linear infinite; }
@keyframes hc-trace { 0% { opacity:0; transform:rotate(var(--rot,0deg)) translateX(120px);} 30% { opacity:.9;} 100% { opacity:0; transform:rotate(var(--rot,0deg)) translateX(8px);} }
.hc-tracer { position:absolute; left:50%; top:50%; width:46px; height:2px; margin-left:-23px; background:linear-gradient(90deg,transparent,#22D3EE); animation:hc-trace 2.2s ease-in infinite; }
@keyframes hc-fall { 0% { transform:translate3d(0,-12vh,0) rotate(0deg); opacity:0;} 8% { opacity:1;} 100% { transform:translate3d(var(--drift,0px),112vh,0) rotate(var(--spin,540deg)); opacity:.9;} }
.hc-confetti { position:absolute; top:0; animation:hc-fall linear forwards; }
@keyframes hc-burst-k { 0% { transform:scale(.2); opacity:.9;} 100% { transform:scale(3.4); opacity:0;} }
.hc-burst { position:absolute; left:50%; top:50%; width:180px; height:180px; margin:-90px; border-radius:50%; background:radial-gradient(circle, rgba(251,191,36,.5), rgba(139,92,246,.28) 45%, transparent 70%); animation:hc-burst-k 1.1s ease-out forwards; }
@keyframes hc-spark-k { 0% { transform:rotate(var(--rot,0deg)) translateY(-10px) scale(.4); opacity:0;} 25% { opacity:1;} 100% { transform:rotate(var(--rot,0deg)) translateY(-46vh) scale(1.1); opacity:0;} }
.hc-spark { position:absolute; left:50%; top:50%; color:#FBBF24; font-size:14px; animation:hc-spark-k 1.6s ease-out forwards; }
@keyframes hc-lock { 0%,100% { transform:scale(1);} 50% { transform:scale(1.06);} }
.hc-lockpulse { animation:hc-lock 1.6s ease-in-out infinite; }
.hc-reveal-glow { box-shadow:0 0 46px rgba(139,92,246,.4), 0 0 12px rgba(34,211,238,.25); background:color-mix(in srgb, var(--theme-text) 5%, transparent); }
@media (prefers-reduced-motion: reduce) { .hc-confetti, .hc-radar, .hc-scanline, .hc-mote, .hc-tracer, .hc-spark { animation:none !important; opacity:.4; } }
`;
