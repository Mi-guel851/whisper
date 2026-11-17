/**
 * Whisper Premium Animated Emoji Engine — shared core.
 *
 * Pure TypeScript with zero imports, so it runs identically in the Next.js web
 * app and in the Expo native app (Metro watches `shared/`). It owns:
 *
 *  1. Standalone-emoji detection & normalization (grapheme-based, variation
 *     selectors stripped, skin-tone modifiers preserved, ZWJ sequences kept
 *     whole). The exact Unicode payload is never mutated — detection only
 *     reads it, so no Supabase payload/schema change and no extra network
 *     request is ever needed to decide whether a message animates.
 *  2. The expressive animation registry: every supported emoji maps to a
 *     unique animation id with bespoke multi-keyframe kinematics
 *     (translate / rotate / non-uniform scale around a pivot) plus an
 *     original, Whisper-authored lightweight SVG effect-layer spec
 *     (tears, hearts, confetti, steam, Zs, …). No generic bounce is shared
 *     between two emojis.
 *  3. The centralized playback lifecycle controller: at most 3 concurrent
 *     animated messages per viewport, at most 1 instance per message,
 *     viewport-visibility gating, scroll-velocity suppression with
 *     settle-resume, blur/background stop, reduced-motion and user-setting
 *     gates, and a bounded, leak-free history (idempotent release, no
 *     orphaned timers — the controller itself never creates one).
 *
 * Renderers (web WAAPI / native Reanimated) consume `analyzeAnimatedEmoji`
 * and the controller; this module never touches the DOM or React.
 */


/* ------------------------------------------------------------------------ */
/* Types                                                                     */
/* ------------------------------------------------------------------------ */

/** One kinematic keyframe. `offset` is 0..1 across the animation. */
export interface EmojiKeyframe {
  offset: number;
  x: number;
  y: number;
  rotate: number;
  scaleX: number;
  scaleY: number;
}

/** Original Whisper-authored SVG effect-layer kinds. */
export type EmojiEffectKind =
  | "tear"
  | "heart"
  | "spark"
  | "confetti"
  | "ring"
  | "steam"
  | "z"
  | "clap"
  | "wave"
  | "star"
  | "wisp"
  | "bubble"
  | "crown"
  | "halo"
  | "ember"
  | "drop"
  | "line"
  | "glow"
  | "sweat";

export interface EmojiEffectSpec {
  kind: EmojiEffectKind;
  /** How many particles of this kind (2–8; bounded for battery). */
  count: number;
  color: string;
  /** Delay before this layer starts, ms. */
  delayMs: number;
  /** Layer duration, ms. */
  durationMs: number;
  /** Horizontal spread of the burst, px at the 52px glyph size. */
  spread: number;
  /** Particle size, px at the 52px glyph size. */
  size: number;
}

export interface EmojiAnimationSpec {
  /** Unique animation id, e.g. "laugh-tears". Never shared between emojis. */
  id: string;
  /** Canonical emoji this spec animates (normalized form). */
  emoji: string;
  /** Category for docs/tests. */
  category:
    | "laughing"
    | "crying"
    | "hearts"
    | "love"
    | "celebration"
    | "expressive";
  /** Total glyph animation duration, ms. */
  durationMs: number;
  /** Bespoke multi-keyframe kinematics for the glyph itself. */
  keyframes: EmojiKeyframe[];
  /** Original SVG effect layers, mounted only while active. */
  effects: EmojiEffectSpec[];
  /** What an OS "reduce motion" request does to this animation: "static"
   * renders still, "gentle" plays one soft, slow pulse with a single particle.
   *
   * The request is honoured twice over. `isAnimatedEmojisEnabled()` defaults to
   * OFF under `prefers-reduced-motion`, so nobody who asked for less motion
   * gets any unless they turn it on; and if they DO turn it on — an explicit,
   * in-app override of their own system setting — this field decides whether
   * the motion is softened ("gentle") or refused outright ("static"). The
   * gate is a rendering policy, not a controller gate: the controller decides
   * WHO may play and WHEN, this decides WHAT a frame looks like. */
  reducedMotion: "static" | "gentle";
  /** Performance budget: max compositor layers this emoji may mount. */
  maxLayers: number;
}

export type AnimatedEmojiKind = "single" | "repeated" | "static";

export interface AnimatedEmojiAnalysis {
  kind: AnimatedEmojiKind;
  /** Canonical emoji to render (first grapheme, original form preserved). */
  emoji: string | null;
  /** All graphemes in the message (original forms). */
  emojis: string[];
  /** Animation spec when kind !== "static". */
  spec: EmojiAnimationSpec | null;
  /** Coordinated stagger per repeated index, ms (0 for single). Read-only: the
   * analysis is shared, and a renderer must not be able to edit what the next
   * row will be handed. */
  staggerMs: readonly number[];
}

/* ------------------------------------------------------------------------ */
/* Normalization, and what counts as one emoji                              */
/* ------------------------------------------------------------------------ */

/** Strip text/emoji presentation selectors; skin tones are kept. */
export function normalizeEmoji(value: string): string {
  return value.replace(/[\uFE0E\uFE0F]/g, "");
}

/*
 * What counts as ONE emoji.
 *
 * This is deliberately the same expression, built the same way, as the row
 * policy in `shared/chatEmoji.ts`: a ZWJ family, a flag, a keycap, a tag flag
 * and a skin-tone-modified gesture are each a single unit, whitespace between
 * them is not content, and at most three of them make a message. The two must
 * agree or a row would be styled emoji-only by one and refused an animation by
 * the other — `tests/animated-emoji-engine.test.mjs` pins that parity on every
 * string either of them could plausibly disagree about. It is duplicated rather
 * than imported because `shared/` modules here stay dependency-free leaves.
 *
 * Property escapes (\p{Extended_Pictographic}, \p{Emoji_Modifier_Base}) are what
 * make the definition exact; an engine without them degrades to the bounded
 * ranges, which recognises slightly less rather than throwing at import.
 */
