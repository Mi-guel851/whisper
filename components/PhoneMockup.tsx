"use client";
import { SPRING_VARIANTS } from "@/lib/springs";


import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Camera, ChevronLeft, Image as ImageIcon, Mic, MoreVertical, Phone, Play } from "lucide-react";
import { spring, tween } from "@/lib/motion";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";

/**
 * The landing hero's device: a real iPhone running the Whisper chat.
 *
 * HOW IT IS BUILT
 *
 * Two layers, aligned to the pixel:
 *
 *   1. `public/assets/phone-frame.png` — a photorealistic device plate with a
 *      transparent screen aperture: titanium rails, antenna lines, the
 *      action/volume/power buttons, the Dynamic Island and its camera, and
 *      the glass bezel. The plate is cropped to the device itself, and the
 *      screen opening sits at a measured inset inside it (see SCREEN below).
 *
 *   2. A live DOM conversation, clipped to that aperture and stacked
 *      *underneath* the plate — so the hardware's bezel, island and rails are
 *      drawn over the interface exactly as they would be over a real screen.
 *
 * The earlier version drew the phone in CSS. It was a rounded rectangle with
 * a gradient rim: the wrong silhouette (0.66 against the hardware's 0.49),
 * loose status-bar characters, no island, no buttons, and a chat UI without
 * receipts, a day divider or a scroll model. A photograph is the honest way to
 * get an object this recognizable right; the interface on top of it is still
 * the real product, which is what the drawing could never be.
 *
 * WHY THE CONVERSATION IS LIVE
 *
 * The four beats are the feature list — text, reaction, photo, voice note —
 * and the loop is what makes them legible in a glance. Older messages scroll
 * up out of the aperture and dissolve under the header, so the thread reads as
 * a conversation in progress rather than a screenshot.
 *
 * All the furniture — header, presence, call control, day divider, in-bubble
 * timestamps, delivery ticks, composer — matches the real chat page, because
 * the hero's job is to show a visitor the product.
 */

type Beat =
  | { kind: "in" | "out"; text: string; time: string; reaction?: string }
  | { kind: "out-photo"; time: string }
  | { kind: "in-voice"; time: string; length: string };

const SCRIPT: readonly Beat[] = [
  { kind: "in", text: "Hey… I have something to tell you.", time: "21:41" },
  {
    kind: "in",
    text: "I don't know you personally, but you're one of the nicest people I've met.",
    time: "21:43",
    reaction: "❤️",
  },
  { kind: "out", text: "You deserved to hear that.", time: "21:44", reaction: "❤️" },
  { kind: "out-photo", time: "21:45" },
  { kind: "in-voice", time: "21:46", length: "0:12" },
];

/** Milliseconds the typing indicator holds before each beat lands. */
const TYPING_MS = 1150;
/** Milliseconds a beat is left on screen before the next one starts typing. */
const READ_MS = 1250;
/** Milliseconds the finished thread rests before it clears and replays. */
const RESET_MS = 3400;

/**
 * The screen aperture inside the plate, measured from the source photograph
 * (the magenta key region) and expressed as a percentage of the plate
 * (740 x 1500). Everything the interface positions — the status bar, the
 * header, the composer — is placed relative to this box, so the alignment
 * holds at any width the hero asks for.
 */
const SCREEN = { left: "4.955%", top: "2%", width: "90.09%", height: "95.889%" };

const BUBBLE_IN = "rgba(255, 255, 255, 0.09)";
/* The device's own outgoing bubble rides the global brand ramp, so the phone
   in the hero shows the same cyan → blue → purple a real Whisper message does
   after the visitor installs the app. */
const BUBBLE_OUT =
  "linear-gradient(135deg, rgba(34, 211, 238, 0.95), rgba(59, 130, 246, 0.9) 55%, rgba(168, 85, 247, 0.85))";

/* -------------------------------------------------------------------------- */

/** The heart/eyes chip that overlaps a bubble's lower edge. */
function Reaction({ emoji }: { emoji: string }) {
  return (
    <motion.span
      className="phone-chip-reaction"
      initial={{ scale: 0 }}
      animate={{ scale: 1 }}
      transition={{ ...spring.bouncy, delay: 0.35 }}
    >
      {emoji}
    </motion.span>
  );
}

/** Double tick for an outgoing message: delivered, not (yet) read. */
function Ticks() {
  return (
    <svg width="13" height="9" viewBox="0 0 18 11" fill="none" aria-hidden className="shrink-0">
      <path
        d="M1 5.5L5 9.5L13 1.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M5 5.5L9 9.5L17 1.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.7"
      />
    </svg>
  );
}

