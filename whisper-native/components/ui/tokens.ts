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
  backgroundTop: "#050508",
  backgroundBottom: "#050508",
  vignette: "rgba(5,5,8,0)",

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
  rimBackdrop: "#050508",

  /* ---- the glass card ---- */
  radius: 24,
  glass: "#0b0b10",
  glassBorder: "rgba(255,255,255,0.08)",
  glassBlur: 40,
  glassPadding: 28,
  sheen: "rgba(139,92,246,0.16)",
  hairline: "rgba(255,255,255,0.07)",

  /* ---- controls ----
     The CTA stays a pill (56 tall, radius half the height); the TEXT FIELDS are
     the web's Apple-style rectangles: a 14px corner on a 56px field, not a
     capsule. Both clients moved together — see globals.css `.auth-input-wrap`. */
  controlHeight: 56,
  controlRadius: 28,
  inputRadius: 14,
  /* The field's film: 5.5% white, the same value the web paints. Thin enough
     that the ground colours the field, which is what makes it read as material
     rather than paint. */
  inputRest: "#0b0b10",
  /** The one hairline that defines the rectangle's edge (web: 12% white). */
  inputHairline: "rgba(255,255,255,0.16)",
  /** The inset highlight along the top edge — the light source, not a gloss. */
  inputHighlight: "rgba(255,255,255,0)",
  inputBurstViolet: "rgba(139,92,246,0.3)",
  inputBurstCyan: "rgba(34,211,238,0.8)",
  inputFocusRing: "rgba(34,211,238,0.55)",
  inputFocusHalo: "rgba(34,211,238,0.12)",
  inputFocusTint: "rgba(34,211,238,0.07)",
  inputGlass: "#0b0b10",
  ghostBorder: "rgba(255,255,255,0.22)",
  /* The Google door is a glass pill with white ink now (the web's
     redesigned `.auth-google`), not the old white slab. */
  googleBackground: "#ffffff",
  googleText: "#111116",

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
  titleSizeLarge: 34,
  subtitleSize: 15,
  bodySize: 15,
  /* Small and minimal: the mark is a 44px rounded square and the wordmark
     sits under it at 20 — never the large hero lockup. */
  wordmarkSize: 21,
  taglineSize: 14,
  markSize: 38,

  /* ---- text on the dark shell ---- */
  /** `.auth-link { color: #b69bff }` — flat lavender ink for every auth link. */
  link: "#67e8f9",
  linkHover: "#d6c6ff",
  textOnAuth: "#ffffff",
  /** `.auth-subtitle` — the line under a title. */
  subtitleOnAuth: "rgba(214, 208, 235, 0.75)",
  /** `.auth-footnote` and the idle half of a swap line. */
  footnoteOnAuth: "rgba(190, 183, 214, 0.75)",
  /** Leading field icons, `.auth-input-icon`. */
  iconOnAuth: "rgba(190, 182, 219, 0.7)",
  /** Hairline in an "or continue with" divider. */
  dividerOnAuth: "rgba(255,255,255,0.22)",
  mutedOnAuth: "rgba(255,255,255,0.6)",
  faintOnAuth: "rgba(255,255,255,0.5)",
  placeholderOnAuth: "rgba(168,160,196,0.55)",
  /** The visible stop of the wordmark's clipped brand ramp — "per" reads blue. */
  wordmarkAccent: "#3b82f6",
  /** `.auth-back` chevron. */
  backIcon: "rgba(230, 226, 248, 0.9)",
  /** Divider label between the two doors. */
  dividerLabel: "rgba(178, 170, 205, 0.75)",
  /** Consent copy, `.auth-check`. */
  consentText: "rgba(206, 199, 230, 0.9)",

  /* ---- inset panels inside the card ----
     The phone block and the note strip are a step away from the card, so they
     need their own fill, edge and ink. On the dark kit these are ELEVATED (a
     white film over the glass); on the light kit they are RECESSED (a dark film
     over the card), which is why they are tokens rather than one alpha white.
     Rebinding these is what stops the phone card from staying a white film on a
     white theme — the "washed out" panel in the report. */
  inset: "#0b0b10",
  insetBorder: "rgba(255,255,255,0.14)",
  insetLabel: "#9ca3af",
  insetText: "#ffffff",
  insetPlaceholder: "#6b7280",
  well: "rgba(255,255,255,0.04)",
  successOnAuth: "#22c55e",

  /* ---- redesign material (rebound per palette from lib/authTheme) ---- */
  solid: true,
  ctaColors: ["#06b6d4", "#8b5cf6"] as const,
  ctaText: "#ffffff",
  accentColors: ["#22d3ee", "#a855f7"] as const,
  cornerGlowTop: "rgba(14,116,144,0.28)",
  cornerGlowBottom: "rgba(126,34,206,0.24)",
  secondaryBorder: "rgba(255,255,255,0.22)",
} as const;

/** The card's drop shadow — retired. No glow anywhere on native, so the one
    shadow in the auth kit is an empty shape: cards read against the shell by
    their own fill and border, never by a bloom. */
export const AUTH_SHADOW = {} as const;

/* Kept as a compatibility export for older native callers. Controls stay
   flat and glassy: platform elevation can read as a black rectangle. */
export const CONTROL_SHADOW = Platform.select({
  ios: {},
  android: {},
  default: {},
});

/** The CTA's bloom — retired with every other glow. Empty on every platform. */
export const CTA_SHADOW = {} as const;