const fallbackRanges = "[\\u{1F000}-\\u{1F3FA}\\u{1F400}-\\u{1FAFF}\\u2600-\\u27BF\\u2300-\\u23FF]";
let pictograph = fallbackRanges;
let modifierBase = fallbackRanges;
try {
  new RegExp("\\p{Extended_Pictographic}", "u");
  new RegExp("\\p{Emoji_Modifier_Base}", "u");
  pictograph = "\\p{Extended_Pictographic}";
  modifierBase = "\\p{Emoji_Modifier_Base}";
} catch { /* Older JS engines keep the bounded fallback. */ }
const emojiUnit = `(?:${modifierBase}\\uFE0F?[\\u{1F3FB}-\\u{1F3FF}]|${pictograph}\\uFE0F?)`;
/** Tag flag, regional pair, keycap, then any emoji unit with its ZWJ tail. */
const emojiCluster =
  `\\u{1F3F4}[\\u{E0061}-\\u{E007A}]{2,8}\\u{E007F}|[\\u{1F1E6}-\\u{1F1FF}]{2}|[0-9#*]\\uFE0F?\\u20E3|${emojiUnit}(?:\\u200D${emojiUnit})*`;
/** Every cluster in the message, matched one at a time so a run of emoji reads as
 * the separate emoji the viewer sees rather than as one blob of code points. */
const EMOJI_ONLY_RUN = new RegExp(emojiCluster, "gu");
/* A quick, allocation-free "could this message contain an emoji at all" test, in
   front of the match above. It must never reject a code point the registry uses,
   so it is a deliberate superset — every range a cluster can be built from,
   rather than an exact definition — and it is what keeps ordinary prose out of
   the expensive path on the renders that matter. */
const MAY_CONTAIN_EMOJI = /[\u2300-\u27BF\u{1F000}-\u{1FAFF}\uFE0F\u20E3\u{E0061}-\u{E007E}]/u;

/* ------------------------------------------------------------------------ */
/* Animation registry                                                        */
/* ------------------------------------------------------------------------ */

function k(offset: number, x: number, y: number, rotate: number, scaleX: number, scaleY: number): EmojiKeyframe {
  return { offset, x, y, rotate, scaleX, scaleY };
}
function fx(
  kind: EmojiEffectKind,
  count: number,
  color: string,
  delayMs: number,
  durationMs: number,
  spread: number,
  size: number,
): EmojiEffectSpec {
  return { kind, count, color, delayMs, durationMs, spread, size };
}

