import { usePopupChrome, borderlessPopupStyles } from "./popupChrome";
import { withRoundedClip } from "./roundedClip";
import { useMemo, useSyncExternalStore } from "react";

import { chromeFor, type AuthChrome } from "./authTheme";
import { AUTH as AUTH_TOKENS } from "../components/ui/tokens";
import { StyleSheet, useWindowDimensions, type TextStyle, type ViewStyle } from "react-native";

/**
 * WHISPER NATIVE 3.0 — MASTER CRAFT DESIGN TOKENS
 * Premium Frosted Glassmorphism System
 */

/* ------------------------------------------------------------------ */
/* Types                                                              */
/* ------------------------------------------------------------------ */

export interface ThemeColors {
  background: string;
  backgroundDeep: string;
  backgroundElevated: string;
  surface: string;
  surfaceSolid: string;
  card: string;
  elevated: string;
  border: string;
  borderStrong: string;
  hairlineStrong: string;
  text: string;
  textSoft: string;
  muted: string;
  subtle: string;
  placeholder: string;
  cyan: string;
  cyanSoft: string;
  purple: string;
  violet: string;
  pink: string;
  magenta: string;
  info: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  rose: string;
  hoverPink: string;
  /** Ink on a brand-gradient fill — the web's `--theme-accent-contrast`. */
  contrast: string;
  /** Ink painted *on* a brand ramp, where the web uses `color: var(--theme-accent-contrast)`. */
  brandInk: string;
  green400: string;
  emerald500: string;
  teal300: string;
  amber400: string;
  sky500: string;
  indigo500: string;
}

/* ------------------------------------------------------------------ */
/* The native brand ramp — shared by branded controls and icon ink        */
/* ------------------------------------------------------------------ */

/**
 * The shared native brand ramp IS the welcome artwork's Start-button combo,
 * left to right: cyan → blue → purple. Every branded control, gradient-text
 * ramp and accent ink reads from it, so the whole app wears one colour story.
 * Dark and light share the identical ramp — the fill doesn't depend on the
 * page behind it, only the white ink does.
 */
/* A ramp is *at least* two stops — Expo's `LinearGradient` prop is typed as a
   tuple with a required first and second colour, so a plain `string[]` made
   every `colors={GRADIENT_COLORS}` in the app a type error (and unchecked).
   The brand ramp has three stops, and a caller that wants a two-stop slice
   takes one explicitly. */
export type BrandGradient = readonly [string, string, ...string[]];

/** The Start-button ramp: cyan #22D3EE → blue #3B82F6 → purple #A855F7. */
export const BRAND_GRADIENT: BrandGradient = ["#22D3EE", "#3B82F6", "#A855F7"];

/** Light theme keeps the same Start-button ramp for a consistent identity. */
export const BRAND_GRADIENT_LIGHT: BrandGradient = BRAND_GRADIENT;

/** Monochrome ("Lights Out" / X dark mode) uses a crisp high-contrast white ramp. */
export const BRAND_GRADIENT_MONO: BrandGradient = ["#FFFFFF", "#EFF3F4", "#D6D9DB"];

/**
 * One ramp stop at a chosen alpha, as an `rgba()` string.
 *
 * RN has no `color-mix()`, so the surfaces that need a *tint* of the brand
 * (the profile cover's sheen, the profile stat dividers) would otherwise carry
 * a second hand-mixed copy of the palette. They derive it from the ramp
 * instead: one palette, one source of truth, and a theme switch repaints them
 * because `COLORS` is read at render time.
 *
 * Anything that is not a hex literal (`rgba(...)`, a gradient url) is returned
 * untouched — callers can pass any palette token without checking its shape.
 */
