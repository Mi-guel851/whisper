/**
 * FULL-SCREEN SCREEN EFFECTS — the trigger rules and the burst recipe, shared by
 * web and native so both draw the same picture.
 *
 * Google Messages answers five kinds of message with a full-screen animation.
 * This app does the same, with one important difference: it never replays an
 * effect for history. A conversation re-opened in the morning must not celebrate
 * last night's "congrats" again — so the gate is `isNew`, and only the caller
 * that has just seen a message arrive may pass it.
 *
 * The particles are computed here, deterministically, rather than in each
 * renderer. Two reasons:
 *
 *  - the two platforms then draw the *same* burst (same glyphs, same arcs, same
 *    stagger) instead of two implementations that drift;
 *  - a test can pin the shape without a browser or a phone, which is the only
 *    way "18–24 glyphs, 2.2 seconds, always self-cleaning" stays true.
 *
 * Everything in this file is pure: no timers, no DOM, no React.
 */

export type ScreenEffectType = "hearts" | "confetti" | "fireworks" | "snow" | "laughs";

export const SCREEN_EFFECT_TYPES: readonly ScreenEffectType[] = [
  "hearts",
  "confetti",
  "fireworks",
  "snow",
  "laughs",
];

/** One burst. Long enough to read, short enough not to hold the screen. */
export const SCREEN_EFFECT_DURATION_MS = 2200;

/**
 * Rapid-fire protection.
 *
 * Two people typing "congrats" at the same second, or one person sending five
 * hearts, must not stack five full-screen overlays over one chat. Inside this
 * window a trigger replaces nothing and starts nothing — the effect that is
 * already playing is answer enough.
 */
export const SCREEN_EFFECT_COOLDOWN_MS = 1500;

export const SCREEN_EFFECT_MIN_PARTICLES = 18;
export const SCREEN_EFFECT_MAX_PARTICLES = 24;

/* ------------------------------------------------------------------------ */
/* Triggers                                                                  */
/* ------------------------------------------------------------------------ */

type TriggerRule = {
  /** Whole-message phrases, lowercased and normalized before comparison. */
  phrases: readonly string[];
  /** Whole-message emoji, alone or in a small run of the same effect. */
  emoji: readonly string[];
  /** Optional whole-message pattern (used by `laughs` for "hahahaha"). */
  pattern?: RegExp;
};

/*
 * The lists are ordered longest-first where one phrase contains another
 * ("love you" inside "i love you"), so the more specific reading wins.
 *
 * "i love you" also fires on the bare "love you": Google treats them as the same
 * gesture, and refusing the shorter one would be a rule nobody can predict.
 */
const TRIGGERS: Record<ScreenEffectType, TriggerRule> = {
  hearts: {
    phrases: ["i love you", "love you", "i love u", "love u"],
    emoji: ["❤️", "❤", "💕", "💖", "💘", "💗"],
  },
  confetti: {
    phrases: ["happy birthday", "congratulations", "congrats"],
    emoji: ["🎉", "🥳", "🎊", "🎈"],
  },
  fireworks: {
    phrases: ["happy new year"],
    emoji: ["🎆", "🎇", "🧨"],
  },
  snow: {
    phrases: ["let it snow", "merry christmas", "happy christmas"],
    emoji: ["❄️", "❄", "⛄", "☃️", "☃", "🌨️"],
  },
  laughs: {
    phrases: ["lmao", "lmfao"],
    emoji: ["😂", "🤣", "😆"],
    /* "hahaha", "hahahahaha", "haha" — a run of at least two, and nothing else. */
    pattern: /^(?:ha){2,}$/,
  },
};

/**
 * Normalize a message for phrase comparison: lowercase, collapse whitespace,
 * and drop the punctuation people put around a phrase ("Congrats!!!").
 */
