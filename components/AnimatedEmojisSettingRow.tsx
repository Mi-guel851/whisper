"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Sparkles } from "lucide-react";

import { animatedEmojiController } from "@/shared/animatedEmoji";
import { isAnimatedEmojisEnabled, setAnimatedEmojisEnabled } from "@/lib/animatedEmojiPreference";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import { spring } from "@/lib/motion";

/**
 * The Animated Emojis switch.
 *
 * On, a message that is nothing but an emoji is performed: bespoke kinematics
 * per emoji plus a short-lived SVG particle layer. Off, the same row renders the
 * static glyph and no controller, observer, scroll listener, or SVG node is ever
 * created for it — the preference removes the work, it does not hide it.
 *
 * An OS "reduce motion" request is honoured twice, which is why the switch
 * defaults to off on such a device. Nobody who asked for less motion sees any
 * unless they reach for this switch; and someone who does get the softened
 * version (one slow pulse, one particle) rather than the full burst, with the
 * faces that read badly when moved — a sob, a scream — staying still entirely.
 */
export default function AnimatedEmojisSettingRow() {
  const reduced = useSafeReducedMotion();
  /* The default mirrors the store so the first client render matches the server
     render; the real value is read in a microtask, never during render, because
     `localStorage` does not exist on the server and a mismatch there is a
     hydration error. */
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setEnabled(isAnimatedEmojisEnabled());
    });
    return () => {
      cancelled = true;
    };
  }, []);

  function toggle() {
    const next = !enabled;
    setEnabled(next);
    setAnimatedEmojisEnabled(next);
    /* Hand the gate to the engine too: turning it off mid-burst stops what is
       already running rather than leaving a few seconds of motion behind. */
    animatedEmojiController.setEnabled(next);
  }

  return (
    <div className="py-3.5 px-1">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/5 text-purple-300">
            <Sparkles size={17} />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-medium text-white">Animated Emojis</span>
            <span className="block text-[11px] theme-text-subtle">
              {reduced ? "Softer motion — your system asks for reduced motion" : "A single-emoji message comes to life"}
            </span>
          </span>
        </span>

        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Animated emojis in chats"
          onClick={toggle}
          /* `no-press` and `border-0 p-0` for the reasons spelled out on the
             Vibration switch: UA padding pushed the knob out of the track, and
             the app-wide press rule makes a pill-shaped switch look like it
             buckles. A switch that already moves needs no extra squish. */
          className={`no-press relative box-border h-6 w-11 shrink-0 rounded-full border-0 p-0 transition-colors ${
            enabled ? "bg-purple-500" : "bg-white/15"
          }`}
        >
          <motion.span
            className="absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow"
            animate={{ x: enabled ? 20 : 0 }}
            transition={reduced ? { duration: 0 } : spring.snappy}
          />
        </button>
      </div>
    </div>
  );
}