const REGISTRY: EmojiAnimationSpec[] = [
  /* ------------------------------ laughing ------------------------------ */
  {
    id: "laugh-tears", emoji: "😂", category: "laughing", durationMs: 1100,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.18, -3, 2, -4, 1.06, 0.94), k(0.36, 3, -3, 4, 0.94, 1.08), k(0.54, -2, 1, -3, 1.05, 0.95), k(0.72, 2, -2, 3, 0.96, 1.05), k(0.88, 0, 1, 0, 1.02, 0.98), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("tear", 2, "#7cc7ff", 120, 850, 30, 9), fx("spark", 2, "#ffd166", 300, 600, 26, 6)],
    reducedMotion: "gentle", maxLayers: 4,
  },
  {
    id: "rofl", emoji: "🤣", category: "laughing", durationMs: 1200,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.2, 0, 4, -6, 1.1, 0.9), k(0.4, 0, -5, 6, 0.9, 1.12), k(0.6, 0, 3, -4, 1.08, 0.92), k(0.8, 0, -2, 2, 0.97, 1.04), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("tear", 3, "#7cc7ff", 100, 900, 34, 9), fx("drop", 2, "#a5d8ff", 250, 700, 22, 7)],
    reducedMotion: "gentle", maxLayers: 5,
  },
  /* ------------------------------ crying ------------------------------- */
  {
    id: "sob", emoji: "😭", category: "crying", durationMs: 1400,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.15, -1.5, 0, -2, 1.02, 0.98), k(0.3, 1.5, 0, 2, 0.98, 1.02), k(0.45, -1.5, 0, -2, 1.02, 0.98), k(0.6, 1.5, 0, 2, 0.98, 1.02), k(0.75, -1, 0, -1, 1.01, 0.99), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("tear", 2, "#6ec1ff", 80, 1150, 16, 10), fx("drop", 2, "#a5d8ff", 200, 1000, 14, 8)],
    reducedMotion: "static", maxLayers: 4,
  },
  {
    id: "cry", emoji: "😢", category: "crying", durationMs: 1300,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.25, 0, 1, -1, 1.01, 0.99), k(0.5, 0, 0, 1, 0.99, 1.01), k(0.75, 0, 1, -1, 1.01, 0.99), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("tear", 1, "#6ec1ff", 150, 1050, 8, 10)],
    reducedMotion: "static", maxLayers: 2,
  },
  {
    id: "touched", emoji: "🥹", category: "crying", durationMs: 1200,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.3, 0, -2, 0, 1.03, 1.03), k(0.6, 0, 0, 0, 1, 1), k(0.8, 0, -1, 0, 1.015, 1.015), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("spark", 3, "#ffd6e8", 100, 900, 24, 6), fx("glow", 1, "#ffb3d1", 0, 1200, 0, 40)],
    reducedMotion: "gentle", maxLayers: 4,
  },
  /* ------------------------------- hearts -------------------------------- */
  {
    id: "heart-beat", emoji: "❤", category: "hearts", durationMs: 1000,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.14, 0, 0, 0, 1.16, 1.16), k(0.28, 0, 0, 0, 1, 1), k(0.42, 0, 0, 0, 1.12, 1.12), k(0.56, 0, 0, 0, 1, 1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("glow", 1, "#ff5d73", 0, 1000, 0, 44), fx("heart", 1, "#ff8fa3", 200, 800, 10, 10)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  {
    id: "heart-pink", emoji: "🩷", category: "hearts", durationMs: 1000,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.16, 0, -1, 0, 1.14, 1.14), k(0.32, 0, 0, 0, 1, 1), k(0.48, 0, -1, 0, 1.1, 1.1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("glow", 1, "#ff9ec6", 0, 1000, 0, 44), fx("heart", 1, "#ffb3d1", 250, 750, 10, 9)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  {
    id: "heart-orange", emoji: "🧡", category: "hearts", durationMs: 1000,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.16, 0, -1, 0, 1.14, 1.14), k(0.32, 0, 0, 0, 1, 1), k(0.48, 0, -1, 0, 1.1, 1.1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("glow", 1, "#ffb26b", 0, 1000, 0, 44), fx("heart", 1, "#ffc48f", 250, 750, 10, 9)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  {
    id: "heart-yellow", emoji: "💛", category: "hearts", durationMs: 1000,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.16, 0, -1, 0, 1.14, 1.14), k(0.32, 0, 0, 0, 1, 1), k(0.48, 0, -1, 0, 1.1, 1.1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("glow", 1, "#ffe066", 0, 1000, 0, 44), fx("heart", 1, "#ffec99", 250, 750, 10, 9)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  {
    id: "heart-green", emoji: "💚", category: "hearts", durationMs: 1000,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.16, 0, -1, 0, 1.14, 1.14), k(0.32, 0, 0, 0, 1, 1), k(0.48, 0, -1, 0, 1.1, 1.1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("glow", 1, "#8ce99a", 0, 1000, 0, 44), fx("heart", 1, "#b2f2bb", 250, 750, 10, 9)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  {
    id: "heart-blue", emoji: "💙", category: "hearts", durationMs: 1000,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.16, 0, -1, 0, 1.14, 1.14), k(0.32, 0, 0, 0, 1, 1), k(0.48, 0, -1, 0, 1.1, 1.1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("glow", 1, "#74c0fc", 0, 1000, 0, 44), fx("heart", 1, "#a5d8ff", 250, 750, 10, 9)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  {
    id: "heart-light-blue", emoji: "🩵", category: "hearts", durationMs: 1000,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.16, 0, -1, 0, 1.14, 1.14), k(0.32, 0, 0, 0, 1, 1), k(0.48, 0, -1, 0, 1.1, 1.1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("glow", 1, "#99e9f2", 0, 1000, 0, 44), fx("heart", 1, "#c5f6fa", 250, 750, 10, 9)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  {
    id: "heart-purple", emoji: "💜", category: "hearts", durationMs: 1000,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.16, 0, -1, 0, 1.14, 1.14), k(0.32, 0, 0, 0, 1, 1), k(0.48, 0, -1, 0, 1.1, 1.1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("glow", 1, "#d0bfff", 0, 1000, 0, 44), fx("heart", 1, "#e5dbff", 250, 750, 10, 9)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  {
    id: "heart-black", emoji: "🖤", category: "hearts", durationMs: 1000,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.16, 0, -1, 0, 1.14, 1.14), k(0.32, 0, 0, 0, 1, 1), k(0.48, 0, -1, 0, 1.1, 1.1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("glow", 1, "#adb5bd", 0, 1000, 0, 44), fx("heart", 1, "#ced4da", 250, 750, 10, 9)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  {
    id: "heart-grey", emoji: "🩶", category: "hearts", durationMs: 1000,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.16, 0, -1, 0, 1.14, 1.14), k(0.32, 0, 0, 0, 1, 1), k(0.48, 0, -1, 0, 1.1, 1.1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("glow", 1, "#ced4da", 0, 1000, 0, 44), fx("heart", 1, "#e9ecef", 250, 750, 10, 9)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  {
    id: "heart-white", emoji: "🤍", category: "hearts", durationMs: 1000,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.16, 0, -1, 0, 1.14, 1.14), k(0.32, 0, 0, 0, 1, 1), k(0.48, 0, -1, 0, 1.1, 1.1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("glow", 1, "#f1f3f5", 0, 1000, 0, 44), fx("heart", 1, "#ffffff", 250, 750, 10, 9)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  {
    id: "heart-fire", emoji: "❤‍🔥", category: "hearts", durationMs: 1100,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.2, 0, -1, 0, 1.13, 1.13), k(0.4, 0, 0, 0, 1, 1), k(0.6, 0, -1, 0, 1.1, 1.1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("ember", 3, "#ff922b", 100, 900, 20, 6), fx("glow", 1, "#ff6b6b", 0, 1100, 0, 44)],
    reducedMotion: "gentle", maxLayers: 4,
  },
  {
    id: "two-hearts", emoji: "💕", category: "hearts", durationMs: 1100,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.2, 0, -2, -2, 1.08, 1.08), k(0.4, 0, 0, 2, 1, 1), k(0.6, 0, -2, -2, 1.06, 1.06), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("heart", 2, "#ff8fa3", 150, 850, 18, 10), fx("glow", 1, "#ffa8a8", 0, 1100, 0, 42)],
    reducedMotion: "gentle", maxLayers: 4,
  },
  {
    id: "sparkling-heart", emoji: "💖", category: "hearts", durationMs: 1100,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.2, 0, -2, 0, 1.12, 1.12), k(0.4, 0, 0, 0, 1, 1), k(0.6, 0, -2, 0, 1.08, 1.08), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("star", 3, "#ffd43b", 100, 800, 26, 7), fx("glow", 1, "#ff8787", 0, 1100, 0, 42)],
    reducedMotion: "gentle", maxLayers: 4,
  },
  {
    id: "growing-heart", emoji: "💗", category: "hearts", durationMs: 1200,
    /* The pop-in dips *after* a rest frame rather than starting from it: a
       row that never plays, or one unmounted mid-burst, must show the emoji
       at exactly the size every other row shows it. */
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.12, 0, 0, 0, 0.86, 0.86), k(0.42, 0, -2, 0, 1.14, 1.14), k(0.7, 0, 0, 0, 1.04, 1.04), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("heart", 1, "#f783ac", 200, 900, 12, 11), fx("ring", 1, "#ffa8a8", 150, 900, 0, 30)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  {
    id: "beating-heart", emoji: "💓", category: "hearts", durationMs: 1000,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.12, 0, 0, 0, 1.18, 1.18), k(0.24, 0, 0, 0, 1, 1), k(0.36, 0, 0, 0, 1.14, 1.14), k(0.5, 0, 0, 0, 1, 1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("ring", 2, "#ff8787", 0, 1000, 0, 26), fx("heart", 1, "#ffa8a8", 300, 700, 10, 9)],
    reducedMotion: "gentle", maxLayers: 4,
  },
  {
    id: "revolving-hearts", emoji: "💞", category: "hearts", durationMs: 1300,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.25, 2, -2, 6, 1.05, 1.05), k(0.5, 0, 0, 0, 1, 1), k(0.75, -2, -2, -6, 1.05, 1.05), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("heart", 2, "#ff8fa3", 100, 1000, 22, 9), fx("spark", 2, "#ffd6e8", 300, 700, 24, 6)],
    reducedMotion: "gentle", maxLayers: 4,
  },
  {
    id: "heart-arrow", emoji: "💘", category: "hearts", durationMs: 1100,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.2, -3, 0, -3, 1.06, 1.06), k(0.4, 3, 0, 3, 1.06, 1.06), k(0.6, 0, -2, 0, 1.1, 1.1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("spark", 2, "#ff8787", 150, 800, 24, 7), fx("heart", 1, "#ffa8a8", 250, 750, 10, 9)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  {
    id: "broken-heart", emoji: "💔", category: "hearts", durationMs: 1200,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.15, -2, 0, -3, 1.04, 0.96), k(0.3, 2, 0, 3, 0.96, 1.04), k(0.45, -1, 0, -2, 1.02, 0.98), k(0.6, 1, 0, 2, 0.98, 1.02), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("line", 3, "#e9ecef", 100, 700, 20, 8), fx("drop", 1, "#74c0fc", 300, 800, 8, 8)],
    reducedMotion: "static", maxLayers: 4,
  },
  /* -------------------------------- love --------------------------------- */
  {
    id: "heart-eyes", emoji: "😍", category: "love", durationMs: 1200,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.25, 0, -3, 0, 1.06, 1.06), k(0.5, 0, 0, 0, 1, 1), k(0.75, 0, -2, 0, 1.04, 1.04), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("star", 2, "#ff6b9d", 100, 900, 22, 8), fx("heart", 1, "#ff8fa3", 300, 800, 10, 10)],
    reducedMotion: "gentle", maxLayers: 4,
  },
  {
    id: "smiling-hearts", emoji: "🥰", category: "love", durationMs: 1200,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.25, 0, -2, 0, 1.05, 1.05), k(0.5, 0, 0, 0, 1, 1), k(0.75, 0, -2, 0, 1.04, 1.04), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("heart", 3, "#ff8fa3", 100, 1000, 20, 9), fx("glow", 1, "#ffb3c6", 0, 1200, 0, 42)],
    reducedMotion: "gentle", maxLayers: 5,
  },
  {
    id: "kiss", emoji: "😘", category: "love", durationMs: 1200,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.2, 2, -1, 3, 1.05, 1.05), k(0.4, 0, 0, 0, 1, 1), k(0.6, -1, -2, -2, 1.04, 1.04), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("heart", 1, "#ff6b9d", 150, 950, 14, 11), fx("spark", 2, "#ffd6e8", 250, 700, 20, 6)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  /* ----------------------------- celebration ----------------------------- */
  {
    id: "party", emoji: "🥳", category: "celebration", durationMs: 1300,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.2, 0, -4, -3, 1.06, 1.06), k(0.4, 0, 0, 3, 1, 1), k(0.6, 0, -4, -3, 1.06, 1.06), k(0.8, 0, 0, 0, 1, 1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("confetti", 8, "#ffd43b", 50, 1100, 34, 7), fx("spark", 2, "#ff8787", 200, 700, 24, 6)],
    reducedMotion: "gentle", maxLayers: 6,
  },
  {
    id: "party-popper", emoji: "🎉", category: "celebration", durationMs: 1300,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.18, -2, -3, -5, 1.08, 1.08), k(0.36, 2, -3, 5, 1.08, 1.08), k(0.54, 0, -1, 0, 1.04, 1.04), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("confetti", 8, "#74c0fc", 0, 1150, 36, 7), fx("spark", 2, "#ffd43b", 150, 700, 24, 6)],
    reducedMotion: "gentle", maxLayers: 6,
  },
  {
    id: "confetti-ball", emoji: "🎊", category: "celebration", durationMs: 1300,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.2, 0, -3, 0, 1.08, 1.08), k(0.4, 0, 0, 0, 1, 1), k(0.6, 0, -3, 0, 1.06, 1.06), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("confetti", 8, "#ff8787", 50, 1100, 34, 7), fx("spark", 2, "#8ce99a", 200, 700, 24, 6)],
    reducedMotion: "gentle", maxLayers: 6,
  },
  /* ----------------------------- expressive ------------------------------ */
  {
    id: "angry", emoji: "😡", category: "expressive", durationMs: 1000,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.15, -3, 0, -4, 1.06, 0.94), k(0.3, 3, 0, 4, 0.94, 1.06), k(0.45, -3, 0, -4, 1.06, 0.94), k(0.6, 3, 0, 4, 0.94, 1.06), k(0.8, 0, 0, 0, 1, 1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("steam", 2, "#ced4da", 80, 800, 20, 9), fx("line", 2, "#ff6b6b", 150, 600, 18, 7)],
    reducedMotion: "static", maxLayers: 4,
  },
  {
    id: "angry-face", emoji: "😠", category: "expressive", durationMs: 1000,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.2, -2, 0, -3, 1.05, 0.95), k(0.4, 2, 0, 3, 0.95, 1.05), k(0.6, -2, 0, -3, 1.05, 0.95), k(0.8, 2, 0, 3, 0.95, 1.05), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("steam", 2, "#dee2e6", 100, 750, 18, 8)],
    reducedMotion: "static", maxLayers: 3,
  },
  {
    id: "swearing", emoji: "🤬", category: "expressive", durationMs: 1100,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.18, -3, 0, -4, 1.07, 0.93), k(0.36, 3, 0, 4, 0.93, 1.07), k(0.54, -2, 0, -3, 1.05, 0.95), k(0.72, 2, 0, 3, 0.95, 1.05), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("steam", 2, "#ced4da", 80, 850, 20, 9), fx("drop", 1, "#ff8787", 200, 700, 10, 7)],
    reducedMotion: "static", maxLayers: 4,
  },
  {
    id: "flame", emoji: "🔥", category: "expressive", durationMs: 1200,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.2, 0, -1, -1, 0.97, 1.08), k(0.4, 0, 0, 1, 1.04, 0.94), k(0.6, 0, -1, -1, 0.97, 1.08), k(0.8, 0, 0, 1, 1.03, 0.96), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("ember", 3, "#ff922b", 100, 1000, 16, 6), fx("glow", 1, "#ffa94d", 0, 1200, 0, 42)],
    reducedMotion: "gentle", maxLayers: 5,
  },
  {
    id: "scream", emoji: "😱", category: "expressive", durationMs: 900,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.15, -2, -2, -2, 1.08, 1.08), k(0.3, 2, -2, 2, 1.08, 1.08), k(0.45, -2, -1, -2, 1.06, 1.06), k(0.6, 2, -1, 2, 1.06, 1.06), k(0.8, 0, 0, 0, 1, 1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("line", 3, "#ffd43b", 0, 650, 24, 7), fx("drop", 2, "#a5d8ff", 100, 600, 18, 7)],
    reducedMotion: "static", maxLayers: 5,
  },
  {
    id: "sleep", emoji: "😴", category: "expressive", durationMs: 1600,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.3, 0, 1, 0, 1.02, 0.98), k(0.6, 0, 0, 0, 1, 1), k(0.8, 0, 1, 0, 1.015, 0.985), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("z", 3, "#a5d8ff", 150, 1300, 14, 11), fx("bubble", 1, "#d0ebff", 300, 1000, 8, 8)],
    reducedMotion: "static", maxLayers: 4,
  },
  {
    id: "clap", emoji: "👏", category: "expressive", durationMs: 900,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.2, 0, -2, -4, 1.08, 0.94), k(0.4, 0, 0, 4, 0.94, 1.08), k(0.6, 0, -2, -4, 1.08, 0.94), k(0.8, 0, 0, 4, 0.94, 1.08), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("clap", 3, "#ffd43b", 0, 700, 26, 7), fx("spark", 2, "#ffe066", 150, 550, 22, 6)],
    reducedMotion: "gentle", maxLayers: 5,
  },
  {
    id: "wave", emoji: "👋", category: "expressive", durationMs: 1300,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.2, 0, -1, -12, 1, 1), k(0.4, 0, -1, 10, 1, 1), k(0.6, 0, -1, -12, 1, 1), k(0.8, 0, -1, 10, 1, 1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("wave", 2, "#a5d8ff", 100, 1000, 20, 8), fx("spark", 1, "#ffd43b", 300, 600, 18, 6)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  {
    id: "thumbs-up", emoji: "👍", category: "expressive", durationMs: 900,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.25, 0, -4, 0, 1.06, 1.06), k(0.5, 0, 0, 0, 1, 1), k(0.75, 0, -2, 0, 1.03, 1.03), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("spark", 2, "#ffd43b", 100, 650, 20, 6), fx("ring", 1, "#ffe066", 150, 700, 0, 24)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  {
    id: "thumbs-down", emoji: "👎", category: "expressive", durationMs: 900,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.25, 0, 3, 0, 1.06, 0.94), k(0.5, 0, 0, 0, 1, 1), k(0.75, 0, 2, 0, 1.03, 0.97), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("drop", 1, "#adb5bd", 150, 650, 8, 7), fx("line", 1, "#ced4da", 100, 550, 14, 6)],
    reducedMotion: "gentle", maxLayers: 2,
  },
  {
    id: "skull", emoji: "💀", category: "expressive", durationMs: 1200,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.25, -2, 0, -5, 1.03, 1.03), k(0.5, 2, 0, 5, 1.03, 1.03), k(0.75, -1, 0, -3, 1.01, 1.01), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("wisp", 2, "#d0bfff", 150, 950, 16, 8), fx("spark", 1, "#e5dbff", 300, 650, 16, 6)],
    reducedMotion: "static", maxLayers: 3,
  },
  {
    id: "skull-crossbones", emoji: "☠", category: "expressive", durationMs: 1200,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.25, -2, 0, -5, 1.03, 1.03), k(0.5, 2, 0, 5, 1.03, 1.03), k(0.75, -1, 0, -3, 1.01, 1.01), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("wisp", 2, "#ced4da", 150, 950, 16, 8), fx("line", 1, "#adb5bd", 250, 650, 14, 6)],
    reducedMotion: "static", maxLayers: 3,
  },
  {
    id: "pray", emoji: "🙏", category: "expressive", durationMs: 1100,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.3, 0, 2, 0, 1.02, 0.96), k(0.6, 0, -1, 0, 1.02, 1.04), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("spark", 3, "#ffe066", 100, 900, 22, 6), fx("glow", 1, "#fff3bf", 0, 1100, 0, 40)],
    reducedMotion: "gentle", maxLayers: 4,
  },
  {
    id: "hundred", emoji: "💯", category: "expressive", durationMs: 1000,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.12, 0, 0, 0, 0.82, 0.82), k(0.4, 0, -3, 0, 1.14, 1.14), k(0.68, 0, 0, 0, 1.02, 1.02), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("star", 3, "#ffd43b", 100, 800, 24, 7), fx("ring", 1, "#ffe066", 150, 750, 0, 26)],
    reducedMotion: "gentle", maxLayers: 4,
  },
  {
    id: "sparkles", emoji: "✨", category: "expressive", durationMs: 1100,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.25, 0, -2, 0, 1.12, 1.12), k(0.5, 0, 0, 0, 1, 1), k(0.75, 0, -1, 0, 1.06, 1.06), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("star", 4, "#ffe066", 50, 950, 28, 7), fx("spark", 2, "#fff3bf", 200, 700, 24, 6)],
    reducedMotion: "gentle", maxLayers: 6,
  },
  {
    id: "mind-blown", emoji: "🤯", category: "expressive", durationMs: 1100,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.2, 0, -3, 0, 1.16, 1.16), k(0.4, 0, 0, 0, 1, 1), k(0.6, 0, -2, 0, 1.08, 1.08), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("line", 4, "#ffd43b", 0, 800, 30, 7), fx("spark", 3, "#ff8787", 100, 750, 26, 6)],
    reducedMotion: "static", maxLayers: 6,
  },
  {
    id: "pleading", emoji: "🥺", category: "expressive", durationMs: 1300,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.25, -1, 0, -2, 1.02, 0.98), k(0.5, 1, 0, 2, 0.98, 1.02), k(0.75, -1, 0, -2, 1.02, 0.98), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("tear", 1, "#a5d8ff", 200, 1000, 8, 9), fx("heart", 1, "#ffb3c6", 350, 800, 10, 9)],
    reducedMotion: "static", maxLayers: 2,
  },
  {
    id: "cool", emoji: "😎", category: "expressive", durationMs: 1100,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.3, 0, -2, -2, 1.03, 1.03), k(0.6, 0, 0, 2, 1, 1), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("star", 1, "#ffd43b", 200, 800, 18, 7), fx("spark", 1, "#ffe066", 350, 600, 16, 6)],
    reducedMotion: "gentle", maxLayers: 2,
  },
  {
    id: "thinking", emoji: "🤔", category: "expressive", durationMs: 1400,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.35, 0, -1, -6, 1.02, 1.02), k(0.7, 0, 0, 6, 1.02, 1.02), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("bubble", 2, "#d0ebff", 150, 1100, 14, 8), fx("wisp", 1, "#a5d8ff", 300, 900, 12, 7)],
    reducedMotion: "static", maxLayers: 3,
  },
  {
    id: "eye-roll", emoji: "🙄", category: "expressive", durationMs: 1200,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.3, 0, -1, -8, 1.02, 1.02), k(0.6, 0, 0, 8, 1.02, 1.02), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("wisp", 1, "#ced4da", 200, 900, 12, 7)],
    reducedMotion: "static", maxLayers: 1,
  },
  {
    id: "sweat-smile", emoji: "😅", category: "expressive", durationMs: 1100,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.25, 0, -2, 0, 1.05, 1.05), k(0.5, 0, 0, 0, 1, 1), k(0.75, 0, -1, 0, 1.03, 1.03), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("sweat", 1, "#a5d8ff", 150, 850, 14, 8), fx("spark", 1, "#ffd43b", 300, 600, 16, 6)],
    reducedMotion: "gentle", maxLayers: 2,
  },
  {
    id: "wink", emoji: "😉", category: "expressive", durationMs: 1000,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.25, 1, -2, 3, 1.05, 1.05), k(0.5, 0, 0, 0, 1, 1), k(0.75, 0, -1, 0, 1.03, 1.03), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("spark", 2, "#ffd43b", 150, 700, 20, 6), fx("star", 1, "#ffe066", 250, 600, 16, 6)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  {
    id: "star-struck", emoji: "🤩", category: "expressive", durationMs: 1200,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.25, 0, -3, 0, 1.08, 1.08), k(0.5, 0, 0, 0, 1, 1), k(0.75, 0, -2, 0, 1.05, 1.05), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("star", 3, "#ffd43b", 80, 950, 26, 7), fx("spark", 2, "#ffe066", 200, 700, 22, 6)],
    reducedMotion: "gentle", maxLayers: 5,
  },
  {
    id: "ghost", emoji: "👻", category: "expressive", durationMs: 1400,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.3, 0, -4, -2, 1.02, 1.02), k(0.6, 0, 0, 2, 1, 1), k(0.8, 0, -2, 0, 1.01, 1.01), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("wisp", 2, "#e5dbff", 150, 1100, 16, 8), fx("bubble", 1, "#d0bfff", 300, 900, 10, 7)],
    reducedMotion: "static", maxLayers: 3,
  },
  {
    id: "rocket", emoji: "🚀", category: "expressive", durationMs: 1200,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.3, 2, -4, 4, 1.06, 1.06), k(0.6, 0, -2, 0, 1.03, 1.03), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("ember", 3, "#ffa94d", 100, 950, 14, 7), fx("spark", 2, "#ffd43b", 200, 750, 18, 6)],
    reducedMotion: "gentle", maxLayers: 5,
  },
  {
    id: "flex", emoji: "💪", category: "expressive", durationMs: 1000,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.25, 0, -3, -3, 1.08, 1.08), k(0.5, 0, 0, 3, 1, 1), k(0.75, 0, -2, 0, 1.05, 1.05), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("spark", 2, "#ffd43b", 100, 700, 20, 6), fx("ring", 1, "#ffe066", 150, 700, 0, 24)],
    reducedMotion: "gentle", maxLayers: 3,
  },
  {
    id: "hands-up", emoji: "🙌", category: "expressive", durationMs: 1100,
    keyframes: [k(0, 0, 0, 0, 1, 1), k(0.25, 0, -5, 0, 1.07, 1.07), k(0.5, 0, 0, 0, 1, 1), k(0.75, 0, -3, 0, 1.04, 1.04), k(1, 0, 0, 0, 1, 1)],
    effects: [fx("confetti", 6, "#ffd43b", 50, 950, 30, 6), fx("spark", 2, "#ff8787", 150, 650, 22, 6)],
    reducedMotion: "gentle", maxLayers: 6,
  },
];

