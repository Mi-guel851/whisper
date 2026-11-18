"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  analyzeAnimatedEmoji,
  animatedEmojiController,
  particleTrajectory,
  resolveAnimatedEmojiPlayback,
  type EmojiEffectSpec,
  type EmojiKeyframe,
} from "@/shared/animatedEmoji";
import { isAnimatedEmojisEnabled } from "@/lib/animatedEmojiPreference";
import { NOTO_EMOJI_PLAY_MS, emojiOnlyRuns, notoEmojiUrl } from "@/shared/notoEmoji";

/* ------------------------------------------------------------------------ */
/* Shared viewport + scroll-velocity infrastructure (one observer, one        */
/* scroll listener, for every mounted animated emoji row).                    */
/* ------------------------------------------------------------------------ */

/**
 * One observer, and a SET of subscribers per element.
 *
 * It used to be a single callback per element, which was invisible while only
 * the bespoke engine watched a row. The moment a second feature (the Noto
 * artwork) also needed to know when the row came into view, the second `watch()`
 * silently replaced the first callback: `seen` never flipped, the clip never
 * mounted, and the row performed the bespoke wobble forever. The regression was
 * perfectly silent — no error, no missing element, just the wrong animation.
 */
const watches = new Map<Element, Set<(visible: boolean, ratio: number) => void>>();
let observer: IntersectionObserver | null = null;

function watch(element: Element, callback: (visible: boolean, ratio: number) => void) {
  if (typeof IntersectionObserver === "undefined") return () => {};
  if (!observer) {
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const subscribers = watches.get(entry.target);
          if (!subscribers) continue;
          for (const subscriber of subscribers) subscriber(entry.isIntersecting, entry.intersectionRatio);
        }
      },
      { threshold: [0, 0.5, 1] },
    );
  }
  let subscribers = watches.get(element);
  if (!subscribers) {
    subscribers = new Set();
    watches.set(element, subscribers);
  }
  subscribers.add(callback);
  observer.observe(element);
  return () => {
    const current = watches.get(element);
    current?.delete(callback);
    if (current && current.size > 0) return;
    watches.delete(element);
    observer?.unobserve(element);
    if (!watches.size) {
      observer?.disconnect();
      observer = null;
    }
  };
}

let scrollListeners = 0;
let lastScrollY = 0;
let lastScrollAt = 0;
let settleTimer: ReturnType<typeof setTimeout> | null = null;

function trackScrollVelocity(): () => void {
  if (typeof window === "undefined") return () => {};
  scrollListeners++;
  if (scrollListeners === 1) {
    lastScrollY = window.scrollY;
    lastScrollAt = performance.now();
    window.addEventListener("scroll", onScroll, { passive: true });
  }
  return () => {
    scrollListeners--;
    if (scrollListeners === 0) {
      window.removeEventListener("scroll", onScroll);
      if (settleTimer) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
    }
  };
}

/** Fast scrolling suppresses new plays; settling releases whatever queued up. */
function onScroll() {
  const now = performance.now();
  const dy = Math.abs(window.scrollY - lastScrollY);
  const dt = Math.max(1, now - lastScrollAt);
  animatedEmojiController.setScrollVelocity(dy / dt);
  lastScrollY = window.scrollY;
  lastScrollAt = now;
  if (settleTimer) clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    settleTimer = null;
    animatedEmojiController.notifySettled();
  }, 140);
}

/* ------------------------------------------------------------------------ */
/* Original Whisper-authored SVG particle shapes (no external assets, no      */
/* Lottie/Rive). Elements are created only while an animation is active.      */
/* ------------------------------------------------------------------------ */

const SVG_NS = "http://www.w3.org/2000/svg";