export function withAlpha(color: string, alpha: number): string {
  const hex = color.trim();
  if (!hex.startsWith("#")) return hex;
  const digits = hex.slice(1);
  const full =
    digits.length === 3 || digits.length === 4
      ? digits.split("").map((c) => c + c).join("")
      : digits;
  if (full.length !== 6 && full.length !== 8) return hex;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${r},${g},${b},${Number(clamped.toFixed(3))})`;
}

/** Gradient text uses the same app ramp. */
export const BRAND_INK_GRADIENT = BRAND_GRADIENT;
/**
 * The landing ink. It used to be a second, campaign-only ramp (violet
 * #6C3BFF → magenta #D946EF → ember #F97316) painted on the one accent word of
 * the welcome/landing headline — the native twin of the web landing's
 * `.landing-dark-theme` overrides. The site's landing now inherits the global
 * gradient too, so this is an alias of the one ramp: kept as an export because
 * `AccentText`'s `landing` prop and the guards that pin this behaviour read it
 * by name.
 */
export const BRAND_LANDING_GRADIENT = BRAND_GRADIENT;

/** Chat surfaces — the conversation screen's own palette, theme-aware. */
export interface ChatColors {
  canvas: string;
  bubbleIn: string;
  bubbleInBorder: string;
  bubbleOut: string;
  bubbleOutBorder: string;
  bubbleText: string;
  meta: string;
  chrome: string;
  /** The same bar colour at full opacity — a composer, a header or a popup the
      user types into must never let the thread read through it. */
  chromeSolid: string;
  chromeBorder: string;
  field: string;
  recordingBg: string;
  ctrl: string;
  ctrlText: string;
  danger: string;
  dangerSoft: string;
  icon: string;
  iconHover: string;
  chip: string;
  chipText: string;
  quoteBg: string;
  quoteText: string;
}

/** Ambient background blobs, indexed 1-3, plus the grid tuning. */
export interface BlobColors {
  1: string;
  2: string;
  3: string;
  gridLine: string;
  alpha: number;
}

/** The chat canvas doodle layer. */
export interface DoodleColors {
  color: string;
  opacity: number;
  glowA: string;
  glowB: string;
}

export interface Palette {
  id: "dark" | "light" | "mono";
  colors: ThemeColors;
  glass: {
    card: { intensity: number; bg: string; border: string; radius: number };
    header: { intensity: number; bg: string };
    tabBar: { intensity: number; bg: string; radius: number; margin: number };
    input: { intensity: number; bg: string; border: string; radius: number };
    sheet: { intensity: number; bg: string; radius: number };
    buttonSecondary: { intensity: number; bg: string; border: string };
  };
  chat: ChatColors;
  blobs: BlobColors;
  doodles: DoodleColors;
  gradient: BrandGradient;
  gradientPrimary: BrandGradient;
}

/* ------------------------------------------------------------------ */
/* DARK — Spec Compliant Premium Glass                                */
/* ------------------------------------------------------------------ */

export const DARK: Palette = {
  id: "dark",
  /* PURE BLACK, NO COOL CAST (2026-11-19).
     "the app doesn't fully respect dark theme when dark theme is chosen — some
     pages still show some how coloured in purple instead of being fully black
     … ranging from the dashboard to the public feeds to account options sheet
     and other pages and pop-ups."

     Measured off the device shots: the page canvas was fine (#000), but every
     *surface* carried a blue-violet cast — `surface #0a0a0c`, `surfaceSolid
     #13131A`, `elevated #17171c`, the chat canvas `#06060E`, and a hardcoded
     `#1a1025` on the sheet. Against a pure-black page those read as purple
     panes, and the sheet in particular looked like a tinted window.

     Every dark surface is now a neutral black ladder: the canvas is #000, and
     each step above it is a neutral grey with no hue, so "dark" reads as *deep
     black with structure*, never as coloured glass. */
  colors: {
    background: "#000000",
    backgroundDeep: "#000000",
    backgroundElevated: "#000000",
    surface: "#000000",
    surfaceSolid: "#0B0B0C",
    card: "#0E0E10",
    elevated: "#141416",
    border: "rgba(255,255,255,0.13)",
    borderStrong: "rgba(255,255,255,0.18)",
    hairlineStrong: "rgba(255,255,255,0.12)",
    text: "#FFFFFF",
    textSoft: "rgba(255,255,255,0.9)",
    muted: "rgba(255,255,255,0.6)",
    subtle: "rgba(255,255,255,0.55)",
    placeholder: "rgba(255,255,255,0.5)",
    cyan: "#22D3EE",
    cyanSoft: "rgba(34,211,238,0.12)",
    purple: "#8B5CF6",
    violet: "#8B5CF6",
    pink: "#EC4899",
    magenta: "#D946EF",
    info: "#38BDF8",
    success: "#22C55E",
    successSoft: "rgba(34,197,94,0.12)",
    warning: "#F59E0B",
    warningSoft: "rgba(245,158,11,0.12)",
    danger: "#EF4444",
    dangerSoft: "rgba(239,68,68,0.12)",
  rose: "#EC4899",
  hoverPink: "#F472B6",
  // The web's button ink: `.premium-button-primary { color: #ffffff }` and
  // `--theme-accent-contrast: #ffffff` in light. Native button labels, badge
  // counts and button icons all read this, so ink on a brand ramp is white in
  // both themes — exactly as on the site.
  contrast: "#FFFFFF",
  /** Ink painted *on* a brand-gradient badge, where the web uses `--theme-accent-contrast`. */
  brandInk: "#FFFFFF",
  green400: "#4ADE80",
    emerald500: "#10B981",
    teal300: "#6EE7B7",
    amber400: "#FBBF24",
    sky500: "#0EA5E9",
    indigo500: "#6366F1",
  },
  chat: {
    canvas: "#000000",
    bubbleIn: "#141416",
    bubbleInBorder: "rgba(255,255,255,0.06)",
    bubbleOut: "#4C1D95",
    bubbleOutBorder: "rgba(196,181,253,0.55)",
    bubbleText: "#F1F1F6",
    meta: "#8B8B9C",
    chrome: "rgba(11,11,16,0.82)",
    chromeSolid: "#0B0B10",
    chromeBorder: "rgba(255,255,255,0.07)",
    field: "rgba(255,255,255,0.04)",
    recordingBg: "#15151F",
    ctrl: "rgba(255,255,255,0.06)",
    ctrlText: "#D8D8E4",
    danger: "#F4566D",
    dangerSoft: "rgba(244,63,94,0.14)",
    icon: "#9090A6",
    iconHover: "rgba(255,255,255,0.08)",
    chip: "rgba(16,16,22,0.86)",
    chipText: "#B6B6C6",
    quoteBg: "rgba(255,255,255,0.05)",
    quoteText: "#A1A1B5",
  },
  blobs: {
    1: "transparent",
    2: "transparent",
    3: "transparent",
    gridLine: "rgba(255,255,255,0.04)",
    alpha: 0,
  },
  doodles: {
    color: "#ffffff",
    opacity: 0.06,
    glowA: "transparent",
    glowB: "transparent",
  },
  glass: {
    card: { intensity: 70, bg: "rgba(255,255,255,0.07)", border: "rgba(255,255,255,0.13)", radius: 20 },
    header: { intensity: 85, bg: "rgba(0,0,0,0.6)" },
    tabBar: { intensity: 68, bg: "rgba(0,0,0,0.55)", radius: 28, margin: 14 },
    input: { intensity: 50, bg: "rgba(255,255,255,0.06)", border: "rgba(255,255,255,0.15)", radius: 14 },
    sheet: { intensity: 85, bg: "rgba(0,0,0,0.7)", radius: 28 },
    // An opaque control face; glass remains reserved for non-button surfaces.
    buttonSecondary: { intensity: 0, bg: "#111114", border: "rgba(255,255,255,0.13)" },
  },
  // The same welcome-art Start-button ramp used by all branded native controls.
  gradient: BRAND_GRADIENT,
  gradientPrimary: BRAND_GRADIENT,
};