const REGISTRY_BY_EMOJI = new Map<string, EmojiAnimationSpec>();
for (const spec of REGISTRY) REGISTRY_BY_EMOJI.set(normalizeEmoji(spec.emoji), spec);

export const ANIMATED_EMOJI_REGISTRY: ReadonlyMap<string, EmojiAnimationSpec> = REGISTRY_BY_EMOJI;
export const ANIMATED_EMOJI_SPECS: readonly EmojiAnimationSpec[] = REGISTRY;
/** How many emoji a message may hold and still animate. The row policy in
   `shared/chatEmoji.ts` counts the same three; the two must agree. */
export const MAX_REPEATED_EMOJI = 3;
export const MAX_CONCURRENT_ANIMATED_EMOJIS = 3;
export const MAX_ANIMATED_EMOJI_HISTORY = 512;
export const ANIMATED_EMOJI_VISIBILITY_RATIO = 0.5;
export const ANIMATED_EMOJI_SCROLL_VELOCITY_PX_PER_MS = 1.2;
export const ANIMATED_EMOJI_COOLDOWN_MS = 12000;

/** Look up the animation spec for an emoji (variation selectors ignored). */
export function getEmojiAnimationSpec(emoji: string | null | undefined): EmojiAnimationSpec | null {
  if (!emoji) return null;
  const key = normalizeEmoji(emoji);
  const direct = REGISTRY_BY_EMOJI.get(key);
  if (direct) return direct;
  /* A skin tone changes who is gesturing, not what the gesture is: 👍🏽 keeps the
     thumbs-up animation, and the message keeps rendering 👍🏽. Only the lookup
     drops the modifier — the payload is never rewritten to match it. */
  return REGISTRY_BY_EMOJI.get(key.replace(/[\u{1F3FB}-\u{1F3FF}]/gu, "")) ?? null;
}

