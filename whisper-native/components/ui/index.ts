/**
 * THE AUTH UI KIT
 *
 * One import for the material the auth screens are built from:
 *
 *   AuthGlass       the flow's blur policy: the signed-out shell draws fill + rim
 *                   and mounts no expo-blur surface (see lib/blur.ts)
 *   EdgeGlow        the rim light that travels around a card (4s loop)
 *   GlassCard       the liquid-glass panel it travels around
 *   GlowInput       the text field that bursts when you type in it
 *   AuthBackground  the dark gradient shell with its breathing bokeh
 *   AuthBrand       ghost mark → gradient wordmark → tagline, in that order
 *   AuthButton      gradient CTA · glass Google pill · ghost secondary
 *   AuthParts       headings, dividers, banners, swap lines, terms, back, picker
 *
 * These are deliberately separate from the app-wide design system in
 * `components/GlassCard.tsx` / `components/Input.tsx` / `lib/theme.ts`: the auth
 * shell is always dark — the website's `.auth-shell` is `#050208` in both themes
 * — so its material is specified in absolute values in `./tokens` rather than
 * read from the palette. `GlowInput` and `GlassCard` are the two exceptions that
 * do follow the theme, because they are also used by screens inside the app
 * (complete-profile, and every field in the app through `components/Input.tsx`).
 */
export { AuthGlass, useAuthGlassMethod, useOnAuthSurface } from "./AuthGlass";
export { EdgeGlow } from "./EdgeGlow";
export { EnterFade } from "./EnterFade";
export { GlassCard } from "./GlassCard";
export { GlowInput, type GlowInputProps } from "./GlowInput";
export { SparkTextInput } from "./SparkTextInput";
export { AuthBackground, AuthWaveAccent } from "./AuthBackground";
export { AuthBrand } from "./AuthBrand";
export { AuthButton, type AuthButtonVariant } from "./AuthButton";
export { GoogleMark } from "./GoogleMark";
export {
  AuthBackButton,
  AuthBanner,
  AuthDivider,
  AuthHeading,
  AuthSwap,
  PickerField,
  TermsLine,
  type AuthBannerTone,
} from "./AuthParts";
export { AUTH, AUTH_SHADOW, CONTROL_SHADOW, CTA_SHADOW } from "./tokens";
export { useReducedMotion } from "./useReducedMotion";

export { AuthShell } from "./AuthShell";