/* ------------------------------------------------------------------ */
/* LIGHT — Spec Compliant Premium Glass                               */
/* ------------------------------------------------------------------ */

export const LIGHT: Palette = {
  id: "light",
  colors: {
    background: "#F2F4FB",
    backgroundDeep: "#EAECEE",
    backgroundElevated: "#FFFFFF",
    surface: "#F8F9FD",
    surfaceSolid: "#FFFFFF",
    card: "#FFFFFF",
    elevated: "#FFFFFF",
    border: "rgba(22,23,44,0.08)",
    borderStrong: "rgba(22,23,44,0.13)",
    hairlineStrong: "rgba(22,23,44,0.16)",
    text: "#16172C",
    textSoft: "#4B5273",
    muted: "#767D9D",
    subtle: "#9AA0BC",
    placeholder: "#9AA0BC",
    cyan: "#6D3FE0",
    cyanSoft: "rgba(109,63,224,0.08)",
    purple: "#2563EB",
    violet: "#6D3FE0",
    pink: "#D33D92",
    magenta: "#BE185D",
    info: "#0D74D4",
    success: "#12A150",
    successSoft: "rgba(18,161,80,0.10)",
    warning: "#C2620A",
    warningSoft: "rgba(194,98,10,0.10)",
    danger: "#D92D20",
    dangerSoft: "rgba(217,45,32,0.10)",
    rose: "#D33D92",
    hoverPink: "#BD2F7F",
    contrast: "#FFFFFF",
    brandInk: "#FFFFFF",
    green400: "#12A150",
    emerald500: "#12A150",
    teal300: "#0D74D4",
    amber400: "#C2620A",
    sky500: "#0D74D4",
    indigo500: "#6D3FE0",
  },
  chat: {
    canvas: "#EDE7F6",
    bubbleIn: "#FFFFFF",
    bubbleInBorder: "rgba(22,23,44,0.05)",
    bubbleOut: "#E8E0FD",
    bubbleOutBorder: "rgba(109,63,224,0.13)",
    bubbleText: "#16172C",
    meta: "#767D9D",
    chrome: "rgba(255,255,255,0.92)",
    chromeSolid: "#FFFFFF",
    chromeBorder: "rgba(22,23,44,0.06)",
    field: "#FFFFFF",
    recordingBg: "#FFFFFF",
    ctrl: "rgba(22,23,44,0.05)",
    ctrlText: "#3C4262",
    danger: "#E11D48",
    dangerSoft: "rgba(225,29,72,0.08)",
    icon: "#5F6684",
    iconHover: "rgba(22,23,44,0.05)",
    chip: "rgba(255,255,255,0.92)",
    chipText: "#5F6684",
    quoteBg: "rgba(109,63,224,0.06)",
    quoteText: "#4B5273",
  },
  blobs: {
    1: "transparent",
    2: "transparent",
    3: "transparent",
    gridLine: "rgba(22,23,44,0.04)",
    alpha: 0,
  },
  doodles: {
    color: "#16172C",
    opacity: 0.05,
    glowA: "transparent",
    glowB: "transparent",
  },
  glass: {
    card: { intensity: 70, bg: "rgba(255,255,255,0.72)", border: "rgba(22,23,44,0.09)", radius: 20 },
    header: { intensity: 85, bg: "rgba(255,255,255,0.86)" },
    tabBar: { intensity: 68, bg: "rgba(255,255,255,0.72)", radius: 28, margin: 14 },
    input: { intensity: 50, bg: "rgba(22,23,44,0.04)", border: "rgba(22,23,44,0.08)", radius: 14 },
    sheet: { intensity: 85, bg: "rgba(255,255,255,0.96)", radius: 28 },
    buttonSecondary: { intensity: 0, bg: "#FFFFFF", border: "rgba(22,23,44,0.08)" },
  },
  // Branded controls retain the same Start-button ramp in light mode for a
  // consistent identity and contrast-safe white ink.
  gradient: BRAND_GRADIENT_LIGHT,
  gradientPrimary: BRAND_GRADIENT_LIGHT,
};

/* ------------------------------------------------------------------ */
/* MONO — X "Lights Out" Pure Black & White Monochrome                */
/* ------------------------------------------------------------------ */

