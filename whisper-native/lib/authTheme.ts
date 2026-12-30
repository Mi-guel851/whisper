/**
 * AUTH CHROME FOLLOWS THE USER'S THEME.
 *
 * The signed-out flow was built as a dark room: a near-black shell, a purple
 * wash and a glass card carrying white ink. That is the right answer for
 * `dark` and `mono`, and it is why those two themes must not move at all.
 *
 * It is the wrong answer for `light`. A user who chose Luminous and then taps
 * "Start" was dropped into a black screen with white type — the app changed
 * colour identity at the front door, and every value on the auth screens
 * (background, card fill, field film, placeholder, subtitle, divider, link) was
 * hardcoded against the dark ground. There is no theme switch inside the auth
 * stack, so the only lever is "render the auth chrome for the theme the user
 * already picked".
 *
 * WHY A SEPARATE TABLE RATHER THAN `COLORS`
 *
 * `COLORS` is the *app's* palette: surfaces, cards, borders, brand. The auth
 * shell is a different material — a wash with light on both edges, a glass card
 * and a rim that travels around it. Its dark values were derived from the web's
 * `.auth-*` CSS, and they must stay byte-identical for the dark themes. So the
 * dark column here IS today's `AUTH` object, and only the light column is new.
 *
 * THE FAILURE MODE THIS IS WRITTEN AGAINST
 *
 * "Make it follow the theme" done carelessly means white text on a white shell.
 * Every value below is chosen against its own column's ground, and the contrast
 * is *tested* (`tests/auth-theme.test.mjs` computes a real WCAG ratio for each
 * text key rather than trusting the eye). Nothing is inferred from the palette
 * that could silently pair a light ink with a light ground.
 */

/** The three palettes the app ships, plus the follow-the-device resolution. */
export type AuthThemeId = "dark" | "mono" | "light";

export type AuthChrome = {
  /** True when the shell is a light room: status bar ink flips with it. */
  isLight: boolean;
  /** The shell wash, top edge to bottom edge. */
  backgroundTop: string;
  backgroundBottom: string;
  /** The vignette over the wash, and the card's rim backdrop. */
  vignette: string;
  rimBackdrop: string;
  /** The glass card's fill and its hairline. */
  glass: string;
  glassBorder: string;
  /** The form field: film, hairline, top highlight. */
  inputRest: string;
  inputHairline: string;
  inputHighlight: string;
  inputGlass: string;
  /** The Google door. */
  googleBackground: string;
  googleText: string;
  /** Ink. Each of these is contrast-checked against `backgroundTop`/`glass`. */
  textOnAuth: string;
  subtitleOnAuth: string;
  footnoteOnAuth: string;
  iconOnAuth: string;
  dividerOnAuth: string;
  placeholderOnAuth: string;
  dividerLabel: string;
  consentText: string;
  link: string;
  backIcon: string;
  /** A neutral inset panel inside the card (the phone block, the note strip):
      it is a step away from the card, so it cannot be pure white on glass. */
  inset: string;
  insetBorder: string;
  /** Labels and values inside that inset. */
  insetLabel: string;
  insetText: string;
  insetPlaceholder: string;
  /** A recessed control on the inset (the dial-code pill). */
  well: string;
  /** A met password rule. Green reads as success only if it HOLDS on the room:
      #22c55e measures ~2.1:1 on a white card, so the light column darkens it. */
  successOnAuth: string;
  /** The aurora blobs, which must not glow a hole through a white shell. */
  bokeh: readonly [string, string, string, string, string];
  /**
   * REDESIGN (2026-12-30, ported from web AUTH PAGES REDESIGN): the dark
   * columns are a solid room — flat ground, two static corner glows, solid
   * fields, pill doors — with no wash, waves or blooms. `solid` gates that
   * material; the light column keeps its wash/glass exactly as shipped.
   */
  solid: boolean;
  /** Primary CTA ramp, horizontal. Web --auth-gradient (mockup-exact). */
  ctaColors: readonly [string, string];
  ctaText: string;
  /** Wordmark "per" / step-chip ramp. Web --auth-gradient-bright. */
  accentColors: readonly [string, string];
  /** Static corner glows over the flat ground (top-left, bottom-right). */
  cornerGlowTop: string;
  cornerGlowBottom: string;
  /** Secondary pill outline. Web .auth-secondary. */
  secondaryBorder: string;
};

