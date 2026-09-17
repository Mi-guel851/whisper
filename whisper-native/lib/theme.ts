import { useMemo, useSyncExternalStore } from "react";
import { Platform } from "react-native";

/**
 * WHISPER NATIVE 2.0 — MASTER CRAFT DESIGN TOKENS
 * Premium Dark Glassmorphism System
 *
 * Sections 4-9 of the Master Craft spec implemented as code:
 * - Premium dark: near-black base, deep charcoal, very dark navy blue undertones
 * - Controlled accents: cyan/blue, violet/purple, magenta sparse
 * - White/off-white typography, muted gray secondary
 * - Glass levels 1/2/3 with performance-first rendering
 * - Centralized tokens for radii, spacing, typography, shadows, blur, animation
 *
 * Every screen background is #000000 in dark — the web's own --theme-bg —
 * and #f2f4fb in light. Every primary button is the accent gradient; every
 * card is a dark translucent pane over a blur. Those rules are constants.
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
  contrast: string;
  green400: string;
  emerald500: string;
  teal300: string;
  amber400: string;
  sky500: string;
  indigo500: string;
}

export interface ChatColors {
  canvas: string;
  bubbleIn: string;
  bubbleInBorder: string;
  bubbleOut: string;
  bubbleOutBorder: string;
  bubbleText: string;
  meta: string;
  chrome: string;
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

export interface Palette {
  id: "dark" | "light";
  colors: ThemeColors;
  chat: ChatColors;
  fills: Record<1 | 2 | 3 | 4, string>;
  hairline: string;
  nav: { gloss: string; solid: string; border: string; inactive: string };
  glass: {
    background: string;
    backgroundStrong: string;
    backgroundElevated: string;
    border: string;
    borderStrong: string;
    sheen: string;
    blurIntensity: number;
    tint: "dark" | "light";
  };
  blobs: { 1: string; 2: string; 3: string; gridLine: string; alpha: number };
  gradient: [string, string];
  gradientPremium: [string, string];
  gradientSubtle: [string, string];
  doodles: { color: string; opacity: number; glowA: string; glowB: string };
}

/* ------------------------------------------------------------------ */
/* DARK — Premium Dark Glassmorphism (master spec §4)                  */
/* ------------------------------------------------------------------ */