export function normalizeEffectText(text: string): string {
  return (text ?? "")
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    /* Trim BEFORE stripping punctuation: "Birthday!!! " only ends in marks once
       the trailing space is gone, and a strip that runs first leaves them in. */
    .trim()
    .replace(/^[^a-z0-9\u00c0-\u024f'\s]+/u, "")
    .replace(/[^a-z0-9\u00c0-\u024f'\s]+$/u, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Every emoji in the message, as sent. */
function emojiRuns(text: string): string[] {
  const compact = (text ?? "").replace(/\s/g, "");
  if (!compact) return [];
  const matches = compact.match(
    /\u{1F3F4}[\u{E0061}-\u{E007A}]{2,8}\u{E007F}|[\u{1F1E6}-\u{1F1FF}]{2}|[0-9#*]\uFE0F?\u20E3|(?:\p{Emoji_Modifier_Base}\uFE0F?[\u{1F3FB}-\u{1F3FF}]|\p{Extended_Pictographic}\uFE0F?)(?:\u200D(?:\p{Emoji_Modifier_Base}\uFE0F?[\u{1F3FB}-\u{1F3FF}]|\p{Extended_Pictographic}\uFE0F?))*/gu,
  );
  return matches ?? [];
}

/** Drop the selectors so "❤️" and "❤" compare equal. */
function emojiKey(value: string): string {
  return value.replace(/[\uFE0E\uFE0F]/g, "");
}

/**
 * Which effect this message asks for, if any.
 *
 * A phrase must be the whole message ("congrats" fires, "congrats on the new
 * job, by the way" does not — the effect belongs to the gesture, not to a
 * sentence that happens to contain the word). An emoji must be the whole
 * message too, or a short run of that same effect's emoji ("❤️❤️❤️" is one
 * gesture; "❤️🎉" is not a gesture at all, it is two).
 */
export function matchScreenEffect(text: string | null | undefined): ScreenEffectType | null {
  const raw = (text ?? "").trim();
  if (!raw || raw.length > 120) return null;

  const emojis = emojiRuns(raw);
  if (emojis.length > 0) {
    /* Emoji-only message: every glyph must belong to one effect. */
    const keys = emojis.map(emojiKey);
    const nonEmoji = raw.replace(/\s/g, "");
    if (keys.join("").length === nonEmoji.replace(/[\uFE0E\uFE0F]/g, "").length) {
      for (const type of SCREEN_EFFECT_TYPES) {
        const pool = new Set(TRIGGERS[type].emoji.map(emojiKey));
        if (keys.length > 0 && keys.length <= 6 && keys.every((key) => pool.has(key))) return type;
      }
    }
  }

  const normalized = normalizeEffectText(raw);
  if (!normalized) return null;
  for (const type of SCREEN_EFFECT_TYPES) {
    const rule = TRIGGERS[type];
    if (rule.pattern?.test(normalized)) return type;
    if (rule.phrases.includes(normalized)) return type;
  }
  return null;
}

/**
 * The gate every caller uses: only a message that has *just* arrived or been
 * sent may fire, never one the transcript is merely re-reading.
 */
export function shouldPlayScreenEffect(
  text: string | null | undefined,
  options: { isNew: boolean; enabled: boolean; reducedMotion?: boolean },
): ScreenEffectType | null {
  if (!options.isNew || !options.enabled || options.reducedMotion) return null;
  return matchScreenEffect(text);
}

/* ------------------------------------------------------------------------ */
/* The burst                                                                 */
/* ------------------------------------------------------------------------ */

/**
 * One particle of a burst.
 *
 * Positions and travel are fractions of the viewport (0..1 for both axes), so
 * the same recipe covers a phone, a tablet and a desktop window; the renderers
 * multiply by their own width/height.
 */
export interface ScreenEffectParticle {
  /** Stable identity, and the seed a test can reproduce. */
  key: string;
  glyph: string;
  /** Starting point, as a fraction of the viewport. */
  x: number;
  y: number;
  /** Where it drifts to, in fractions of the viewport (added to x/y). */
  driftX: number;
  driftY: number;
  rotate: number;
  scale: number;
  /** 0..1 share of the effect's length, so one clock drives everything. */
  delay: number;
  /** How long this particle lives, as a share of the effect's length. */
  life: number;
}

const GLYPHS: Record<ScreenEffectType, readonly string[]> = {
  hearts: ["❤️", "💖", "💕", "💘", "💗"],
  confetti: ["🎉", "🎊", "🥳", "🎈", "✨"],
  fireworks: ["🎆", "🎇", "✨", "⭐", "💥"],
  snow: ["❄️", "⛄", "🌨️", "✨", "☃️"],
  laughs: ["😂", "🤣", "😆", "😄", "💨"],
};

/** Deterministic PRNG (mulberry32) — a fixed seed, a fixed burst, every time. */
function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The particles of one effect, in a fixed, seeded order.
 *
 * Shape of each family, because they are not the same gesture:
 *  - `hearts` rise from the bottom and drift outward, gently.
 *  - `confetti` falls from the top with a strong sideways drift and spin.
 *  - `fireworks` burst from a point just above the middle, outward and up.
 *  - `snow` falls slowly from the top, wide and almost without rotation.
 *  - `laughs` spray upward and out from the lower middle, quick and bouncy.
 */
export function screenEffectParticles(type: ScreenEffectType): ScreenEffectParticle[] {
  const random = rng(0x5eed + SCREEN_EFFECT_TYPES.indexOf(type) * 977);
  const glyphs = GLYPHS[type];
  const count =
    type === "fireworks" ? SCREEN_EFFECT_MIN_PARTICLES
      : type === "snow" ? SCREEN_EFFECT_MAX_PARTICLES
        : 20;

  const particles: ScreenEffectParticle[] = [];
  for (let index = 0; index < count; index += 1) {
    const jitter = random();
    const glyph = glyphs[index % glyphs.length]!;
    const base: ScreenEffectParticle = {
      key: `${type}-${index}`,
      glyph,
      x: 0,
      y: 0,
      driftX: 0,
      driftY: 0,
      rotate: 0,
      scale: 1,
      delay: 0,
      life: 1,
    };

    if (type === "hearts") {
      base.x = 0.08 + random() * 0.84;
      base.y = 1.02 + random() * 0.05;
      base.driftX = (base.x - 0.5) * 0.35 + (random() - 0.5) * 0.12;
      base.driftY = -(0.55 + random() * 0.45);
      base.rotate = (random() - 0.5) * 24;
      base.scale = 0.7 + random() * 0.7;
      base.delay = jitter * 0.35;
      base.life = 0.65 + random() * 0.35;
    } else if (type === "confetti") {
      base.x = random();
      base.y = -0.08 - random() * 0.1;
      base.driftX = (random() - 0.5) * 0.4;
      base.driftY = 0.75 + random() * 0.4;
      base.rotate = (random() - 0.5) * 720;
      base.scale = 0.6 + random() * 0.6;
      base.delay = jitter * 0.3;
      base.life = 0.75 + random() * 0.25;
    } else if (type === "fireworks") {
      const angle = (index / count) * Math.PI * 2 + random() * 0.25;
      const reach = 0.28 + random() * 0.26;
      base.x = 0.5 + Math.cos(angle) * 0.04;
      base.y = 0.42 + Math.sin(angle) * 0.04;
      base.driftX = Math.cos(angle) * reach;
      base.driftY = Math.sin(angle) * reach - 0.12;
      base.rotate = (random() - 0.5) * 180;
      base.scale = 0.55 + random() * 0.75;
      base.delay = 0.05 + jitter * 0.12;
      base.life = 0.6 + random() * 0.4;
    } else if (type === "snow") {
      base.x = random();
      base.y = -0.06 - random() * 0.12;
      base.driftX = (random() - 0.5) * 0.22;
      base.driftY = 0.85 + random() * 0.35;
      base.rotate = (random() - 0.5) * 40;
      base.scale = 0.45 + random() * 0.55;
      base.delay = jitter * 0.45;
      base.life = 0.7 + random() * 0.3;
    } else {
      base.x = 0.5 + (random() - 0.5) * 0.28;
      base.y = 1.04;
      base.driftX = (base.x - 0.5) * 1.5 + (random() - 0.5) * 0.2;
      base.driftY = -(0.45 + random() * 0.5);
      base.rotate = (random() - 0.5) * 90;
      base.scale = 0.65 + random() * 0.65;
      base.delay = jitter * 0.25;
      base.life = 0.55 + random() * 0.45;
    }

    particles.push(base);
  }
  return particles;
}