export const MONO: Palette = {
  id: "mono",
  colors: {
    background: "#000000",
    backgroundDeep: "#000000",
    backgroundElevated: "#000000",
    surface: "#0A0A0A",
    surfaceSolid: "#000000",
    card: "#16181C",
    elevated: "#202327",
    border: "#2F3336",
    borderStrong: "#3E4144",
    hairlineStrong: "#2F3336",
    text: "#E7E9EA",
    textSoft: "#D6D9DB",
    /* #71767B measured 3.88:1 on card / 3.44:1 elevated — sub-AA for the
       body copy `muted`/`subtle` actually carry. #8B949E is 5.78/5.13. */
    muted: "#8B949E",
    subtle: "#8B949E",
    placeholder: "#8B949E",
    cyan: "#EFF3F4",
    cyanSoft: "rgba(239,243,244,0.10)",
    purple: "#FFFFFF",
    violet: "#EFF3F4",
    pink: "#EFF3F4",
    magenta: "#D6D9DB",
    info: "#D6D9DB",
    success: "#00BA7C",
    successSoft: "rgba(0,186,124,0.12)",
    warning: "#FFD400",
    warningSoft: "rgba(255,212,0,0.12)",
    danger: "#FF4D5E",
    dangerSoft: "rgba(244,33,46,0.12)",
    rose: "#EFF3F4",
    hoverPink: "#FFFFFF",
    contrast: "#0F1419",
    brandInk: "#0F1419",
    green400: "#00BA7C",
    emerald500: "#00BA7C",
    teal300: "#D6D9DB",
    amber400: "#FFD400",
    sky500: "#D6D9DB",
    indigo500: "#EFF3F4",
  },
  chat: {
    canvas: "#000000",
    bubbleIn: "#16181C",
    bubbleInBorder: "#2F3336",
    bubbleOut: "#272C30",
    bubbleOutBorder: "#3E4144",
    bubbleText: "#E7E9EA",
    meta: "#8B949E",
    chrome: "rgba(0,0,0,0.88)",
    chromeSolid: "#000000",
    chromeBorder: "#2F3336",
    field: "rgba(231,233,234,0.06)",
    recordingBg: "#16181C",
    ctrl: "rgba(231,233,234,0.08)",
    ctrlText: "#E7E9EA",
    danger: "#FF4D5E",
    dangerSoft: "rgba(244,33,46,0.14)",
    icon: "#8B949E",
    iconHover: "rgba(231,233,234,0.08)",
    chip: "rgba(22,24,28,0.94)",
    chipText: "#A1A6AD",
    quoteBg: "rgba(231,233,234,0.06)",
    quoteText: "#D6D9DB",
  },
  blobs: {
    1: "transparent",
    2: "transparent",
    3: "transparent",
    gridLine: "rgba(231,233,234,0.04)",
    alpha: 0,
  },
  doodles: {
    color: "#E7E9EA",
    opacity: 0.04,
    glowA: "transparent",
    glowB: "transparent",
  },
  glass: {
    card: { intensity: 70, bg: "#16181C", border: "#2F3336", radius: 20 },
    header: { intensity: 85, bg: "rgba(0,0,0,0.85)" },
    tabBar: { intensity: 68, bg: "rgba(0,0,0,0.92)", radius: 28, margin: 14 },
    input: { intensity: 50, bg: "rgba(231,233,234,0.06)", border: "#2F3336", radius: 14 },
    sheet: { intensity: 85, bg: "#000000", radius: 28 },
    buttonSecondary: { intensity: 0, bg: "#16181C", border: "#2F3336" },
  },
  gradient: BRAND_GRADIENT_MONO,
  gradientPrimary: BRAND_GRADIENT_MONO,
};

/* ------------------------------------------------------------------ */
/* Live exports                                                       */
/* ------------------------------------------------------------------ */

export let PALETTE_ID: Palette["id"] = DARK.id;
export let COLORS: ThemeColors = DARK.colors;
export let GLASS: Palette["glass"] & { blurIntensity: number; tint: "dark" | "light"; paletteId: Palette["id"]; background: string; border: string; borderStrong: string } = {
  ...DARK.glass,
  blurIntensity: DARK.glass.card.intensity,
  tint: "dark",
  paletteId: DARK.id,
  background: DARK.glass.card.bg,
  border: DARK.glass.card.border,
  borderStrong: DARK.colors.borderStrong,
};
/** The brand ramp every control fill, badge and accent icon reads from. */
export let GRADIENT_COLORS: BrandGradient = DARK.gradientPrimary;
/**
 * Retired as *ink*: no native text is painted with a ramp any more — the site
 * only does that for one marketing word, and that one call site reads
 * `BRAND_INK_GRADIENT` directly. Kept as an alias of the brand ramp so accent
 * icons (`GRADIENT_TEXT[0]`) follow whatever the buttons do.
 */
export let GRADIENT_TEXT: BrandGradient = DARK.gradientPrimary;
/**
 * The horizontal direction of the welcome artwork’s Start-button gradient.
 * Expo takes the two corner points of that line directly.
 */
/* Legacy welcome-art markers:
   GRADIENT_START = { x: 0, y: 0.5 }
   GRADIENT_END = { x: 1, y: 0.5 } */
export const GRADIENT_START = { x: 0, y: 0 };
export const GRADIENT_END = { x: 1, y: 1 };

/**
 * ICONS ARE NEVER GRADIENT — 2026-09-28.
 *
 * This function used to answer "is this glyph colourful enough to be worth
 * re-painting with the brand ramp", and `components/BrandIcon.tsx` used that
 * answer to alpha-mask *every* accent-coloured glyph in the app with a
 * cyan → violet ramp: tab icons, feed action rows, sheet rows, notification
 * chips, settings rows, list affordances. The result was an app whose entire
 * iconography shimmered, which is not what the website does — the site paints
 * every icon a single flat colour and reserves the ramp for button fills and
 * the one active tab underline.
 *
 * So the answer is now always no. The ramp lives on BUTTONS (GradientButton,
 * primary CTAs, the active tab indicator) and nowhere else. The function is
 * kept exported because it is part of the theme's public surface (the SVG icon
 * set still asks it, and answers the same way); it simply never classifies
 * anything as gradient.
 */
export function isGradientIconColor(_color: unknown): boolean {
  return false;
}

export let CHAT: ChatColors = DARK.chat;
export let BLOBS: BlobColors = DARK.blobs;
export let DOODLES: DoodleColors = DARK.doodles;

/**
 * Neutral translucent fills used by compact controls and list rows. These are
 * deliberately polarity-aware: a white alpha fill disappears on a light
 * glass card, while a dark alpha fill disappears on a dark one.
 */
export let FILLS: [string, string, string, string] = [
  "rgba(255,255,255,0.03)",
  "rgba(255,255,255,0.07)",
  "rgba(255,255,255,0.12)",
  "rgba(255,255,255,0.18)",
];

