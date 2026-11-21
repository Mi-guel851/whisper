"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { isAnimatedEmojisEnabled } from "@/lib/animatedEmojiPreference";
import { fluentEmojiUrl } from "@/shared/fluentEmoji";
import { NOTO_EMOJI_PLAY_MS, emojiToNotoHex, notoEmojiUrl } from "@/shared/notoEmoji";

/**
 * `<AnimatedEmoji />` — Noto's own animated artwork, with a still glyph under it.
 *
 * WHY THE WEB GETS THE IMAGE, NOT A PLAYER
 *
 * An animated WebP inside an `<img>` is decoded by the browser, off the JS
 * thread, and composited like any other image: zero main-thread frames, zero
 * work in React. A JS player (Lottie, canvas, WAAPI on a thousand paths) would
 * be strictly worse here, and `tests/animated-emoji-benchmark.test.mjs` exists
 * because this app has already paid for that lesson once.
 *
 * WHAT IS ALWAYS TRUE
 *
 *  - The container is `size × size` from the first frame, and the still `<Text>`
 *    glyph is always rendered inside it. Whether the artwork arrives, 404s, or
 *    is refused by the preference, the layout never moves and the reader always
 *    sees the emoji that was actually sent.
 *  - Playback is *bounded* (`NOTO_EMOJI_PLAY_MS`). Noto's file loops forever; a
 *    transcript holding fifty of them would decode fifty loops. The emoji
 *    performs on arrival, then settles — exactly the RCS behaviour, at a cost
 *    the phone can afford.
 *  - A 404 is remembered for the session (`failedHexes`). The artwork set is
 *    static, so a missing file stays missing: re-requesting it on every re-mount
 *    would be a silent stream of pointless network calls.
 *  - Nothing here schedules a frame. The only timer is the one that *ends*
 *    playback, and it exists so the GPU is given the slot back.
 */

/** Hex codes that answered 404 this session. Never requested twice. */
const failedHexes = new Set<string>();

/** A tiny module-level counter, so a tap can be distinguished from an arrival. */
let playToken = 0;

type AnimatedEmojiProps = {
  /** The emoji as sent. Never normalized — the still glyph is what the user typed. */
  emoji: string;
  /** Box size in px. The container is exactly this, from the first frame. */
  size: number;
  /** Play on mount (a newly arrived message). Historical rows pass `false`. */
  autoPlay?: boolean;
  /**
   * Keep looping while mounted. Only for the reaction picker, where the emoji is
   * a control rather than a message — a transcript row must never loop.
   */
  loop?: boolean;
  /** Tap replays the arrival. On by default. */
  enableTapToReplay?: boolean;
  /** Announced to a screen reader. Omitted → decorative (`aria-hidden`). */
  label?: string;
  className?: string;
};

function AnimatedEmojiImpl({
  emoji,
  size,
  autoPlay = true,
  loop = false,
  enableTapToReplay = true,
  label,
  className = "",
}: AnimatedEmojiProps) {
  const hex = useMemo(() => emojiToNotoHex(emoji), [emoji]);
  const url = useMemo(() => notoEmojiUrl(emoji, 256), [emoji]);
  const [failed, setFailed] = useState(() => (hex ? failedHexes.has(hex) : true));
  const [playing, setPlaying] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [token, setToken] = useState(0);
  const endTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* A new emoji in the same recycled box starts over: the previous artwork must
     never be left showing under the new glyph. */
  useEffect(() => {
    setFailed(hex ? failedHexes.has(hex) : true);
    setLoaded(false);
  }, [hex]);

  const stop = useCallback(() => {
    if (endTimer.current) {
      clearTimeout(endTimer.current);
      endTimer.current = null;
    }
    setPlaying(false);
  }, []);

  const start = useCallback(() => {
    if (!url || failed || !isAnimatedEmojisEnabled()) return;
    playToken += 1;
    setToken(playToken);
    setLoaded(false);
    setPlaying(true);
    if (endTimer.current) clearTimeout(endTimer.current);
    if (!loop) {
      /* The clock that *releases* the slot — not a frame loop. */
      endTimer.current = setTimeout(() => {
        endTimer.current = null;
        setPlaying(false);
      }, NOTO_EMOJI_PLAY_MS);
    }
  }, [failed, loop, url]);

  useEffect(() => {
    if (!autoPlay) return;
    start();
    return () => {
      if (endTimer.current) {
        clearTimeout(endTimer.current);
        endTimer.current = null;
      }
    };
  }, [autoPlay, start]);

  const replay = useCallback(() => {
    if (!enableTapToReplay) return;
    stop();
    start();
  }, [enableTapToReplay, start, stop]);

  const box = { width: size, height: size };
  const showArtwork = playing && !failed && Boolean(url);
  const gloss = fluentEmojiUrl(emoji);
  /* Narrowed for the tag: `src` accepts a string or a Blob, never null. */
  const artworkSrc = url ?? "";

  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center align-middle leading-none ${className}`}
      style={box}
      onClick={enableTapToReplay && !loop ? replay : undefined}
      role={enableTapToReplay && !loop ? "button" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <span
        className="block leading-none transition-opacity duration-150"
        style={{ fontSize: size * 0.92, opacity: (showArtwork && loaded) || gloss ? 0 : 1, ...box }}
        /* The still glyph, in the box, always. */
      >
        {emoji}
      </span>
      {gloss ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img src={gloss} alt="" draggable={false} className="pointer-events-none absolute inset-0 select-none object-contain" style={box} />
      ) : null}
      {showArtwork ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          key={token}
          src={artworkSrc}
          alt=""
          width={size}
          height={size}
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => {
            if (hex) failedHexes.add(hex);
            setFailed(true);
            setPlaying(false);
          }}
          className="pointer-events-none absolute inset-0 select-none transition-opacity duration-150"
          style={{ width: size, height: size, opacity: loaded ? 1 : 0 }}
        />
      ) : null}
    </span>
  );
}

/**
 * `React.memo` with an explicit comparison: the messages list re-renders on
 * every keystroke in the composer, and an emoji whose props did not change has
 * no business being reconciled — let alone restarting its artwork.
 */
const AnimatedEmoji = memo(AnimatedEmojiImpl, (prev, next) => (
  prev.emoji === next.emoji
  && prev.size === next.size
  && prev.autoPlay === next.autoPlay
  && prev.loop === next.loop
  && prev.enableTapToReplay === next.enableTapToReplay
  && prev.label === next.label
  && prev.className === next.className
));

export default AnimatedEmoji;