/**
 * DARK — the 2026-12-30 redesign room: flat #050508 ground, faint static
 * corner glows, solid #0b0b10 fields, white Google pill, cyan links.
 */
const DARK_CHROME: AuthChrome = {
  isLight: false,
  backgroundTop: "#050508",
  backgroundBottom: "#050508",
  vignette: "rgba(5,5,8,0)",
  rimBackdrop: "#050508",
  glass: "#0b0b10",
  /* The rim's own hairline. */
  glassBorder: "rgba(255,255,255,0.14)",
  inputRest: "#0b0b10",
  inputHairline: "rgba(255,255,255,0.16)",
  inputHighlight: "rgba(255,255,255,0)",
  inputGlass: "#0b0b10",
  googleBackground: "#ffffff",
  googleText: "#111116",
  textOnAuth: "#ffffff",
  subtitleOnAuth: "rgba(214,208,235,0.75)",
  footnoteOnAuth: "rgba(190,183,214,0.75)",
  iconOnAuth: "rgba(190,182,219,0.7)",
  /* 0.16 alpha measured 1.56:1 over the dark card — present in the CSS, invisible
     on a phone. The divider is the only thing separating the two sign-in doors,
     so it is lifted to the point where it reads as an edge (≈2:1). */
  dividerOnAuth: "rgba(255,255,255,0.22)",
  placeholderOnAuth: "rgba(168,160,196,0.55)",
  dividerLabel: "rgba(178,170,205,0.75)",
  consentText: "rgba(206,199,230,0.9)",
  link: "#67e8f9",
  backIcon: "rgba(230,226,248,0.9)",
  inset: "#0b0b10",
  insetBorder: "rgba(255,255,255,0.14)",
  insetLabel: "#9ca3af",
  insetText: "#ffffff",
  insetPlaceholder: "#6b7280",
  well: "rgba(255,255,255,0.04)",
  successOnAuth: "#22c55e",
  bokeh: [
    "rgba(14,116,144,0.28)",
    "rgba(126,34,206,0.24)",
    "rgba(14,116,144,0.28)",
    "rgba(126,34,206,0.24)",
    "rgba(14,116,144,0.28)",
  ] as const,
  solid: true,
  ctaColors: ["#06b6d4", "#8b5cf6"] as const,
  ctaText: "#ffffff",
  accentColors: ["#22d3ee", "#a855f7"] as const,
  cornerGlowTop: "rgba(14,116,144,0.28)",
  cornerGlowBottom: "rgba(126,34,206,0.24)",
  secondaryBorder: "rgba(255,255,255,0.22)",
};

/**
 * MONO — the same room with the brand light removed. Black shell, white ink,
 * a neutral card. Nothing is tinted, so the avatar artwork in the orb is the
 * only colour on the screen — which is the whole point of that palette.
 */
const MONO_CHROME: AuthChrome = {
  ...DARK_CHROME,
  backgroundTop: "#050508",
  backgroundBottom: "#050508",
  glass: "#0b0b10",
  glassBorder: "rgba(255,255,255,0.18)",
  link: "#e6e8ee",
  /* Mono keeps its neutral identity inside the redesign geometry: white
     ramp, white corner light, no brand colour. */
  ctaColors: ["#ffffff", "#d6d9db"] as const,
  ctaText: "#111116",
  accentColors: ["#ffffff", "#d6d9db"] as const,
  cornerGlowTop: "rgba(255,255,255,0.10)",
  cornerGlowBottom: "rgba(255,255,255,0.08)",
  bokeh: [
    "rgba(255,255,255,0.03)",
    "rgba(255,255,255,0.05)",
    "rgba(255,255,255,0.04)",
    "rgba(255,255,255,0.02)",
    "rgba(255,255,255,0.03)",
  ] as const,
};

/**
 * LIGHT — the same composition in daylight.
 *
 * The wash keeps its two-light structure (cool at the top, brand-tinted at the
 * bottom) at roughly 8% strength, so the screen still has depth without the
 * card fighting a coloured film. The card becomes near-white glass, the field
 * film inverts to a dark 5% (a white film on a white card is invisible), and
 * every ink is a deep neutral or the palette's own violet — all of them well
 * past 4.5:1 on both the shell and the card.
 */