export const DARK: Palette = {
  id: "dark",
  colors: {
    // Base environment: near-black, deep charcoal, very dark navy/blue undertones
    background: "#050508",
    backgroundDeep: "#020208",
    backgroundElevated: "#0B0B10",
    surface: "#0a0a0c",
    surfaceSolid: "#13131A",
    card: "#0F0F14",
    elevated: "#17171c",
    border: "rgba(255,255,255,0.08)",
    borderStrong: "rgba(255,255,255,0.14)",
    hairlineStrong: "rgba(255,255,255,0.12)",
    // Typography: white/off-white primary, muted gray secondary
    text: "#FFFFFF",
    textSoft: "#F8FAFC",
    muted: "#A1A1B5",
    subtle: "#717184",
    placeholder: "#5A5A6E",
    // Accents: controlled cyan/blue, violet/purple, magenta sparse
    cyan: "#22D3EE",
    cyanSoft: "rgba(34,211,238,0.12)",
    purple: "#A855F7",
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
    contrast: "#05050A",
    green400: "#4ADE80",
    emerald500: "#10B981",
    teal300: "#6EE7B7",
    amber400: "#FBBF24",
    sky500: "#0EA5E9",
    indigo500: "#6366F1",
  },
  chat: {
    canvas: "#06060E",
    bubbleIn: "#16161F",
    bubbleInBorder: "rgba(255,255,255,0.06)",
    bubbleOut: "#221B3A",
    bubbleOutBorder: "rgba(168,85,247,0.18)",
    bubbleText: "#F1F1F6",
    meta: "#8B8B9C",
    chrome: "rgba(11,11,16,0.82)",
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
  fills: {
    1: "rgba(255,255,255,0.035)",
    2: "rgba(255,255,255,0.06)",
    3: "rgba(255,255,255,0.095)",
    4: "rgba(255,255,255,0.13)",
  },
  hairline: "rgba(255,255,255,0.08)",
  nav: {
    gloss: "rgba(8,8,12,0.88)",
    solid: "#07070B",
    border: "rgba(255,255,255,0.09)",
    inactive: "#717184",
  },
  glass: {
    background: "rgba(18,18,26,0.64)",
    backgroundStrong: "rgba(20,20,30,0.82)",
    backgroundElevated: "rgba(24,24,36,0.92)",
    border: "rgba(255,255,255,0.10)",
    borderStrong: "rgba(255,255,255,0.16)",
    sheen: "rgba(255,255,255,0.06)",
    blurIntensity: 36,
    tint: "dark",
  },
  blobs: {
    1: "rgba(139,92,246,0.22)",
    2: "rgba(34,211,238,0.14)",
    3: "rgba(236,72,153,0.12)",
    gridLine: "rgba(255,255,255,0.04)",
    alpha: 0.4,
  },
  gradient: ["#22D3EE", "#A855F7"],
  gradientPremium: ["#8B5CF6", "#EC4899"],
  gradientSubtle: ["rgba(34,211,238,0.18)", "rgba(168,85,247,0.18)"],
  doodles: {
    color: "#ffffff",
    opacity: 0.06,
    glowA: "rgba(255,255,255,0.03)",
    glowB: "rgba(34,211,238,0.04)",
  },
};

/* ------------------------------------------------------------------ */
/* LIGHT — tinted canvas, value-matched to globals.css                */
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
    text: "#0F1020",
    textSoft: "#16172C",
    muted: "#4B5273",
    subtle: "#767D9D",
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
    contrast: "#ffffff",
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
  fills: {
    1: "rgba(22,23,44,0.03)",
    2: "rgba(22,23,44,0.055)",
    3: "rgba(22,23,44,0.085)",
    4: "rgba(22,23,44,0.12)",
  },
  hairline: "rgba(22,23,44,0.08)",
  nav: {
    gloss: "rgba(255,255,255,0.94)",
    solid: "#F8F9FD",
    border: "rgba(22,23,44,0.07)",
    inactive: "#6A7192",
  },
  glass: {
    background: "rgba(255,255,255,0.68)",
    backgroundStrong: "rgba(255,255,255,0.84)",
    backgroundElevated: "rgba(255,255,255,0.96)",
    border: "rgba(22,23,44,0.09)",
    borderStrong: "rgba(22,23,44,0.14)",
    sheen: "rgba(255,255,255,0.90)",
    blurIntensity: 32,
    tint: "light",
  },
  blobs: {
    1: "rgba(124,82,232,0.14)",
    2: "rgba(56,160,235,0.10)",
    3: "rgba(224,108,176,0.09)",
    gridLine: "rgba(38,43,90,0.06)",
    alpha: 0.35,
  },
  gradient: ["#6D3FE0", "#2563EB"],
  gradientPremium: ["#6D3FE0", "#D33D92"],
  gradientSubtle: ["rgba(109,63,224,0.12)", "rgba(37,99,235,0.12)"],
  doodles: {
    color: "#6D3FE0",
    opacity: 0.08,
    glowA: "rgba(109,63,224,0.06)",
    glowB: "rgba(211,61,146,0.04)",
  },
};

/* ------------------------------------------------------------------ */
/* Live exports                                                        */
/* ------------------------------------------------------------------ */

export let COLORS: ThemeColors = DARK.colors;
export let CHAT: ChatColors = DARK.chat;
export let FILLS: Palette["fills"] = DARK.fills;
export let HAIRLINE: string = DARK.hairline;
export let NAV: Palette["nav"] = DARK.nav;
export let GLASS: Palette["glass"] = { ...DARK.glass };
export let BLOBS: Palette["blobs"] = DARK.blobs;
export let DOODLES: Palette["doodles"] = DARK.doodles;

export let GRADIENT_COLORS: [string, string] = DARK.gradient;
export let GRADIENT: readonly [string, string] = DARK.gradient;
export const GRADIENT_START = { x: 0, y: 0.5 } as const;
export const GRADIENT_END = { x: 1, y: 0.5 } as const;
export let GRADIENT_PREMIUM: readonly [string, string] = DARK.gradientPremium;
export let GRADIENT_SUBTLE: readonly [string, string] = DARK.gradientSubtle;

export const ON_GRADIENT = "#ffffff";

/* ------------------------------------------------------------------ */
/* Glass Levels — Spec §5 Performance-first (three intentional levels) */
/* ------------------------------------------------------------------ */