function particleShape(kind: EmojiEffectSpec["kind"], size: number, color: string): SVGGElement {
  const el = document.createElementNS(SVG_NS, "g");
  const s = size;
  const add = (tag: string, attrs: Record<string, string | number>) => {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    el.appendChild(node);
  };
  switch (kind) {
    case "tear":
    case "sweat":
      add("path", { d: `M0 ${-s} C ${s * 0.7} ${-s * 0.2} ${s * 0.7} ${s * 0.6} 0 ${s} C ${-s * 0.7} ${s * 0.6} ${-s * 0.7} ${-s * 0.2} 0 ${-s} Z`, fill: color });
      break;
    case "drop":
      add("path", { d: `M0 ${-s} C ${s * 0.6} ${-s * 0.1} ${s * 0.6} ${s * 0.5} 0 ${s} C ${-s * 0.6} ${s * 0.5} ${-s * 0.6} ${-s * 0.1} 0 ${-s} Z`, fill: color });
      break;
    case "heart":
      add("path", { d: `M0 ${s * 0.8} C ${-s * 1.4} ${-s * 0.1} ${-s * 0.6} ${-s * 1.1} 0 ${-s * 0.4} C ${s * 0.6} ${-s * 1.1} ${s * 1.4} ${-s * 0.1} 0 ${s * 0.8} Z`, fill: color });
      break;
    case "spark":
    case "star":
      add("path", { d: `M0 ${-s} L ${s * 0.25} ${-s * 0.25} L ${s} 0 L ${s * 0.25} ${s * 0.25} L 0 ${s} L ${-s * 0.25} ${s * 0.25} L ${-s} 0 L ${-s * 0.25} ${-s * 0.25} Z`, fill: color });
      break;
    case "confetti":
      add("rect", { x: -s / 2, y: -s / 4, width: s, height: s / 2, rx: 1, fill: color });
      break;
    case "ring":
    case "halo":
      add("circle", { cx: 0, cy: 0, r: s, fill: "none", stroke: color, "stroke-width": 2 });
      break;
    case "steam":
    case "wisp":
      add("ellipse", { cx: 0, cy: 0, rx: s * 0.6, ry: s, fill: color, opacity: 0.75 });
      break;
    case "z":
      /* Same stroked "Z" as the native layer: geometry, not a measured font. */
      add("path", { d: `M${-s * 0.6} ${-s * 0.7} L ${s * 0.6} ${-s * 0.7} L ${-s * 0.6} ${s * 0.7} L ${s * 0.6} ${s * 0.7}`, fill: "none", stroke: color, "stroke-width": s * 0.3, "stroke-linecap": "round", "stroke-linejoin": "round" });
      break;
    case "clap":
    case "wave":
    case "line":
      add("line", { x1: -s, y1: 0, x2: s, y2: 0, stroke: color, "stroke-width": 2, "stroke-linecap": "round" });
      break;
    case "bubble":
      add("circle", { cx: 0, cy: 0, r: s * 0.7, fill: "none", stroke: color, "stroke-width": 1.5 });
      break;
    case "crown":
      add("path", { d: `M${-s} ${s * 0.6} L${-s} ${-s * 0.4} L${-s * 0.4} ${s * 0.1} L0 ${-s * 0.7} L${s * 0.4} ${s * 0.1} L${s} ${-s * 0.4} L${s} ${s * 0.6} Z`, fill: color });
      break;
    case "ember":
      add("circle", { cx: 0, cy: 0, r: s * 0.55, fill: color });
      break;
    case "glow":
      add("circle", { cx: 0, cy: 0, r: s, fill: color, opacity: 0.35 });
      break;
    default:
      add("circle", { cx: 0, cy: 0, r: s * 0.5, fill: color });
  }
  return el;
}

function particleFrames(spec: EmojiEffectSpec, index: number, count: number) {
  const { midX, midY, endX, endY, spinDeg } = particleTrajectory(spec, index, count);
  /* transform + opacity only: the browser keeps these on the compositor. */
  return [
    { transform: "translate(0px, 0px) rotate(0deg) scale(0.4)", opacity: "0" },
    { transform: `translate(${midX}px, ${midY}px) rotate(${spinDeg * 0.5}deg) scale(1)`, opacity: "1", offset: 0.25 },
    { transform: `translate(${endX}px, ${endY}px) rotate(${spinDeg}deg) scale(0.7)`, opacity: "0", offset: 1 },
  ];
}