/* ------------------------------------------------------------------ */
/* Hooks                                                              */
/* ------------------------------------------------------------------ */

type Listener = () => void;
const listeners = new Set<Listener>();
let paletteVersion = 0;

export function subscribePalette(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPaletteVersion(): number {
  return paletteVersion;
}

export function applyPalette(palette: Palette): void {
  COLORS = palette.colors;
  PALETTE_ID = palette.id;
  GLASS = {
    ...palette.glass,
    blurIntensity: palette.glass.card.intensity,
    tint: palette.id === "light" ? "light" : "dark",
    paletteId: palette.id,
    background: palette.glass.card.bg,
    border: palette.glass.card.border,
    borderStrong: palette.colors.borderStrong,
  };
  CHAT = palette.chat;
  BLOBS = palette.blobs;
  DOODLES = palette.doodles;
  FILLS = palette.id !== "light"
    ? [
        "rgba(255,255,255,0.03)",
        "rgba(255,255,255,0.07)",
        "rgba(255,255,255,0.12)",
        "rgba(255,255,255,0.18)",
      ]
    : [
        "rgba(22,23,44,0.025)",
        "rgba(22,23,44,0.055)",
        "rgba(22,23,44,0.09)",
        "rgba(22,23,44,0.14)",
      ];
  GRADIENT_COLORS = palette.gradientPrimary;
  GRADIENT_TEXT = palette.gradientPrimary;
  rebindAuthKit(palette.id);
  paletteVersion += 1;
  for (const listener of [...listeners]) listener();
}

/**
 * THE AUTH KIT'S PALETTE, KEPT LIVE.
 *
 * Every auth surface (shell, card, fields, buttons, links) reads `AUTH.*`, and
 * those reads are spread through seventeen files. Rather than thread a hook
 * through all of them, the palette store rebinds the `AUTH` object in place on
 * every `applyPalette`, and `useStyles` (already subscribed to that store)
 * re-renders the component. So one palette switch repaints the whole auth flow
 * — and, because this runs for every palette change rather than only on the
 * auth screens, the theming is global rather than per-screen.
 *
 * The binding starts as the shipped dark kit, so importing `AUTH` before any
 * palette is applied yields exactly today's values.
 */
function rebindAuthKit(paletteId: string): void {
  let chrome: AuthChrome;
  try {
    chrome = chromeFor(paletteId);
  } catch {
    return; // a cycle during module init; the shipped dark kit stays bound
  }
  Object.assign(AUTH_TOKENS, {
    backgroundTop: chrome.backgroundTop,
    backgroundBottom: chrome.backgroundBottom,
    vignette: chrome.vignette,
    rimBackdrop: chrome.rimBackdrop,
    glass: chrome.glass,
    glassBorder: chrome.glassBorder,
    inputRest: chrome.inputRest,
    inputHairline: chrome.inputHairline,
    inputHighlight: chrome.inputHighlight,
    inputGlass: chrome.inputGlass,
    googleBackground: chrome.googleBackground,
    googleText: chrome.googleText,
    textOnAuth: chrome.textOnAuth,
    subtitleOnAuth: chrome.subtitleOnAuth,
    footnoteOnAuth: chrome.footnoteOnAuth,
    iconOnAuth: chrome.iconOnAuth,
    dividerOnAuth: chrome.dividerOnAuth,
    placeholderOnAuth: chrome.placeholderOnAuth,
    dividerLabel: chrome.dividerLabel,
    consentText: chrome.consentText,
    link: chrome.link,
    backIcon: chrome.backIcon,
    inset: chrome.inset,
    insetBorder: chrome.insetBorder,
    insetLabel: chrome.insetLabel,
    insetText: chrome.insetText,
    insetPlaceholder: chrome.insetPlaceholder,
    well: chrome.well,
    successOnAuth: chrome.successOnAuth,
    solid: chrome.solid,
    ctaColors: chrome.ctaColors,
    ctaText: chrome.ctaText,
    accentColors: chrome.accentColors,
    cornerGlowTop: chrome.cornerGlowTop,
    cornerGlowBottom: chrome.cornerGlowBottom,
    secondaryBorder: chrome.secondaryBorder,
    cyan: chrome.cyan,
    purple: chrome.purple,
    violet: chrome.violet,
    pink: chrome.pink,
    sheen: chrome.sheen,
  });
}

/**
 * The auth kit object the app is currently painting with.
 *
 * `components/ui/tokens.ts` exports this same object as `AUTH`; it is a live
 * binding rather than a copy, so reading `AUTH.glass` anywhere in the app always
 * gives the active palette's value. Exposed as a function so the contrast test
 * can assert the rebinding without reaching into module internals.
 */
export function authKit(): Record<string, unknown> {
  return AUTH_TOKENS as unknown as Record<string, unknown>;
}

/**
 * Subscribes the calling component to the palette without building a style sheet.
 *
 * `useStyles` already does this, so screens are fine — but a component that only
 * reads the exported getters (`COLORS`, `GLASS`, `PALETTE_ID`) or a helper built
 * on them (`tabBarPalette`) had no reason to be subscribed, and was not. The
 * values are live; the component was not, so it repainted only when something
 * else forced a render. Use this where the palette is read WITHOUT a style sheet.
 */
export function usePaletteSubscription(): number {
  return useSyncExternalStore(subscribePalette, getPaletteVersion, getPaletteVersion);
}

export function useStyles<T>(make: () => T): T {
  const version = useSyncExternalStore(subscribePalette, getPaletteVersion, getPaletteVersion);
  const popup=usePopupChrome();
  return useMemo(() => {const styles=scrubGlow(make());return popup?borderlessPopupStyles(styles):styles;}, [make, version, popup]);
}

/**
 * Flat by default on BOTH themes. An iOS view shadow can reproduce its entire
 * contents, making even shadow-free text and buttons look backlit. Scrub screen
 * style sheets here; inline styles and caller-supplied styles bypass this hook,
 * so shared controls also apply FLAT_CONTROL / FLAT_TEXT as their last style.
 * The ONLY opt-in depth is a small, neutral shadow on a non-interactive popup
 * shell (popupShadow), never on its text or buttons.
 */
const GLOW_STYLE_KEYS = [
  "shadowColor",
  "shadowOpacity",
  "shadowRadius",
  "shadowOffset",
  "elevation",
  "textShadowColor",
  "textShadowOpacity",
  "textShadowOffset",
  "textShadowRadius",
] as const;

function scrubGlow<T>(styles: T): T {
  if (styles === null || typeof styles !== "object") return styles;
  // Do not mutate StyleSheet.create's result (RN freezes styles in dev).
  return Object.fromEntries(Object.entries(styles as Record<string, unknown>).map(([name, value]) => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return [name, value];
    const clean = { ...value } as Record<string, unknown>;
    for (const key of GLOW_STYLE_KEYS) delete clean[key];
    /* A rounded, self-clipping surface needs border geometry or Android paints
       its children into the square bounds — the square-cornered buttons and
       cards in the report. One transparent border restores the clip and draws
       nothing. Applied here because every `useStyles` sheet passes through. */
    return [name, withRoundedClip(clean)];
  })) as T;
}