export const GLASS_LEVELS = {
  subtle: {
    // Headers, Navigation, Small controls, Inputs
    // High transparency, low/moderate blur, thin border, minimal shadow
    blurIntensity: 24,
    backgroundDark: "rgba(18,18,26,0.42)",
    backgroundLight: "rgba(255,255,255,0.52)",
    borderDark: "rgba(255,255,255,0.08)",
    borderLight: "rgba(22,23,44,0.07)",
    shadowOpacity: 0.12,
  },
  medium: {
    // Cards, Hero containers, Feed posts, Profile panels, Content groups
    // Medium opacity, medium blur, subtle highlight, thin translucent border
    blurIntensity: 36,
    backgroundDark: "rgba(18,18,26,0.64)",
    backgroundLight: "rgba(255,255,255,0.72)",
    borderDark: "rgba(255,255,255,0.10)",
    borderLight: "rgba(22,23,44,0.09)",
    shadowOpacity: 0.18,
  },
  strong: {
    // Modals, Bottom sheets, Popups, Menus, Call overlays, Focused surfaces
    // Higher opacity, stronger blur, clear separation, accessible contrast
    blurIntensity: 52,
    backgroundDark: "rgba(16,16,24,0.86)",
    backgroundLight: "rgba(255,255,255,0.92)",
    borderDark: "rgba(255,255,255,0.14)",
    borderLight: "rgba(22,23,44,0.12)",
    shadowOpacity: 0.26,
  },
} as const;

export type GlassLevel = keyof typeof GLASS_LEVELS;

export function glassFor(level: GlassLevel, isDark: boolean) {
  const cfg = GLASS_LEVELS[level];
  return {
    blurIntensity: cfg.blurIntensity,
    background: isDark ? cfg.backgroundDark : cfg.backgroundLight,
    border: isDark ? cfg.borderDark : cfg.borderLight,
    shadowOpacity: cfg.shadowOpacity,
  };
}

/** Fallback when blur is unavailable or on low-end device: translucent + border + gradient tint + shadow */
export function glassFallback(isDark: boolean, level: GlassLevel = "medium") {
  const g = glassFor(level, isDark);
  return {
    backgroundColor: g.background,
    borderColor: g.border,
    borderWidth: 1 as const,
    shadowColor: isDark ? "#000000" : "#1A1D3A",
    shadowOpacity: g.shadowOpacity,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 12 },
    elevation: level === "strong" ? 8 : level === "medium" ? 4 : 2,
  };
}

/* ------------------------------------------------------------------ */
/* Palette switching                                                   */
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
  CHAT = palette.chat;
  FILLS = palette.fills;
  HAIRLINE = palette.hairline;
  NAV = palette.nav;
  GLASS = { ...palette.glass };
  BLOBS = palette.blobs;
  DOODLES = palette.doodles;
  GRADIENT_COLORS = palette.gradient;
  GRADIENT = palette.gradient;
  GRADIENT_PREMIUM = palette.gradientPremium;
  GRADIENT_SUBTLE = palette.gradientSubtle;
  CARD_SHADOW = Platform.select({
    ios: {
      shadowColor: palette.id === "dark" ? "#000000" : "#1E2050",
      shadowOpacity: palette.id === "dark" ? 0.42 : 0.14,
      shadowRadius: 22,
      shadowOffset: { width: 0, height: 14 },
    },
    android: { elevation: 3 },
    default: {},
  });
  paletteVersion += 1;
  for (const listener of [...listeners]) listener();
}

/* ------------------------------------------------------------------ */
/* Hooks                                                               */
/* ------------------------------------------------------------------ */

export function useStyles<T>(make: () => T): T {
  const version = useSyncExternalStore(subscribePalette, getPaletteVersion, getPaletteVersion);
  return useMemo(() => make(), [make, version]);
}

/* ------------------------------------------------------------------ */
/* Design Tokens — §7 Centralized (no random hard-coded values)        */
/* ------------------------------------------------------------------ */

export const RADIUS = {
  xs: 8,
  sm: 10,
  md: 14,
  lg: 18,
  xl: 22,
  xxl: 28,
  xxxl: 36,
  pill: 999,
} as const;

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  giant: 48,
  section: 28,
} as const;