/**
 * Decide whether a message body animates. Pure read-only analysis:
 *  - single supported emoji → "single"
 *  - 2–3 copies of the same supported emoji → "repeated" (coordinated stagger)
 *  - anything else (text+emoji, media captions, unsupported emoji, >3 runs,
 *    mixed different emojis) → "static"
 */
export function analyzeAnimatedEmoji(text: string | null | undefined): AnimatedEmojiAnalysis {
  /* Ordinary text is the overwhelmingly common case, and in a transcript it is
     re-read on every render — so it is turned away twice before anything at all
     is allocated: once by length, once by a single character-class test. */
  if (!text || text.length > MAX_ANALYZED_TEXT_LENGTH) return STATIC_ANALYSIS;
  if (!MAY_CONTAIN_EMOJI.test(text)) return STATIC_ANALYSIS;
  const compact = text.replace(/\s/g, "");
  const runs = compact.match(EMOJI_ONLY_RUN);
  /* The whole rule in one line: the message is nothing but emoji clusters, in
     order, with nothing else in it. A stray "!", a caption, a quote — an ordinary
     bubble, and the cluster lookup below never runs. */
  if (!runs || runs.join("") !== compact) return STATIC_ANALYSIS;
  if (runs.length === 0 || runs.length > MAX_REPEATED_EMOJI) return staticAnalysis(runs);
  const specs = runs.map((grapheme) => getEmojiAnimationSpec(grapheme));
  if (specs.some((candidate) => candidate === null)) return staticAnalysis(runs);
  const first = specs[0]!;
  if (runs.length === 1) {
    return { kind: "single", emoji: runs[0]!, emojis: runs, spec: first, staggerMs: SINGLE_STAGGER };
  }
  if (!specs.every((candidate) => candidate!.id === first.id)) return staticAnalysis(runs);
  return {
    kind: "repeated",
    emoji: runs[0]!,
    emojis: runs,
    spec: first,
    staggerMs: runs.map((_, index) => index * REPEATED_EMOJI_STAGGER_MS),
  };
}
/** Beyond this, it is a message with emoji in it, not a message that is emoji.
   The row policy in `shared/chatEmoji.ts` applies the same ceiling; repeating it
   here is what keeps the fast test from ever scanning a wall of text. */