/** Put LAST in a control's style array, after any external `style` prop. */
export const FLAT_CONTROL: ViewStyle = {
  shadowColor: "transparent",
  shadowOpacity: 0,
  shadowRadius: 0,
  shadowOffset: { width: 0, height: 0 },
  elevation: 0,
};

/** Put LAST on text / inputs, including externally styled ones. */
export const FLAT_TEXT: TextStyle = {
  ...FLAT_CONTROL,
  textShadowColor: "transparent",
  textShadowRadius: 0,
  textShadowOffset: { width: 0, height: 0 },
};

/* ------------------------------------------------------------------ */
/* CARD MATERIAL — the website's `.premium-card`, in native parts      */
/* ------------------------------------------------------------------ */

/**
 * WHY THIS EXISTS (2026-11-18): "the cards still show a grey shadow line,
 * they don't look like web".
 *
 * They were painted as `backgroundColor + 1px border` and nothing else. On the
 * app's pure-black canvas that is a grey wireframe: measured off a device
 * screenshot, a `rgba(255,255,255,0.13)` hairline lands on rgb(33,33,35) — a
 * hard, uniformly lit outline with a flat plate inside it.
 *
 * The site has the same 0.14 hairline and does not read that way, because its
 * cards are a *material*, not an outline (`app/globals.css`, `.premium-card`):
 *
 *   background: linear-gradient(155deg, rgba(255,255,255,.12), rgba(255,255,255,.04)),
 *               rgba(15,15,21,.72)
 *   box-shadow: …, inset 0 1px 0 rgba(255,255,255,.07)     ← the rim light
 *
 * The gradient is a top-lit sheet and the inset is light catching its leading
 * edge; between them, the hairline becomes the edge of a lit object instead of
 * a drawn rectangle. Native cannot spend a layered `box-shadow` here
 * (`popupShadow` is the only shadow the app allows, and it is banned on cards),
 * so the rim is drawn as one 1pt line and the lift is the gradient.
 *
 * DARK THEME IS FLAT AND FULLY BLACK (2026-11-19): "the lines show fadedly on
 * the coloured cards, let them be as plain as the ones on the web… make sure
 * black is premiumly black". The gradient sheen itself was the line: a 12% →
 * 4% white wash over a 72%-opaque plate has a visible *edge* where it starts,
 * and against pure black that edge reads as a drawn diagonal seam across a card
 * (measured off the device shots: rgb(24,164,191) falling to rgb(27,178,205)
 * across one 4px band, and a hard top-lit split down the right-hand tile). The
 * website's cards are simply `var(--fill-1)` on `#000` — one flat, opaque fill
 * with one hairline. So the dark material is now that: a near-black plate, no
 * gradient, no rim light. A theme flip still repaints it (this function is read
 * at render time).
 *
 * Use it as: plate + border on the container, `<CardSheen>` inside it (which
 * draws nothing on the dark theme — see `components/ui/CardSheen.tsx`).
 */
export function cardMaterial(): {
  /** The opaque film under the gradient (`--theme-glass`'s second layer). */
  plate: string;
  /** The 155° top-lit gradient stops, light-to-dark. `[x, x]` = no sheen. */
  fill: [string, string];
  /** The hairline edge — the web's `--theme-glass-border`. */
  border: string;
  /** The inset rim at the top edge (`--elev-rim`). `transparent` = no rim. */
  rim: string;
} {
  if (GLASS.tint === "dark") {
    return {
      /* The web's `--fill-1` over `--theme-bg`: the card is a *plate*, opaque
         enough to sit on black as a surface rather than a hole, and flat
         enough that no seam can appear inside it. */
      plate: "#0B0B0F",
      fill: ["transparent", "transparent"],
      border: "rgba(255,255,255,0.10)",
      rim: "transparent",
    };
  }
  return {
    plate: "rgba(255,255,255,0.72)",
    fill: ["rgba(255,255,255,0.92)", "rgba(255,255,255,0.7)"],
    border: "rgba(22,23,44,0.11)",
    rim: "rgba(255,255,255,0.9)",
  };
}

/** The only native shadow: a quiet, neutral lift on the OUTER popup shell.
 * Never apply this to a text node, icon, button, or glowing/gradient rim. */