function glyphFrames(keyframes: EmojiKeyframe[]) {
  return keyframes.map((frame) => ({
    transform: `translate(${frame.x}px, ${frame.y}px) rotate(${frame.rotate}deg) scale(${frame.scaleX}, ${frame.scaleY})`,
    offset: frame.offset,
  }));
}

/* ------------------------------------------------------------------------ */
/* Component                                                                  */
/* ------------------------------------------------------------------------ */

/** The OS request, live: a change while the chat is open re-resolves every
 * animated row instead of leaving it on the curve it mounted with. */
function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(
    () => typeof window !== "undefined" && typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduced(query.matches);
    query.addEventListener?.("change", onChange);
    return () => query.removeEventListener?.("change", onChange);
  }, []);
  return reduced;
}

export default function AnimatedEmojiMessage({
  text,
  messageKey,
  className = "",
}: {
  text: string;
  /** Stable identity for the controller: the server id when the row has one,
   * otherwise the client id it was created with. In-memory only — never
   * persisted, never sent, never part of the message. */
  messageKey: string;
  className?: string;
}) {
  const stageRef = useRef<HTMLSpanElement>(null);
  const glyphRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const layerRef = useRef<SVGSVGElement | null>(null);
  const analysis = useMemo(() => analyzeAnimatedEmoji(text), [text]);
  const reducedMotion = usePrefersReducedMotion();
  const spec = analysis.spec;
  const playback = useMemo(
    () => (spec ? resolveAnimatedEmojiPlayback(spec, reducedMotion) : null),
    [spec, reducedMotion],
  );
  /* The preference removes work rather than hiding it: off, no controller
   * registration, no observer, no scroll listener, no SVG node is created. */
  const playable = isAnimatedEmojisEnabled() && analysis.kind !== "static" && playback?.plays === true;

  /* THE ARTWORK LAYER — AND WHY IT NOW OWNS THE ANIMATION.
   *
   * The first attempt drew Noto's animated WebP *on top of* the bespoke glyph
   * and let the bespoke engine keep running underneath. Two things were wrong
   * with that, and both were visible: the artwork was only mounted when the
   * bespoke controller said `plays` (its budget is three concurrent rows with a
   * 12-second cooldown, and it has no spec at all for most emoji), and when it
   * did mount, a ±1.5px / ±2° wobble was playing *behind* a 2.6-second clip.
   * What the user saw, in their words: "they just shake subtly".
   *
   * So the artwork decides. Any emoji-only message renders Noto's own clip —
   * 😭 cries, 😂 laughs, 🥹 wells up — because Google drew those, not us. The
   * bespoke engine is kept as the offline fallback and remains fully pinned by
   * tests/animated-emoji-*.test.*; it just stops being the thing on screen when
   * the artwork has loaded.
   */
  const runs = useMemo(() => emojiOnlyRuns(text), [text]);
  /* THE PREFERENCE IS THE ONLY GATE.
     It already resolves "the OS asked for less motion" into its default, so
     asking the media query again here was a second veto: a person who turned
     Animated Emojis ON — the switch that exists for exactly this — still got no
     clip, only the engine's softened pulse. One source of truth: on, it plays. */
  const artworkWanted =
    isAnimatedEmojisEnabled() && runs.length > 0 && runs.some((glyph) => notoEmojiUrl(glyph, 512));
  const artworkUrls = useMemo(
    () => (artworkWanted ? runs.map((glyph) => notoEmojiUrl(glyph, 512)) : []),
    [artworkWanted, runs],
  );
  const [artworkPlaying, setArtworkPlaying] = useState(false);
  /** The row has been on screen at least once — a clip that plays to an empty
      viewport is spent before anyone sees it (a transcript opens mid-history). */
  const [seen, setSeen] = useState(false);
  /** Glyph indexes whose image has actually painted — the ones to hide. */
  const [painted, setPainted] = useState<ReadonlySet<number>>(() => new Set<number>());
  /** Glyphs whose file 404'd: those keep their character and stay still. */
  const [missing, setMissing] = useState<ReadonlySet<string>>(() => new Set<string>());
  const artworkPainted = painted.size > 0;

  useEffect(() => {
    if (!artworkWanted) return;
    const stage = stageRef.current;
    /* No IntersectionObserver at all (an ancient WebView): show the emoji
       rather than silently withholding every animation. */
    if (!stage || typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    /* First intersection opens the window; the shared observer means a thread
       of forty emoji rows still costs one observer. */
    return watch(stage, (isVisible) => {
      if (isVisible) setSeen(true);
    });
  }, [artworkWanted]);

  useEffect(() => {
    if (!artworkWanted || !seen || missing.size === runs.length) return;
    setArtworkPlaying(true);
    /* One bounded window, then the row rests on the still glyph — the same
       ending Google's clips have. The timer releases the decoder; it is not a
       frame loop and nothing re-renders per frame. */
    const timer = setTimeout(() => setArtworkPlaying(false), NOTO_EMOJI_PLAY_MS);
    return () => clearTimeout(timer);
  }, [artworkUrls, artworkWanted, missing.size, runs.length, seen]);

  /* A recycled row (FlatList on native, keyed lists on web) must not carry the
     previous message's painted set into this one. */
  useEffect(() => {
    setPainted(new Set());
  }, [text]);

  const revealArtwork = (index: number) => {
    setPainted((current) => {
      if (current.has(index)) return current;
      const next = new Set(current);
      next.add(index);
      return next;
    });
  };
  const dropArtwork = (glyph: string) => {
    setMissing((current) => {
      if (current.has(glyph)) return current;
      const next = new Set(current);
      next.add(glyph);
      return next;
    });
  };

  useEffect(() => {
    /* Artwork painted: the glyph is invisible, so stepping keyframes behind it
       is pure heat. The harness never paints an image, so this engine keeps its
       pinned behaviour in tests and its real job when the network is down. */
    if (!playable || !spec || !playback || artworkPainted) return;
    const stage = stageRef.current;
    if (!stage) return;
    let animations: Animation[] = [];
    let disposed = false;
    let finished = false;

    /* `clear` unmounts the work; `stop` also hands the slot back. They must be
     * two functions: `play` clears the previous burst before starting, and if
     * that path freed the slot it had just been given, every playback would
     * release itself the instant it began. */
    const clear = () => {
      for (const a of animations) a.cancel();
      animations = [];
      /* The particle layer exists only for the length of a burst. Unmounted,
         it costs nothing in a thread that may hold a hundred of these rows. */
      layerRef.current?.replaceChildren();
    };
    const stop = () => {
      clear();
      if (!finished) animatedEmojiController.finish(messageKey);
      finished = false;
    };

    const play = () => {
      clear();
      if (disposed) return;
      const layer = layerRef.current;
      const glyphs = glyphRefs.current;
      if (playback.keyframes.length > 0) {
        glyphs.forEach((glyph, i) => {
          if (!glyph || typeof glyph.animate !== "function") return;
          animations.push(
            glyph.animate(glyphFrames(playback.keyframes), {
              duration: playback.durationMs,
              delay: analysis.staggerMs[i] ?? 0,
              easing: "cubic-bezier(0.34, 1.4, 0.64, 1)",
              iterations: 1,
            }),
          );
        });
      }
      for (const effect of playback.effects) {
        for (let i = 0; i < effect.count; i++) {
          const node = particleShape(effect.kind, effect.size, effect.color);
          layer?.appendChild(node);
          if (typeof node.animate !== "function") continue;
          animations.push(
            node.animate(particleFrames(effect, i, effect.count), {
              duration: effect.durationMs,
              delay: effect.delayMs + i * 40,
              easing: "cubic-bezier(0.22, 0.61, 0.36, 1)",
              iterations: 1,
              fill: "forwards",
            }),
          );
        }
      }
      /* One completion handler per burst, not one per particle: the controller
         slot is freed when the whole effect settles. */
      const done = () => {
        if (finished) return;
        finished = true;
        layerRef.current?.replaceChildren();
        animations = [];
        animatedEmojiController.finish(messageKey);
      };
      void Promise.all(animations.map((a) => a.finished.catch(done))).then(done, done);
    };

    const onVisible = (visible: boolean, ratio: number) => {
      if (!visible || document.visibilityState !== "visible") {
        animatedEmojiController.setVisible(messageKey, false);
        stop();
        return;
      }
      if (animatedEmojiController.setVisible(messageKey, true, ratio)) play();
    };

    const disposeWatch = watch(stage, onVisible);
    const disposeScroll = trackScrollVelocity();
    const onHidden = () => {
      if (document.visibilityState === "hidden") {
        animatedEmojiController.stopAll();
        stop();
      }
    };
    document.addEventListener("visibilitychange", onHidden);

    return () => {
      disposed = true;
      disposeWatch();
      disposeScroll();
      document.removeEventListener("visibilitychange", onHidden);
      stop();
      animatedEmojiController.release(messageKey);
    };
  }, [analysis, artworkPainted, messageKey, playback, playable, spec]);

  if ((!playable || !spec) && !artworkWanted) {
    /* OFF MEANS STILL. This used to hand the row to `EmojiPulse`, which is
       itself a small scale-and-rotate wiggle — so "animations off" produced a
       shake and nothing else, which is the exact complaint this whole thread
       started from. A still emoji is the honest off state: the payload exactly
       as it was sent, no motion at all, and nothing to misread as a broken
       animation. */
    return (
      <span
        className={`animated-emoji-stage relative inline-block ${className}`}
        data-animated-emoji="still"
      >
        <span className="inline-flex items-center">{text}</span>
      </span>
    );
  }

  /* An emoji row is either the artwork or the bespoke engine, never a glyph
     sized for one and painted for the other. */
  const sizeClass =
    analysis.kind === "repeated" || runs.length > 1 ? "animated-emoji-glyph-s" : "animated-emoji-glyph";
  const glyphs = runs.length > 0 ? runs : analysis.emojis;
  /* The window, not the paint count. An earlier version also required
     `painted.size < glyphs.length`, which flipped false the instant the last
     image loaded — un-hiding the characters on top of a clip that had just
     started. On a warm disk cache that is one frame, so the artwork was
     effectively never visible. */
  const playingArtwork = artworkPlaying && artworkWanted;

  return (
    <span
      ref={stageRef}
      className={`animated-emoji-stage relative inline-block ${className}`}
      data-animated-emoji={spec?.id ?? "noto"}
    >
      <span className="relative z-[1] inline-flex items-center">
        {glyphs.map((emoji, i) => {
          const source = playingArtwork && !missing.has(emoji) ? artworkUrls[i] ?? null : null;
          return (
            <span
              key={`${emoji}-${i}`}
              ref={(node) => {
                glyphRefs.current[i] = node;
              }}
              className={`relative inline-block ${sizeClass}`}
            >
              {/* The character owns the box, always: the artwork is absolutely
                  positioned inside it, so loading, playing or failing moves
                  nothing. */}
              <span
                className="inline-block transition-opacity duration-150"
                style={{ opacity: painted.has(i) && playingArtwork ? 0 : 1 }}
              >
                {emoji}
              </span>
              {source ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={source}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                  decoding="async"
                  className="animated-emoji-artwork"
                  onLoad={() => revealArtwork(i)}
                  onError={() => dropArtwork(emoji)}
                />
              ) : null}
            </span>
          );
        })}
      </span>
      <svg ref={layerRef} className="animated-emoji-layer" viewBox="-70 -70 140 140" aria-hidden="true" focusable="false" />
    </span>
  );
}
