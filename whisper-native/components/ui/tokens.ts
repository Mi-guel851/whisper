import { Platform } from "react-native";

/**
 * AUTH MATERIAL TOKENS — the liquid-glass kit the auth screens are built from.
 *
 * Every value here is the native translation of a value the website already
 * ships, so the two clients read as the same product:
 *
 *   web `.auth-shell`            → AUTH.backgroundTop / backgroundBottom
 *   web `.auth-aurora span`      → AUTH.bokeh* (the pulsing blobs)
 *   web `.auth-card` conic rim   → AUTH.glow + AUTH.glowLocations (EdgeGlow)
 *   web `.auth-card-inner`       → AUTH.glass + AUTH.glassBorder (GlassCard)
 *   web `.auth-input-wrap`       → AUTH.inputRest / inputBurst* (GlowInput)
 *   web `.auth-submit`           → AUTH.controlHeight / controlRadius
 *
 * One file, so a change to the rim colour or the card radius is one edit and
 * every auth screen moves together — the same reason `lib/theme.ts` exists for
 * the rest of the app.
 */
export const AUTH = {
  /* ---- the shell ---- */
  backgroundTop: "#0a0814",
  backgroundBottom: "#1a0a2e",
  vignette: "rgba(5,2,8,0.55)",

  /* ---- brand light ---- */
  cyan: "#22d3ee",
  purple: "#a855f7",
  violet: "#8b5cf6",
  pink: "#ec4899",

  /* ---- the travelling rim (EdgeGlow) ----
     cyan-400 → purple-500 → transparent → cyan-400, looping. The transparent
     stop is what makes it read as a light travelling around the card rather
     than a gradient painted on it. */
  glow: ["#22d3ee", "#a855f7", "rgba(168,85,247,0)", "#22d3ee"] as const,
  glowLocations: [0, 0.3, 0.58, 1] as const,
  /** One full revolution. Slower reads as more expensive; 4s is the brief. */
  glowDuration: 4000,
  /* The web rim is a hairline, not a bright neon border. Keeping this at one
     native point also prevents Android's fallback from becoming a heavy band. */
  glowThickness: 1,
  /** The rim's own backdrop, and the panel that keeps the sweep out of the
      card's interior (the web's inner panel is 0.92–0.96 opaque for the same
      reason). */
  rimBackdrop: "rgba(15,10,30,0.85)",

  /* ---- the glass card ---- */
  radius: 24,
  glass: "rgba(20,12,40,0.7)",
  glassBorder: "rgba(255,255,255,0.08)",
  glassBlur: 40,
  glassPadding: 28,
  sheen: "rgba(139,92,246,0.16)",
  hairline: "rgba(255,255,255,0.07)",

  /* ---- controls ---- */
  controlHeight: 52,
  controlRadius: 14,
  inputRadius: 14,
  inputRest: "rgba(255,255,255,0.1)",
  inputBurstViolet: "rgba(139,92,246,0.3)",
  inputBurstCyan: "rgba(34,211,238,0.8)",
  inputFocusRing: "rgba(34,211,238,0.55)",
  inputFocusHalo: "rgba(34,211,238,0.12)",
  inputFocusTint: "rgba(34,211,238,0.07)",
  inputGlass: "rgba(255,255,255,0.04)",
  ghostBorder: "rgba(255,255,255,0.15)",
  googleBackground: "#ffffff",
  googleText: "#0b0b10",

  /* ---- bokeh (the web's four aurora blobs, softened for a phone) ---- */
  bokehViolet: "rgba(139,92,246,0.15)",
  bokehPurple: "rgba(124,58,237,0.26)",
  bokehOrchid: "rgba(168,85,247,0.18)",
  bokehPink: "rgba(236,72,153,0.10)",
  bokehIndigo: "rgba(99,75,255,0.16)",
  /** scale 1.0 → 1.15 → 1.0 on a 6s loop. */
  bokehPulse: 1.15,
  bokehDuration: 6000,
  bokehRadius: 220,

  /* ---- type scale (title 22–24 bold · subtitle 13 muted · body 15) ---- */
  titleSize: 22,
  /* Web `.auth-title` is 2.25rem; the compact native card has the same
     hierarchy without the browser's surrounding chrome. */
  titleSizeLarge: 36,
  subtitleSize: 15,
  bodySize: 15,
  wordmarkSize: 32,
  taglineSize: 14,
  markSize: 80,

  /* ---- text on the dark shell ---- */
  textOnAuth: "#ffffff",
  mutedOnAuth: "rgba(255,255,255,0.6)",
  faintOnAuth: "rgba(255,255,255,0.5)",
  placeholderOnAuth: "rgba(168,160,196,0.55)",
} as const;

/**
 * The card's purple drop shadow — the one shadow in the auth kit.
 * iOS gets a coloured shadow; Android has no coloured shadow API, so it gets
 * elevation, which reads as the same lift against the near-black shell.
 */
export const AUTH_SHADOW = Platform.select({
  ios: {
    /* Neutral lift only — a purple drop shadow bled into white body text on dark. */
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.28,
    shadowRadius: 20,
  },
  android: { elevation: 8 },
  default: {},
});

/* Kept as a compatibility export for older native callers. Controls stay
   flat and glassy: platform elevation can read as a black rectangle. */
export const CONTROL_SHADOW = Platform.select({
  ios: {},
  android: {},
  default: {},
});

/** The CTA's own bloom — a gradient button should look lit, not painted. */
export const CTA_SHADOW = Platform.select({
  ios: {
    /* Neutral — violet halo around gradient buttons glowed white labels on dark. */
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.3,
    shadowRadius: 18,
  },
  /* Do not use Android elevation for a CTA: it creates a black cast beneath
     the rounded button instead of the web's restrained coloured bloom. */
  android: {},
  default: {},
});