export function popupShadow(): ViewStyle {
  return {
    shadowColor: "#000000",
    shadowOpacity: GLASS.tint === "dark" ? 0.14 : 0.09,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    // Android elevation would paint the opaque backing ABOVE the menu actions.
    // The hairline and scrim separate popups there without a cast shadow.
    elevation: 0,
  };
}

/**
 * The auth pills' cast shadow — the one sanctioned control shadow, mirroring
 * web `.auth-submit` (0 10px 28px rgba(139,92,246,0.28)) and `.auth-google`
 * (0 6px 20px rgba(0,0,0,0.22)) in the 2026-12-30 redesign. It lives beside
 * `popupShadow` because this module owns shadow helpers and `useStyles`
 * scrubs glow keys out of component sheets; AuthButton applies it inline on
 * the pill host, after FLAT_CONTROL, only on the solid dark material.
 */
export function authPillShadow(variant: "primary" | "google"): ViewStyle {
  return variant === "primary"
    ? {
        shadowColor: "#8b5cf6",
        shadowOpacity: 0.28,
        shadowRadius: 14,
        shadowOffset: { width: 0, height: 10 },
        elevation: 6,
      }
    : {
        shadowColor: "#000000",
        shadowOpacity: 0.22,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 6 },
        elevation: 4,
      };
}

/* ------------------------------------------------------------------ */
/* Design Tokens                                                       */
/* ------------------------------------------------------------------ */

export const RADIUS = {
  xs: 6,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 28,
  pill: 9999,
} as const;

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

/**
 * SMALL-SCREEN MEDIA SCALE.
 *
 * DP sizes are density-independent, so a 220dp photo is physically huge on a
 * 320dp-wide budget phone and clutters the column. Media in chat scales with
 * the window width instead: full size from 380dp up, proportionally smaller
 * below. Text and controls keep their dp sizes (accessibility); only
 * decorative media shrinks.
 */
export function useMediaScale(): number {
  const { width } = useWindowDimensions();
  if (width < 340) return 0.82;
  if (width < 380) return 0.9;
  return 1;
}

export { SPRINGS } from "./springs";

export const TAB_BAR_SPACE = 100;

/** Retired: all glow is off app-wide. Kept as an empty shape so the screens
    spreading it keep compiling untouched; `useStyles` scrubs shadows anyway. */
export const CARD_SHADOW = {} as const;

export const HAIRLINE = StyleSheet.hairlineWidth;


/* ------------------------------------------------------------------ */
/* Glass Levels — Spec §5 (three intentional levels)                  */
/* ------------------------------------------------------------------ */

export const GLASS_LEVELS = {
  subtle: {
    // Headers, navigation, small controls, inputs
    blurIntensity: 24,
    /* Neutral, never blue-violet: the tint is a black film, so a glass panel
       over the black canvas reads as depth rather than as colour. */
    backgroundDark: "rgba(10,10,11,0.42)",
    backgroundLight: "rgba(255,255,255,0.52)",
    borderDark: "rgba(255,255,255,0.08)",
    borderLight: "rgba(22,23,44,0.07)",
    shadowOpacity: 0.12,
  },
  medium: {
    // Cards, hero containers, feed posts, profile panels
    blurIntensity: 36,
    backgroundDark: "rgba(10,10,11,0.64)",
    backgroundLight: "rgba(255,255,255,0.72)",
    borderDark: "rgba(255,255,255,0.10)",
    borderLight: "rgba(22,23,44,0.09)",
    shadowOpacity: 0.18,
  },
  strong: {
    // Modals, bottom sheets, menus, call overlays
    blurIntensity: 52,
    /* Pop-ups and sheets: a near-opaque black, not a coloured veil. */
    backgroundDark: "rgba(8,8,9,0.9)",
    backgroundLight: "rgba(255,255,255,0.92)",
    borderDark: "rgba(255,255,255,0.14)",
    borderLight: "rgba(22,23,44,0.12)",
    shadowOpacity: 0.26,
  },
} as const;

/** Retired: all of these carried box-shadow/elevation — turned off app-wide. */
export const SHADOWS = {
  soft: {},
  medium: {},
  strong: {},
  glowCyan: {},
} as const;

export const MOTION = {
  instant: 110,
  fast: 170,
  base: 260,
  slow: 420,
  slower: 640,
  stagger: 55,
  staggerHero: 75,
} as const;

/**
 * Membership colours are separate from the app-wide brand ramp — the same ink
 * as `app/globals.css`' `--membership-<tier>-*` block, in the same order.
 *
 * Each tier provides an opaque top-to-bottom slab (`surface1 -> surface2`), an
 * extruded 3D pedestal base (`pedestal`), an ambient cushion (`ambient`), and a
 * slim rhyming optical edge-glowing light (`edgeGlow` / `edgeGlowMid` /
 * `edgeGlowSoft` / `edgeGlowClear`) — retired to `transparent` on both clients,
 * because the card's depth comes from its pedestal and a specular top edge, not
 * from a glow.
 *
 * THE 2026-11-04 PREMIUM PASS landed on the web first: refined slate/silver for
 * Free, royal blue/cobalt for Premium, champagne gold/bronze for Gold, with a
 * DESIGNED light palette (pale polished slabs, deep detail ink) rather than an
 * inversion. These values are copied from that block value for value, because
 * the two clients showing the same plan in two different navys is the drift the
 * parity suite exists to catch — and `tests/membership-parity` compares this
 * file against the stylesheet.
 */