/** Static waveform for the voice note. Same two-sine envelope as `MiniViz`. */
function VoiceBars() {
  return (
    <div className="flex h-[1.5em] flex-1 items-center gap-[0.17em]">
      {Array.from({ length: 24 }, (_, index) => (
        <span
          key={index}
          className="w-[0.17em] shrink-0 rounded-full"
          style={{
            height: `${20 + Math.abs(Math.sin(index * 0.62) * Math.cos(index * 0.27)) * 80}%`,
            background: index < 8 ? "#c4b5fd" : "rgba(255, 255, 255, 0.32)",
          }}
        />
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

export default function PhoneMockup({
  widthClassName = "w-[min(64vw,268px)] sm:w-[300px]",
  className = "",
}: {
  /** Outer frame width. The hero asks for a bigger phone than the default. */
  widthClassName?: string;
  className?: string;
}) {
  const [shown, setShown] = useState(0);
  const [typing, setTyping] = useState(false);
  /* Bumped every time the thread resets: each loop earns one glass shine.
     The key remounts the sweep so the x animation replays from the left. */
  const [sweep, setSweep] = useState(0);
  const reduced = useSafeReducedMotion();

  // Held in a ref rather than state: the timeline reschedules itself, and
  // storing pending handles in state would re-render on every schedule.
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    const pending = timers.current;

    function schedule(fn: () => void, delay: number) {
      pending.push(setTimeout(fn, delay));
    }

    let index = 0;

    function advance() {
      if (index >= SCRIPT.length) {
        schedule(() => {
          setShown(0);
          index = 0;
          setSweep((run) => run + 1);
          advance();
        }, RESET_MS);
        return;
      }

      setTyping(true);
      schedule(() => {
        setTyping(false);
        index += 1;
        setShown(index);
        schedule(advance, READ_MS);
      }, TYPING_MS);
    }

    advance();

    return () => {
      pending.forEach(clearTimeout);
      pending.length = 0;
    };
  }, []);

  const visible = SCRIPT.slice(0, shown);
  const lastOutgoing = [...visible].reverse().find((beat) => beat.kind !== "in");

  return (
    <div
      className={`phone-plate ${widthClassName} ${className}`}
      role="img"
      aria-label="A Whisper conversation on a phone: anonymous messages, photos, voice notes and reactions"
    >
      {/* The live screen. Clipped to the aperture and painted first, so the
          plate below draws the hardware over it. */}
      <div className="phone-plate-screen" style={SCREEN}>
        <div className="phone-app">
          {/* Status bar. The clock sits where iOS puts it; the glyph cluster
              is on the right, clear of the island. */}
          <div className="phone-app-statusbar">
            <span>9:41</span>
            <span className="phone-app-signal" aria-hidden>
              <i style={{ height: "4px" }} />
              <i style={{ height: "6px" }} />
              <i style={{ height: "8px" }} />
              <i style={{ height: "10px" }} />
            </span>
          </div>

          {/* Conversation header. */}
          <div className="phone-app-head">
            <ChevronLeft size={16} aria-hidden style={{ color: "#79b8ff" }} />
            <span className="phone-app-avatar" aria-hidden>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="#ffffff">
                <path d="M12 2.4a5.6 5.6 0 0 0-5.6 5.6v4.2c0 1-.35 1.95-.98 2.7L4 16.6c-.5.6-.07 1.5.7 1.5h14.6c.77 0 1.2-.9.7-1.5l-1.42-1.7a4.16 4.16 0 0 1-.98-2.7V8a5.6 5.6 0 0 0-5.6-5.6Z" />
                <path d="M9.4 19.6a2.7 2.7 0 0 0 5.2 0H9.4Z" />
              </svg>
            </span>
            <div className="min-w-0 flex-1">
              <p className="phone-app-name truncate">Anonymous</p>
              <p className="phone-app-presence">
                <span className="phone-app-dot" aria-hidden />
                {typing ? "typing…" : "online"}
              </p>
            </div>
            <Phone size={14} aria-hidden style={{ color: "#79b8ff" }} />
            <MoreVertical size={14} aria-hidden style={{ color: "rgba(255,255,255,0.38)" }} />
          </div>

          {/* Thread. Bottom-anchored and clipped: messages stack from the
              composer upward and older ones dissolve under the header. */}
          <div className="phone-app-thread">
            <AnimatePresence initial={false}>
              {visible.length > 0 && (
                <motion.p
                  key="day"
                  layout
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, transition: tween.fast }}
                  className="phone-app-day"
                >
                  Today
                </motion.p>
              )}

              {visible.map((beat, index) => {
                const mine = beat.kind !== "in";

                return (
                  <motion.div
                    key={index}
                    layout
                    initial={reduced ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.95 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, transition: tween.fast }}
                    transition={spring.smooth}
                    className={`phone-app-row ${mine ? "is-mine" : "is-theirs"}`}
                  >
                    {beat.kind === "out-photo" ? (
                      <div className="phone-app-photo">
                        {/* A rendered scene, not a stock photo: no asset to
                            ship, and it retints with the accent tokens. */}
                        <div
                          className="h-[8em] w-[12.5em]"
                          style={{
                            background:
                              "linear-gradient(180deg, #4c1d95 0%, #7e22ce 38%, #db2777 62%, #1e1b4b 100%)",
                          }}
                        >
                          <div
                            className="h-full w-full"
                            style={{
                              background:
                                "radial-gradient(circle at 68% 62%, rgba(255, 214, 170, 0.85), transparent 26%), radial-gradient(ellipse at 50% 108%, rgba(10, 8, 30, 0.9), transparent 60%)",
                            }}
                          />
                        </div>
                        <span className="phone-app-photo-time">{beat.time}</span>
                      </div>
                    ) : beat.kind === "in-voice" ? (
                      <div
                        className="phone-app-bubble is-in flex w-[14.6em] items-center gap-2.5"
                        style={{ paddingTop: "0.75em", paddingBottom: "0.75em" }}
                      >
                        <span className="phone-app-play">
                          <Play size={9} fill="#ffffff" style={{ color: "#ffffff" }} />
                        </span>
                        <VoiceBars />
                        <span className="phone-app-voicelen">{beat.length}</span>
                      </div>
                    ) : (
                      <div
                        className={`phone-app-bubble ${mine ? "is-out" : "is-in"}`}
                        style={{ background: mine ? BUBBLE_OUT : BUBBLE_IN }}
                      >
                        <span>{beat.text}</span>
                        <span className="phone-app-meta">
                          {beat.time}
                          {mine && <Ticks />}
                        </span>
                      </div>
                    )}

                    {"reaction" in beat && beat.reaction && (
                      <Reaction emoji={beat.reaction} />
                    )}
                  </motion.div>
                );
              })}

              {typing && (
                <motion.div
                  key="typing"
                  layout
                  initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.9, transition: tween.fast }}
                  transition={spring.snappy}
                  className="phone-app-bubble is-in flex w-fit items-center gap-1 is-theirs"
                  style={{ paddingTop: "0.9em", paddingBottom: "0.9em" }}
                >
                  {[0, 1, 2].map((dot) => (
                    <motion.span
                      key={dot}
                      className="phone-app-typingdot"
                      animate={reduced ? undefined : { y: [0, -3.5, 0], opacity: [0.45, 1, 0.45] }}
                      transition={{
                        duration: 0.9,
                        repeat: Infinity,
                        ease: "easeInOut",
                        delay: dot * 0.13,
                      }}
                    />
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Delivery state under the last message the viewer sent. Fixed
              height whether or not anything is in it, so the thread never
              shifts by a line. */}
          <div className="phone-app-receipt">
            {lastOutgoing && (
              <span>
                Delivered <Ticks />
              </span>
            )}
          </div>

          {/* Composer. */}
          <div className="phone-app-composer">
            <div className="phone-app-field">
              <Camera size={14} aria-hidden />
              <span className="truncate">Message</span>
              <ImageIcon size={14} aria-hidden />
            </div>
            <span className="phone-app-mic">
              <Mic size={14} aria-hidden />
            </span>
          </div>
        </div>

        {/* Home indicator. Two pixels of detail that make the glass read as a
            running device rather than a picture of one. */}
        <span className="phone-app-home" aria-hidden />

        {/* The timed shine, once per loop. Skipped under reduced motion —
            the drift is already gone there, and a sweep without it would be
            movement for its own sake. */}
        {!reduced && sweep > 0 && (
          <motion.span
            key={sweep}
            aria-hidden
            className="phone-shine"
            initial={{ x: "-60%" }}
            animate={{ x: "60%" }}
            transition={{ ...SPRING_VARIANTS.gentle }}
          />
        )}
      </div>

      {/* The device itself, over the screen it is framing. `alt=""` with an
          aria-label on the wrapper: the conversation is the accessible
          content, the photograph is the case it lives in. */}
      {/* eslint-disable-next-line @next/next/no-img-element -- a fixed-size
          photographic plate with a transparent aperture: next/image would
          re-encode it, and its optimisation adds nothing at a known size. */}
      <img
        src="/assets/phone-frame.png"
        alt=""
        width={740}
        height={1500}
        className="phone-plate-hardware"
        draggable={false}
      />
    </div>
  );
}