const MAX_ANALYZED_TEXT_LENGTH = 256;
const SINGLE_STAGGER: readonly number[] = [0];
const REPEATED_EMOJI_STAGGER_MS = 140;
/** The shared answer for "do not animate this". Frozen, so a renderer that
 * mutated the analysis it was handed could not corrupt every row after it. */
const STATIC_ANALYSIS: AnimatedEmojiAnalysis = Object.freeze({
  kind: "static",
  emoji: null,
  emojis: [],
  spec: null,
  staggerMs: [],
});
function staticAnalysis(emojis: string[]): AnimatedEmojiAnalysis {
  return { kind: "static", emoji: null, emojis, spec: null, staggerMs: [] };
}

/**
 * Resolve a spec into the frames one platform renderer should actually play,
 * honouring the spec's reduced-motion contract. Both renderers call this so
 * "static" and "gentle" mean exactly the same thing on web and native.
 *
 *  - reduced off  → the bespoke keyframes and full effect layers.
 *  - "gentle"     → one soft, slow amplitude-limited pulse; a single particle.
 *  - "static"     → `plays: false`; the renderer keeps the still glyph.
 */
export interface AnimatedEmojiPlayback {
  plays: boolean;
  durationMs: number;
  keyframes: EmojiKeyframe[];
  effects: EmojiEffectSpec[];
}

