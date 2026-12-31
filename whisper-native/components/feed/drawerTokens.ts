import { PixelRatio } from "react-native";

import { PALETTE_ID } from "@/lib/theme";

/**
 * A CSS border width as the browser paints it on this screen.
 *
 * Browsers "snap as a border width" (CSS Values 4): a border is a whole number
 * of device pixels, rounded down, never less than one. The web drawer's 1px
 * borders are 2 device pixels on a 2.625x Android, and the avatar's 1.5px gap
 * is 4 device pixels (1.33pt) on a 3x iPhone. Snapping the same way keeps the
 * port's borders — and everything laid out inside them — where the site's are,
 * and keeps them crisp instead of smeared across a fractional pixel.
 */
export function snapBorder(width: number): number {
  if (width <= 0) return 0;
  const ratio = PixelRatio.get();
  const device = width * ratio;
  return device < 1 ? 1 / ratio : Math.floor(device + 1e-6) / ratio;
}

/** Every `1px solid` border in the drawer, snapped. */
export const BORDER = snapBorder(1);

/**
 * The panel's rounded right-side corners — the X drawer's soft edge. The web
 * panel is square because a browser drawer meets a viewport edge; on a phone
 * the panel meets the feed with a 12pt gutter beside it, and a square edge
 * there reads as unfinished. The radius lives on the panel itself, with
 * `overflow: hidden`, so nothing inside can bleed past the corners.
 */
export const DRAWER_CORNER = 28;

/**
 * The website's theme tokens, used for the drawer's non-interactive paint.
 *
 * The drawer ports the web's `FeedDrawer`, `FeedDiscovery`, and
 * `FeedQuestionSparks`. Its body-copy and card colours follow the site, and so
 * do its controls: the brand ramp is the welcome artwork's Start-button
 * gradient (`GRADIENT_COLORS` in lib/theme.ts), and every label is flat ink.
 * Only the web's button *glow* stays behind — native controls are flat by design.
 * The native palette differs from the site's muted and surface tokens, so
 * these literal values still track CSS custom properties in `app/globals.css`
 * (`:root` for dark, `:root[data-theme="light"]` for light), including the
 * `color-mix()` results the browser computes.
 *
 * Keyed on `GLASS.tint`, which `applyPalette` keeps in step with the app's
 * own light/dark switch — read it inside a `useStyles` factory (or a render
 * that re-runs on palette change) and the drawer follows the theme.
 */

/** One CSS `box-shadow` layer: offset, blur radius, spread, colour. */
export type CssShadow = {
  x: number;
  y: number;
  blur: number;
  spread?: number;
  color: string;
  opacity: number;
};

export type DrawerTokens = {
  /** `--theme-surface-solid` — the panel. */
  surface: string;
  /** `--theme-surface` — the page surface: the ring around the drawer button's glyph and dot. */
  themeSurface: string;
  /** `--theme-card` — the discovery card, and the avatar's inner gap. */
  card: string;
  /** `--theme-border` — the header and nav rules. */
  border: string;
  /** `--theme-border-strong` — the panel's right edge. */
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  purple: string;
  pink: string;
  /** `--theme-accent-from` / `--theme-accent-to` — the accent gradient. */
  accentFrom: string;
  accentTo: string;
  /** `--theme-accent-contrast` — text on the accent gradient. */
  contrast: string;
  /**
   * The ink on a brand-gradient pill — dark in both themes (white on the
   * cyan stop is 1.81:1; the web's `--on-brand` is #05050a).
   */
  brandInk: string;
  /** `--fill-1` / `--fill-2` — resting and pressed tints. */
  fill1: string;
  fill2: string;
  /** `--hairline` — borders of the quiet cards and the surprise pill. */
  hairline: string;
  /** `color-mix(in srgb, var(--theme-accent-purple) 24%, var(--theme-border))`. */
  discoveryBorder: string;
  /** `--elev-rim` — the 1px inset highlight along a raised surface's top edge. */
  rim: string;
  /** `--elev-1`, `--elev-2`, `--elev-5`. */
  elev1: CssShadow[];
  elev2: CssShadow[];
  elev5: CssShadow[];
};

