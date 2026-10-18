"use client";

import { useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Phone, Sparkles } from "lucide-react";

import useSafeReducedMotion from "@/lib/useSafeReducedMotion";

/**
 * The one-time ceremony for the seventh mutual day.
 *
 * The streak completing is a rare, earned moment — seven consecutive days
 * where BOTH people showed up — and it is the only unlock in Whisper that
 * cannot be bought, only kept. So it gets a ceremony, not a toast:
 *
 *   - full-screen scrim, once, auto-dismissing (~4s) or on any tap;
 *   - seven day-marks filling in sequence, the seventh igniting the phone
 *     and camera marks (the things the streak bought);
 *   - reduced-motion users get the same message with fades only.
 *
 * It is rendered ONLY on the false→true realtime flip (see useCallGate):
 * nobody replays it on a revisit, and the unlock itself is permanent, so the
 * moment is genuinely once per conversation per device session.
 */
export default function ConnectionCeremony({
  show,
  peerName,
  onDismiss,
}: {
  show: boolean;
  /** Anonymous display name of the other person, when already resolved. */
  peerName: string | null;
  onDismiss: () => void;
}) {
  const reduced = useSafeReducedMotion();

  useEffect(() => {
    if (!show) return;
    const timer = setTimeout(onDismiss, 4200);
    return () => clearTimeout(timer);
  }, [show, onDismiss]);

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          role="status"
          aria-live="polite"
          aria-label="Voice calls unlocked — seven days of chatting together complete"
          className="fixed inset-0 z-[80] flex items-center justify-center px-6"
          style={{ background: "rgba(3, 6, 12, 0.82)", backdropFilter: "blur(6px)" }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={reduced ? { duration: 0 } : { duration: 0.25 }}
          onClick={onDismiss}
        >
          <div className="relative flex max-w-sm flex-col items-center text-center">
            {/* The seven days, filling once. */}
            <div className="flex items-center gap-2" aria-hidden>
              {Array.from({ length: 7 }, (_, index) => (
                <motion.span
                  key={index}
                  className="block h-2.5 w-2.5 rounded-full"
                  style={{
                    background: "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-to))",
                    boxShadow: "0 0 12px color-mix(in srgb, var(--theme-accent-to) 55%, transparent)",
                  }}
                  initial={{ scale: 0, opacity: 0.25 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={
                    reduced
                      ? { duration: 0 }
                      : { delay: 0.15 + index * 0.14, type: "spring", stiffness: 420, damping: 18 }
                  }
                />
              ))}
            </div>

            <motion.div
              className="mt-6 flex h-20 w-20 items-center justify-center rounded-full"
              style={{
                background: "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-to))",
                boxShadow: "0 0 60px color-mix(in srgb, var(--theme-accent-to) 60%, transparent)",
              }}
              initial={{ scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={
                reduced
                  ? { duration: 0 }
                  : { delay: 0.15 + 7 * 0.14, type: "spring", stiffness: 320, damping: 16 }
              }
            >
              <Sparkles size={34} color="var(--theme-accent-contrast)" aria-hidden />
            </motion.div>

            <motion.h2
              className="mt-6 text-2xl font-black tracking-tight text-white"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={reduced ? { duration: 0 } : { delay: 0.15 + 7 * 0.14 + 0.12 }}
            >
              Seven days, together
            </motion.h2>
            <motion.p
              className="mt-2 text-sm leading-relaxed text-white/75"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={reduced ? { duration: 0 } : { delay: 0.15 + 7 * 0.14 + 0.2 }}
            >
              {peerName ? `You and ${peerName} kept your streak going` : "Your streak is complete"} —
              voice calls are unlocked in this conversation.
            </motion.p>

            <motion.div
              className="mt-5 flex items-center gap-4"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={reduced ? { duration: 0 } : { delay: 0.15 + 7 * 0.14 + 0.3 }}
              aria-hidden
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white">
                <Phone size={18} />
              </span>
            </motion.div>

            <motion.button
              type="button"
              onClick={onDismiss}
              className="mt-7 rounded-full px-5 py-2.5 text-sm font-black text-white active:scale-95"
              style={{ background: "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-to))" }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={reduced ? { duration: 0 } : { delay: 0.15 + 7 * 0.14 + 0.38 }}
            >
              Say it out loud
            </motion.button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
