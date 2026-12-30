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
 * kit's values live in `./tokens` rather than being read from the palette at
 * each call site. That is a storage decision, not a colour one — `lib/theme.ts`
 * REBINDS the `AUTH` object from `lib/authTheme.ts` on every palette change, so
 * the shell, card, fields, buttons and links follow the user's theme (dark,
 * mono, light, or the device's) exactly as the rest of the app does. The
 * shipped values in `./tokens` are the dark column, so an import before any
 * palette is applied still yields the original design.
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
  AuthLinkPreview,
  AuthSteps,
  AuthSwap,
  PickerField,
  TermsLine,
  type AuthBannerTone,
} from "./AuthParts";
export { AUTH, AUTH_SHADOW, CONTROL_SHADOW, CTA_SHADOW } from "./tokens";
export { useReducedMotion } from "./useReducedMotion";

export { AuthShell } from "./AuthShell";