export function resolveAnimatedEmojiPlayback(
  spec: EmojiAnimationSpec,
  reducedMotion: boolean,
): AnimatedEmojiPlayback {
  if (!reducedMotion) {
    return {
      plays: true,
      durationMs: spec.durationMs,
      keyframes: spec.keyframes,
      effects: spec.effects.slice(0, spec.maxLayers),
    };
  }
  if (spec.reducedMotion === "static") {
    return { plays: false, durationMs: 0, keyframes: [], effects: [] };
  }
  const peakX = spec.keyframes.reduce((m, f) => Math.max(m, Math.abs(f.x)), 0);
  const keyframes: EmojiKeyframe[] = [
    { offset: 0, x: 0, y: 0, rotate: 0, scaleX: 1, scaleY: 1 },
    {
      offset: 0.5,
      x: Math.min(2, peakX * 0.15),
      y: -2,
      rotate: 0,
      scaleX: 1.02,
      scaleY: 1.02,
    },
    { offset: 1, x: 0, y: 0, rotate: 0, scaleX: 1, scaleY: 1 },
  ];
  const first = spec.effects[0];
  return {
    plays: true,
    durationMs: Math.round(Math.max(1400, spec.durationMs * 1.4)),
    keyframes,
    effects: first ? [{ ...first, count: 1, durationMs: 1200, spread: first.spread * 0.35 }] : [],
  };
}

/**
 * Shared particle trajectory math: one burst shape for both platforms, so the
 * web (WAAPI) and native (Reanimated) renderers move their SVG layers
 * identically. Angles are evenly fanned from the top; the deterministic jitter
 * keeps a burst from looking like a stamped row of clones.
 */
export interface EmojiParticleTrajectory {
  midX: number;
  midY: number;
  endX: number;
  endY: number;
  spinDeg: number;
}

export function particleTrajectory(
  spec: EmojiEffectSpec,
  index: number,
  count: number,
): EmojiParticleTrajectory {
  const angle = (index / Math.max(1, count)) * Math.PI * 2 - Math.PI / 2;
  const dist = spec.spread * (0.7 + (0.3 * ((index * 37) % 10)) / 10);
  const dx = Math.cos(angle) * dist;
  const dy = Math.sin(angle) * dist;
  const rise = spec.kind === "z" || spec.kind === "heart" || spec.kind === "ember" || spec.kind === "bubble";
  const endY = rise ? dy - spec.spread * 0.5 : dy + spec.spread * 0.35;
  const spinDeg = spec.kind === "confetti" ? 240 : spec.kind === "star" || spec.kind === "spark" ? 90 : 0;
  return { midX: dx * 0.5, midY: dy * 0.5, endX: dx, endY, spinDeg };
}

/* ------------------------------------------------------------------------ */
/* Playback lifecycle controller                                             */
/* ------------------------------------------------------------------------ */

export interface AnimatedEmojiControllerOptions {
  maxActive?: number;
  cooldownMs?: number;
  historyLimit?: number;
  visibilityRatio?: number;
  scrollVelocityThreshold?: number;
}