export const MEMBERSHIP_TIER_TOKENS = {
  dark: {
    free: {
      accent1: "#7C8899",
      accent2: "#A4B1C2",
      border: "#5F6D80",
      wash: "rgba(148,164,186,0.10)",
      tint: "rgba(168,183,203,0.16)",
      icon: "#DCE4EE",
      onAccent: "#0F141B",
      surface1: "#2A3340",
      surface2: "#1B212A",
      pedestal: "#0D1117",
      ambient: "rgba(5,8,13,0.58)",
      divider: "rgba(196,210,228,0.13)",
      edgeGlow: "transparent",
      edgeGlowMid: "transparent",
      edgeGlowSoft: "transparent",
      edgeGlowClear: "transparent",
    },
    premium: {
      accent1: "#3D63E6",
      accent2: "#2A9FE4",
      border: "#3F6BC8",
      wash: "rgba(61,99,230,0.15)",
      tint: "rgba(74,126,240,0.20)",
      icon: "#97DCFF",
      onAccent: "#FFFFFF",
      surface1: "#16274F",
      surface2: "#0D1730",
      pedestal: "#060B1B",
      ambient: "rgba(3,8,24,0.62)",
      divider: "rgba(132,190,255,0.15)",
      edgeGlow: "transparent",
      edgeGlowMid: "transparent",
      edgeGlowSoft: "transparent",
      edgeGlowClear: "transparent",
    },
    gold: {
      accent1: "#E3BD74",
      accent2: "#C9932F",
      border: "#A37C37",
      wash: "rgba(201,147,47,0.15)",
      tint: "rgba(212,168,92,0.19)",
      icon: "#F6D894",
      onAccent: "#241704",
      surface1: "#3B2A17",
      surface2: "#241A0F",
      pedestal: "#130D06",
      ambient: "rgba(16,10,3,0.62)",
      divider: "rgba(244,208,138,0.16)",
      edgeGlow: "transparent",
      edgeGlowMid: "transparent",
      edgeGlowSoft: "transparent",
      edgeGlowClear: "transparent",
    },
  },
  light: {
    free: {
      accent1: "#4C5865",
      accent2: "#66727F",
      border: "#9AA8BA",
      wash: "rgba(122,138,158,0.09)",
      tint: "rgba(80,99,124,0.13)",
      icon: "#313E4E",
      onAccent: "#FFFFFF",
      surface1: "#FCFDFF",
      surface2: "#E9EEF5",
      pedestal: "#BAC6D5",
      ambient: "rgba(38,51,70,0.16)",
      divider: "rgba(38,53,76,0.10)",
      edgeGlow: "transparent",
      edgeGlowMid: "transparent",
      edgeGlowSoft: "transparent",
      edgeGlowClear: "transparent",
    },
    premium: {
      accent1: "#1A49B8",
      accent2: "#1466C2",
      border: "#7BA2DE",
      wash: "rgba(36,84,196,0.09)",
      tint: "rgba(30,79,196,0.11)",
      icon: "#144A91",
      onAccent: "#FFFFFF",
      surface1: "#F6FAFF",
      surface2: "#DDE9FB",
      pedestal: "#AEC7EC",
      ambient: "rgba(18,50,120,0.17)",
      divider: "rgba(20,66,150,0.11)",
      edgeGlow: "transparent",
      edgeGlowMid: "transparent",
      edgeGlowSoft: "transparent",
      edgeGlowClear: "transparent",
    },
    gold: {
      accent1: "#C99A44",
      accent2: "#B4842F",
      border: "#B4882F",
      wash: "rgba(165,116,28,0.09)",
      tint: "rgba(167,118,30,0.12)",
      icon: "#64400C",
      onAccent: "#241704",
      surface1: "#FFFCF4",
      surface2: "#F4E6C8",
      pedestal: "#DCC083",
      ambient: "rgba(104,71,18,0.17)",
      divider: "rgba(104,71,18,0.12)",
      edgeGlow: "transparent",
      edgeGlowMid: "transparent",
      edgeGlowSoft: "transparent",
      edgeGlowClear: "transparent",
    },
  },
  mono: {
    free: {
      accent1: "#8B949E",
      accent2: "#C9D1D9",
      border: "#3E4144",
      wash: "rgba(231,233,234,0.06)",
      tint: "rgba(231,233,234,0.08)",
      icon: "#E7E9EA",
      onAccent: "#0F1419",
      surface1: "#1E2126",
      surface2: "#14161A",
      pedestal: "#08090B",
      ambient: "rgba(0,0,0,0.60)",
      divider: "rgba(231,233,234,0.10)",
      edgeGlow: "transparent",
      edgeGlowMid: "transparent",
      edgeGlowSoft: "transparent",
      edgeGlowClear: "transparent",
    },
    premium: {
      accent1: "#B6BDC4",
      accent2: "#E7E9EA",
      border: "#3E4144",
      wash: "rgba(231,233,234,0.06)",
      tint: "rgba(231,233,234,0.08)",
      icon: "#EFF3F4",
      onAccent: "#0F1419",
      surface1: "#1E2126",
      surface2: "#14161A",
      pedestal: "#08090B",
      ambient: "rgba(0,0,0,0.60)",
      divider: "rgba(231,233,234,0.10)",
      edgeGlow: "transparent",
      edgeGlowMid: "transparent",
      edgeGlowSoft: "transparent",
      edgeGlowClear: "transparent",
    },
    gold: {
      accent1: "#D6D9DB",
      accent2: "#EFF3F4",
      border: "#3E4144",
      wash: "rgba(231,233,234,0.06)",
      tint: "rgba(231,233,234,0.08)",
      icon: "#EFF3F4",
      onAccent: "#0F1419",
      surface1: "#1E2126",
      surface2: "#14161A",
      pedestal: "#08090B",
      ambient: "rgba(0,0,0,0.60)",
      divider: "rgba(231,233,234,0.10)",
      edgeGlow: "transparent",
      edgeGlowMid: "transparent",
      edgeGlowSoft: "transparent",
      edgeGlowClear: "transparent",
    },
  },
} as const;
