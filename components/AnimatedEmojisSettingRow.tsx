"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Sparkles } from "lucide-react";

import { animatedEmojiController } from "@/shared/animatedEmoji";
import { isAnimatedEmojisEnabled, setAnimatedEmojisEnabled } from "@/lib/animatedEmojiPreference";
import { notoEmojiUrl } from "@/shared/notoEmoji";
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
 * An OS "reduce motion" request is honoured by the ANIMATION ITSELF: one pass,
 * three seconds, no loop, no particles, no travel. It is not a second veto on
 * the switch, and it is not a reason to default the switch off — that made the
 * feature look broken on any phone with "remove animations" turned on. Someone who reaches for this
 * switch has made a choice, and it wins — that is the only way the setting can
 * mean anything, and a "Switch that does nothing" was exactly the bug reported
 * against the animated emoji work.
 *
 * Off is now perfectly still: the row is the glyph and nothing else. (It used to
 * be handed to `EmojiPulse`, whose pop is a small wiggle, so "off" produced a
 * shake and no animation — indistinguishable from a broken feature.)
 */
export default function AnimatedEmojisSettingRow() {
  const reduced = useSafeReducedMotion();
  /* The default mirrors the store so the first client render matches the server
     render; the real value is read in a microtask, never during render, because
     `localStorage` does not exist on the server and a mismatch there is a
     hydration error. */
  const [enabled, setEnabled] = useState(true);
  /* The preview is the only way to tell "the switch is off" from "this device
     cannot reach Google's CDN" from "the build is stale" — three failures that
     look identical in a chat (a still emoji). It loads the same files the chat
     loads and says which one happened. */
  const [preview, setPreview] = useState<"idle" | "loading" | "ok" | "blocked">("idle");
  const [loaded, setLoaded] = useState(0);
  const previewEmoji = ["😭", "😂", "❤️"];

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setEnabled(isAnimatedEmojisEnabled());
    });
    return () => {
      cancelled = true;
    };
  }, []);

  function startPreview() {
    setLoaded(0);
    setPreview("loading");
    /* A second tap restarts the clips: the `?` cache-buster is not needed, the
       key below remounts them. */
  }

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
              {enabled
                ? reduced
                  ? "Plays once, then rests — your system prefers less motion"
                  : "A single-emoji message comes to life, like Google Messages"
                : "Off — a single-emoji message stays completely still"}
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

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={startPreview}
          className="rounded-full bg-white/5 px-3 py-1.5 text-[11px] font-bold theme-text-muted transition hover:bg-white/10"
        >
          Preview
        </button>
        {preview !== "idle" && (
          <span className="text-[11px] theme-text-subtle">
            {preview === "ok"
              ? "Playing — the same files the chat loads."
              : preview === "blocked"
                ? "Couldn't load Google's CDN from this device."
                : "Loading…"}
          </span>
        )}
      </div>

      {preview !== "idle" && preview !== "blocked" && (
        <div className="mt-2 flex items-center gap-2">
          {previewEmoji.map((emoji) => {
            const src = notoEmojiUrl(emoji, 256);
            if (!src) return null;
            return (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                key={`${emoji}-${preview}`}
                src={src}
                alt=""
                width={44}
                height={44}
                draggable={false}
                className="h-11 w-11 select-none"
                onLoad={() => {
                  setLoaded((count) => {
                    const next = count + 1;
                    if (next >= previewEmoji.length) setPreview("ok");
                    return next;
                  });
                }}
                onError={() => setPreview("blocked")}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