const LIGHT_CHROME: AuthChrome = {
  isLight: true,
  backgroundTop: "#f7f8fc",
  backgroundBottom: "#eef0fa",
  vignette: "rgba(255,255,255,0.55)",
  rimBackdrop: "rgba(255,255,255,0.9)",
  glass: "rgba(255,255,255,0.78)",
  glassBorder: "rgba(22,23,44,0.12)",
  inputRest: "rgba(22,23,44,0.045)",
  inputHairline: "rgba(22,23,44,0.14)",
  inputHighlight: "rgba(255,255,255,0.75)",
  inputGlass: "rgba(255,255,255,0.6)",
  googleBackground: "rgba(22,23,44,0.05)",
  googleText: "#16172c",
  textOnAuth: "#12132a",
  subtitleOnAuth: "rgba(24,25,50,0.72)",
  footnoteOnAuth: "rgba(35,36,62,0.68)",
  iconOnAuth: "rgba(45,46,80,0.72)",
  /* On white, 0.16 alpha measured 1.40:1 for the same reason it did on black —
     a translucent ink at hairline alpha disappears into either ground. */
  dividerOnAuth: "rgba(22,23,44,0.30)",
  placeholderOnAuth: "rgba(60,61,92,0.55)",
  dividerLabel: "rgba(45,46,80,0.72)",
  consentText: "rgba(32,33,58,0.86)",
  /* The palette's violet, one step darker than the dark theme's lavender so it
     holds contrast on white instead of washing out. */
  link: "#6d3fe0",
  backIcon: "rgba(24,25,50,0.85)",
  /* The inverse of the dark inset: a step DARKER than the card, because a 5%
     white panel on a white card is not a panel at all. */
  inset: "rgba(22,23,44,0.045)",
  insetBorder: "rgba(22,23,44,0.14)",
  insetLabel: "rgba(35,36,62,0.78)",
  insetText: "#12132a",
  insetPlaceholder: "rgba(60,61,92,0.55)",
  well: "rgba(22,23,44,0.06)",
  /* Darkened until it passes 4.5:1 on the near-white card. */
  successOnAuth: "#15803d",
  bokeh: [
    "rgba(139,92,246,0.10)",
    "rgba(124,58,237,0.12)",
    "rgba(168,85,247,0.09)",
    "rgba(236,72,153,0.07)",
    "rgba(99,75,255,0.08)",
  ] as const,
  /* Light chrome is untouched by the redesign: wash, waves and glass stay. */
  solid: false,
  ctaColors: ["#06b6d4", "#8b5cf6"] as const,
  ctaText: "#ffffff",
  accentColors: ["#22d3ee", "#a855f7"] as const,
  cornerGlowTop: "rgba(14,116,144,0.28)",
  cornerGlowBottom: "rgba(126,34,206,0.24)",
  secondaryBorder: "rgba(22,23,44,0.25)",
};

const BY_ID: Record<AuthThemeId, AuthChrome> = {
  dark: DARK_CHROME,
  mono: MONO_CHROME,
  light: LIGHT_CHROME,
};

/**
 * Resolve the auth chrome for a stored preference.
 *
 * `system` is not a fourth look: it resolves to dark or light from the device
 * scheme, exactly as `lib/theme.ts` resolves the app palette. An unresolved or
 * unknown value falls back to dark, which is the shell's original identity.
 */
export function authChromeFor(preference: string | null | undefined, deviceScheme?: "light" | "dark" | null): AuthChrome {
  if (preference === "system") return BY_ID[deviceScheme === "light" ? "light" : "dark"];
  if (preference === "light" || preference === "mono" || preference === "dark") return BY_ID[preference];
  return DARK_CHROME;
}

/** Exposed for the contrast test; not part of the runtime API. */
export const AUTH_CHROME_BY_ID = BY_ID;

/**
 * The chrome for a palette id. Unknown ids resolve to dark, which is the shell
 * the app shipped with, so a future palette cannot land in an unreadable state.
 */
export function chromeFor(paletteId: string | null | undefined): AuthChrome {
  if (paletteId === "light") return BY_ID.light;
  if (paletteId === "mono") return BY_ID.mono;
  return BY_ID.dark;
}