const DARK_TOKENS: DrawerTokens = {
  surface: "#17171e",
  themeSurface: "#0a0a0c",
  card: "#111114",
  border: "#242429",
  borderStrong: "#33333a",
  text: "#ffffff",
  textSecondary: "#b3b3c0",
  textMuted: "#7a7a8a",
  purple: "#8b5cf6",
  pink: "#ec4899",
  accentFrom: "#22d3ee",
  accentTo: "#a855f7",
  contrast: "#05050a",
  brandInk: "#05050a",
  fill1: "rgba(255, 255, 255, 0.04)",
  fill2: "rgba(255, 255, 255, 0.07)",
  hairline: "rgba(255, 255, 255, 0.1)",
  discoveryBorder: "#3d315a",
  rim: "rgba(255, 255, 255, 0.07)",
  elev1: [
    { x: 0, y: 1, blur: 2, color: "#000000", opacity: 0.4 },
    { x: 0, y: 2, blur: 6, color: "#000000", opacity: 0.28 },
  ],
  elev2: [
    { x: 0, y: 2, blur: 4, color: "#000000", opacity: 0.4 },
    { x: 0, y: 6, blur: 16, color: "#000000", opacity: 0.32 },
  ],
  elev5: [
    { x: 0, y: 12, blur: 24, color: "#000000", opacity: 0.36 },
    { x: 0, y: 40, blur: 100, color: "#000000", opacity: 0.58 },
  ],
};

const MONO_TOKENS: DrawerTokens = {
  surface: "#000000",
  themeSurface: "#0a0a0a",
  card: "#16181c",
  border: "#2f3336",
  borderStrong: "#3e4144",
  text: "#e7e9ea",
  textSecondary: "#a1a6ad",
  textMuted: "#8b949e",
  purple: "#eff3f4",
  pink: "#ffffff",
  accentFrom: "#ffffff",
  accentTo: "#d6d9db",
  contrast: "#0f1419",
  brandInk: "#0f1419",
  fill1: "rgba(231, 233, 234, 0.04)",
  fill2: "rgba(231, 233, 234, 0.08)",
  hairline: "#2f3336",
  discoveryBorder: "#2f3336",
  rim: "rgba(255, 255, 255, 0.05)",
  elev1: [
    { x: 0, y: 1, blur: 2, color: "#000000", opacity: 0.45 },
    { x: 0, y: 2, blur: 6, color: "#000000", opacity: 0.32 },
  ],
  elev2: [
    { x: 0, y: 2, blur: 4, color: "#000000", opacity: 0.45 },
    { x: 0, y: 6, blur: 16, color: "#000000", opacity: 0.36 },
  ],
  elev5: [
    { x: 0, y: 12, blur: 24, color: "#000000", opacity: 0.4 },
    { x: 0, y: 40, blur: 100, color: "#000000", opacity: 0.62 },
  ],
};

export function drawerTokens(): DrawerTokens {
  if (PALETTE_ID === "mono") return MONO_TOKENS;
  return DARK_TOKENS;
}

/**
 * The scrim behind the panel. The web layer is `rgba(0,0,0,.5)` plus a 2px
 * backdrop blur, and the site's own native shell (`[data-native]` in
 * globals.css) swaps that for a flat `.58` with no blur — blurring the whole
 * feed under a fading scrim is the most expensive frame of the animation, and
 * the extra darkness stands in for it. A native app takes the native rule.
 */
export const DRAWER_SCRIM = "rgba(0,0,0,0.5)"; // = POPUP_SCRIM, the one popup/drawer dim

/** `--ease-out-quint`, the site's standard ease. */
export const EASE_OUT_QUINT = [0.22, 1, 0.36, 1] as const;

/** `--dur-fast`: every `:active` transition in the drawer. */
export const PRESS_MS = 170;

/**
 * Viewports at or under 24rem (384px) take the full-width layout — the
 * `@media (max-width: 24rem)` block in globals.css.
 */
export const COMPACT_MAX_WIDTH = 384;