export interface AnimatedEmojiController {
  /** Gate: the Animated Emojis preference. When false, nothing plays.
   * Reduced motion is NOT a gate — it softens or drops the playback a renderer
   * asks for (see `resolveAnimatedEmojiPlayback`), which is a per-emoji policy
   * and cannot live in a gate shared by every row. */
  setEnabled: (enabled: boolean) => void;
  /** Report viewport visibility. Plays on visible arrival; stops offscreen. */
  setVisible: (key: string, visible: boolean, ratio?: number, now?: number) => boolean;
  /** Report scroll velocity (px/ms). Suppresses new plays while fast. */
  setScrollVelocity: (pxPerMs: number) => void;
  /** Scroll settled: resume queued plays. */
  notifySettled: (now?: number) => void;
  /** Stop everything (blur / background / chat leave). */
  stopAll: () => void;
  /** Idempotent unmount cleanup for one message key. */
  release: (key: string) => void;
  /** Mark playback finished (animation end). Frees the concurrency slot. */
  finish: (key: string) => void;
  isPlaying: (key: string) => boolean;
  activeCount: () => number;
  /** How many message ids the controller is tracking. Bounded by
   * `historyLimit`, which is what keeps a long chat from growing it. */
  entryCount: () => number;
  /** Whether a play request would be accepted right now (for tests/debug). */
  canPlay: (key: string, now?: number) => boolean;
}

interface ControllerEntry {
  visible: boolean;
  playing: boolean;
  lastPlayedAt: number;
  leftViewport: boolean;
  /** How many bursts this row has already been granted. */
  plays: number;
}

export function createAnimatedEmojiController(
  options: AnimatedEmojiControllerOptions = {},
): AnimatedEmojiController {
  const maxActive = options.maxActive ?? MAX_CONCURRENT_ANIMATED_EMOJIS;
  const cooldownMs = options.cooldownMs ?? ANIMATED_EMOJI_COOLDOWN_MS;
  const historyLimit = options.historyLimit ?? MAX_ANIMATED_EMOJI_HISTORY;
  const visibilityRatio = options.visibilityRatio ?? ANIMATED_EMOJI_VISIBILITY_RATIO;
  const velocityThreshold = options.scrollVelocityThreshold ?? ANIMATED_EMOJI_SCROLL_VELOCITY_PX_PER_MS;

  let enabled = true;
  let suppressing = false;
  const entries = new Map<string, ControllerEntry>();
  const queue: string[] = [];

  function entry(key: string): ControllerEntry {
    let e = entries.get(key);
    if (!e) {
      e = { visible: false, playing: false, lastPlayedAt: -Infinity, leftViewport: false, plays: 0 };
      entries.set(key, e);
      while (entries.size > historyLimit) {
        const oldest = entries.keys().next().value!;
        if (oldest === key) break;
        entries.delete(oldest);
      }
    }
    return e;
  }

  function activeCount(): number {
    let n = 0;
    for (const e of entries.values()) if (e.playing) n++;
    return n;
  }

  function canPlay(key: string, now = Date.now()): boolean {
    if (!enabled || suppressing) return false;
    const e = entries.get(key);
    if (!e || !e.visible || e.playing) return false;
    /* A replay has to be *earned* by leaving the viewport and coming back. A row
       that never went off-screen animates once and then never from a re-render,
       a realtime id swap, or simply having been read for a while — the case the
       old time-based rule let through, where a row sitting still could fire
       again twelve seconds later. */
    if (e.plays > 0 && !e.leftViewport) return false;
    /* And once a row has been come back to twice, further replays wait out the
       cooldown, so flicking up and down over the same message cannot re-trigger
       it on every pass. */
    if (e.plays > 1 && now - e.lastPlayedAt < cooldownMs) return false;
    return activeCount() < maxActive;
  }

  function tryPlay(key: string, now: number): boolean {
    if (!canPlay(key, now)) return false;
    const e = entry(key);
    e.playing = true;
    e.plays += 1;
    e.lastPlayedAt = now;
    e.leftViewport = false;
    return true;
  }

  function enqueue(key: string): void {
    if (!queue.includes(key)) queue.push(key);
  }

  return {
    setEnabled(value: boolean) {
      enabled = value;
      /* Turning the preference off mid-burst stops what is running: "off" is
         less work, not merely a hidden animation. */
      if (!value) this.stopAll();
    },
    setVisible(key: string, visible: boolean, ratio = 1, now = Date.now()): boolean {
      const e = entry(key);
      const wasVisible = e.visible;
      e.visible = visible && ratio >= visibilityRatio;
      if (!e.visible) {
        if (wasVisible) e.leftViewport = true;
        e.playing = false;
        const qi = queue.indexOf(key);
        if (qi >= 0) queue.splice(qi, 1);
        return false;
      }
      if (tryPlay(key, now)) return true;
      /* Visible but blocked (scroll suppression / concurrency / cooldown):
         queue it so settle or a freed slot can start it — unless it already
         played recently without leaving the viewport (rerender guard). */
      if (now - e.lastPlayedAt >= cooldownMs || e.leftViewport) enqueue(key);
      return false;
    },
    setScrollVelocity(pxPerMs: number) {
      suppressing = pxPerMs > velocityThreshold;
    },
    notifySettled(now = Date.now()) {
      suppressing = false;
      while (queue.length && activeCount() < maxActive) {
        const key = queue.shift()!;
        const e = entries.get(key);
        if (!e || !e.visible) continue;
        if (!tryPlay(key, now)) break;
      }
    },
    stopAll() {
      for (const e of entries.values()) e.playing = false;
      queue.length = 0;
    },
    release(key: string) {
      entries.delete(key);
      const qi = queue.indexOf(key);
      if (qi >= 0) queue.splice(qi, 1);
    },
    finish(key: string) {
      const e = entries.get(key);
      if (e) e.playing = false;
      /* A freed slot may start a queued visible message. */
      if (queue.length && !suppressing && enabled) {
        const now = Date.now();
        while (queue.length && activeCount() < maxActive) {
          const next = queue.shift()!;
          const ne = entries.get(next);
          if (!ne || !ne.visible) continue;
          if (!tryPlay(next, now)) break;
        }
      }
    },
    isPlaying: (key: string) => entries.get(key)?.playing ?? false,
    activeCount,
    canPlay,
    /** Tracked messages, for the bounded-history test. */
    entryCount: () => entries.size,
  };
}

/** Shared default controller instance (one per platform process). */
export const animatedEmojiController = createAnimatedEmojiController();