export const TYPOGRAPHY = {
  display: { fontSize: 34, fontWeight: "900" as const, letterSpacing: -1.2, lineHeight: 38 },
  largeTitle: { fontSize: 28, fontWeight: "900" as const, letterSpacing: -0.8, lineHeight: 32 },
  screenTitle: { fontSize: 22, fontWeight: "800" as const, letterSpacing: -0.4, lineHeight: 26 },
  sectionTitle: { fontSize: 16, fontWeight: "800" as const, letterSpacing: -0.2, lineHeight: 20 },
  body: { fontSize: 15, fontWeight: "500" as const, lineHeight: 22 },
  bodyStrong: { fontSize: 15, fontWeight: "700" as const, lineHeight: 22 },
  secondary: { fontSize: 13, fontWeight: "600" as const, lineHeight: 18 },
  caption: { fontSize: 12, fontWeight: "600" as const, lineHeight: 16 },
  micro: { fontSize: 10.5, fontWeight: "700" as const, letterSpacing: 0.8, lineHeight: 14 },
  buttonLabel: { fontSize: 15, fontWeight: "800" as const, letterSpacing: 0.1, lineHeight: 18 },
  buttonSmall: { fontSize: 13, fontWeight: "700" as const, lineHeight: 16 },
} as const;

export const ICON_SIZE = {
  xs: 12,
  sm: 16,
  md: 20,
  lg: 24,
  xl: 28,
  hero: 36,
} as const;

export const BUTTON_HEIGHT = {
  sm: 36,
  md: 46,
  lg: 54,
  xl: 58,
} as const;

export const SHADOWS = {
  soft: Platform.select({
    ios: { shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 6 } },
    android: { elevation: 2 },
    default: {},
  }),
  medium: Platform.select({
    ios: { shadowColor: "#000", shadowOpacity: 0.24, shadowRadius: 18, shadowOffset: { width: 0, height: 10 } },
    android: { elevation: 4 },
    default: {},
  }),
  strong: Platform.select({
    ios: { shadowColor: "#000", shadowOpacity: 0.34, shadowRadius: 26, shadowOffset: { width: 0, height: 16 } },
    android: { elevation: 8 },
    default: {},
  }),
  glowCyan: Platform.select({
    ios: { shadowColor: "#22D3EE", shadowOpacity: 0.32, shadowRadius: 20, shadowOffset: { width: 0, height: 8 } },
    android: { elevation: 6 },
    default: {},
  }),
} as const;

export const BLUR = {
  subtle: 20,
  medium: 36,
  strong: 52,
  max: 64,
} as const;

export const ANIMATION = {
  instant: 120,
  fast: 180,
  base: 280,
  slow: 420,
  slower: 660,
  springConfig: { damping: 18, stiffness: 260, mass: 0.9 },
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

export const EASINGS = {
  outQuint: [0.22, 1, 0.36, 1] as [number, number, number, number],
  outExpo: [0.16, 1, 0.3, 1] as [number, number, number, number],
  soft: [0.65, 0, 0.35, 1] as [number, number, number, number],
  emphasized: [0.4, 0, 0.2, 1] as [number, number, number, number],
} as const;

export const SPRINGS = {
  snappy: { stiffness: 520, damping: 34, mass: 0.7 },
  smooth: { stiffness: 320, damping: 32, mass: 0.9 },
  gentle: { stiffness: 220, damping: 30, mass: 1 },
  bouncy: { stiffness: 480, damping: 18, mass: 0.8 },
  gesture: { stiffness: 500, damping: 40, mass: 0.8 },
} as const;

export function glow(color: string = COLORS.cyan, radius = 18, opacity = 0.32) {
  return Platform.select({
    ios: {
      shadowColor: color,
      shadowOpacity: opacity,
      shadowRadius: radius,
      shadowOffset: { width: 0, height: 8 },
    },
    android: { elevation: 5 },
    default: {},
  });
}

export let CARD_SHADOW = Platform.select({
  ios: {
    shadowColor: "#000000",
    shadowOpacity: 0.38,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 12 },
  },
  android: { elevation: 4 },
  default: {},
});

export const TAB_BAR_SPACE = 108;

/** Whether reduced motion is preferred — caller reads from accessibility settings */
export const REDUCED_MOTION_FALLBACK = false;
