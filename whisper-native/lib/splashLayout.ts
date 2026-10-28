/* Geometry in the original JPGs' pixels. The source artwork, including ALL
 * lettering, is drawn with a single uniform scale: nothing is stretched,
 * rewritten or cropped on short phones, tall phones or iPads. */
/* One number with the launch floor in lib/startup.ts: the dash reaches 100%
   exactly when the five-second choreography floor closes. */
export const SPLASH_MAX_PROGRESS_MS = 5_000;

export const SPLASH_ART = { width: 878, height: 1920 } as const;
export const WELCOME_ART = { width: 1576, height: 3264 } as const;
// The loader line is animated separately over the full splash artwork.
export const SPLASH_DASH = { x: 117, y: 1107, width: 644, height: 5 } as const;
// The original image's cyan→violet Start button, with a little touch slop.
export const WELCOME_BUTTON = { x: 225, y: 2555, width: 1105, height: 235 } as const;
// welcome-orbit.webp is a square annulus cut from the original photograph.
export const WELCOME_ORBIT = { x: 0, y: 232, width: 1576, height: 1576 } as const;

/* ── THE COMPOSED SCENE ──────────────────────────────────────────────────────
 * The launch art used to be one flat 878×1920 PNG. That made the lettering
 * resolution-bound — a 1440 px phone upscales it 1.64× and the wordmark and the
 * two taglines go soft — and it made the composition a *picture on a panel*, so
 * the wider the panel the wider the bars beside it. Nothing about it could react
 * to a font size, a translation or a search.
 *
 * So the scene is now drawn: the ink and the three blooms are vectors, the
 * wordmark is the very asset the OS frame already paints, and the taglines are
 * text. It cannot crop, because it has no edges to run out of; it cannot letterbox,
 * because the background is the panel.
 *
 * Every number below is **measured** out of the comp (`design` reference
 * `assets/boot-art.png`: row/column profiles of luminance, thresholds in the
 * commit note), in the comp's own 878×1920 pixels, so each element lands where the
 * artwork's did instead of where someone estimated it should. */

/** The wordmark's white core, as it sits in the comp. The 2026-10-24 redesign
 *  moved ONLY the sky (full black, white stars): every element keeps the
 *  position the comp measured it at — the mark centred, the dash under it. */
export const SPLASH_MARK_CORE = { x: 185, y: 903, width: 475, height: 116 } as const;
/** …and the same lettering inside `assets/splash-logo.png` (a 700² field with
 *  transparent padding, generated from this very comp). Identical in size — that
 *  is the point: `tests/prebuild-assets.test.mjs` and the app agree on one artwork
 *  rather than two that drift. */
export const SPLASH_MARK_ASSET_CORE = { x: 112, y: 292, width: 475, height: 116 } as const;
/** The square frame the mark image is drawn on, in canvas px. Derived, so the
 *  offset is arithmetic rather than a second guess about where the logo sits. */
export const SPLASH_MARK_FIELD = {
  x: SPLASH_MARK_CORE.x - SPLASH_MARK_ASSET_CORE.x,
  y: SPLASH_MARK_CORE.y - SPLASH_MARK_ASSET_CORE.y,
  width: 700,
  height: 700,
} as const;

/** Twelve glowing white stars on the black sky (owner redesign 2026-10-24:
 *  the colourful blooms are gone, the dots stay — as white points of light,
 *  sparse and scattered across the whole panel rather than clustered: a sky,
 *  not a pattern). Each is a core plus a halo in the scene, because that is
 *  what a small bright dot is on a screen. Radius in canvas px, `o` peak
 *  luminance 0–1, so both scale with the art. */
export const SPLASH_STARS = [
  { x: 128.0, y: 214.0, r: 2.6, o: 0.55 },
  { x: 641.0, y: 158.0, r: 2.0, o: 0.38 },
  { x: 402.0, y: 352.0, r: 3.2, o: 0.68 },
  { x: 776.0, y: 428.0, r: 2.4, o: 0.5 },
  { x: 96.0, y: 566.0, r: 2.0, o: 0.34 },
  { x: 566.0, y: 664.0, r: 2.8, o: 0.6 },
  { x: 268.0, y: 812.0, r: 2.2, o: 0.44 },
  { x: 716.0, y: 942.0, r: 3.0, o: 0.62 },
  { x: 148.0, y: 1088.0, r: 2.4, o: 0.4 },
  { x: 488.0, y: 1188.0, r: 2.0, o: 0.36 },
  { x: 796.0, y: 1286.0, r: 2.6, o: 0.5 },
  { x: 348.0, y: 1332.0, r: 1.8, o: 0.3 },
] as const;

/** The taglines: measured ink 1756..1806 over two lines, and the footer's
 *  1840..1862. Both boxes are the full canvas width because both are centred —
 *  the *centres* are the invariant, never the widths, since the device's own font
 *  decides how wide a line of type is. */
export const SPLASH_TAGLINE = { x: 0, y: 1748, width: 878, height: 66 } as const;
export const SPLASH_FOOTER = { x: 0, y: 1830, width: 878, height: 42 } as const;
/** Type sizes in canvas px, from the measured cap heights (0.71 em on Roboto):
 *  19–22 px of ink for the taglines, 23 px of caps for the footer. */
export const SPLASH_TYPE = {
  tagline: 27,
  taglineLineHeight: 33,
  footer: 31,
  footerTracking: 1.1,
} as const;

/** The copy, as copy — strings in source instead of pixels in a bitmap. */
export const SPLASH_COPY = {
  lines: [
    ["Say What ", "You Feel"],
    ["Stay Who ", "You Are"],
  ],
  footer: "WHSPR • ANONYMOUS",
} as const;

/** The launch ink. The splash is night in both themes — the OS frame paints
 *  `#0B0917` before the app has read any preference — so the scene deliberately
 *  does not read `COLORS`, the same decision the coin hero makes. */
export const SPLASH_INK = "#FFFFFF";
export const SPLASH_MUTED = "#908F96";
/** The dash, the wordmark's shadow and both tagline accents are this ramp, and
 *  only this ramp: the comp's blue measures #57A1D1 and its violet #A47BDF, which
 *  are stops 0 and 2 softened by the glow behind them, not two extra colours. */
export const SPLASH_RAMP = ["#51A9EF", "#7168F0", "#924CE9", "#A440D5"] as const;

export function containArtwork(viewWidth: number, viewHeight: number, artWidth: number, artHeight: number) {
  const width = Math.max(1, viewWidth);
  const height = Math.max(1, viewHeight);
  const scale = Math.min(width / artWidth, height / artHeight);
  return {
    x: (width - artWidth * scale) / 2,
    y: (height - artHeight * scale) / 2,
    width: artWidth * scale,
    height: artHeight * scale,
    scale,
  };
}

export function imageRegion(
  art: ReturnType<typeof containArtwork>,
  region: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
) {
  return {
    left: art.x + region.x * art.scale,
    top: art.y + region.y * art.scale,
    width: region.width * art.scale,
    height: region.height * art.scale,
  };
}

/** The indicator only reaches 100% when the actual first route has mounted.
 * A slow session/theme/network may outlast five seconds without lying about
 * completion; five seconds caps the animated ramp, NOT the app's startup. */
export function splashProgressLimit(sessionReady: boolean, themeReady: boolean, destinationReady: boolean) {
  if (destinationReady) return 1;
  if (!sessionReady) return 0.48;
  if (!themeReady) return 0.74;
  return 0.94;
}

/** Index is a redirect doing the profile check, not an actual first screen. */
export function isSplashDestination(segments: readonly string[], signedIn: boolean) {
  /* `index` and `/app` only redirect; hiding over either can expose a blank
     transition frame instead of the screen the user actually opens. */
  if (segments.length === 0 || segments[0] === "index" || segments[0] === "app") return false;
  if (signedIn && segments[0] === "(auth)") return false;
  if (segments[0] === "dashboard" || segments[0] === "admin" || segments[0] === "moderation") return false;
  return true;
}

export function isWelcomeRoute(segments: readonly string[]) {
  return segments[0] === "(auth)" && segments[1] === "onboarding";
}

/* ── THE WELCOME SCENE (2026-10-28: drawn, not pictured) ────────────────────
 * The onboarding screen used to stretch two photographic WebP layers across
 * the panel — `welcome-base.webp` (1576×3264, ~19 MB decoded) under
 * `welcome-orbit.webp` (1576×1576, ~9 MB decoded) — ~28 MB of bitmap on the
 * FIRST screen a 3 GB phone opens, which is where the launch stagger lived.
 * The same composition is now built from the same measurements, exactly as
 * the splash was before it: every box below is a row/column luminance profile
 * of the original comp in its own 1576×3264 pixels, so the relationships
 * (icon in the orbit's hole, wordmark, heading, tagline, pill, corner blooms)
 * are the artwork's, while nothing depends on the device's pixel count.
 *
 * The orbit's nine PHOTO tiles became nine ghost-sticker chips on gradient
 * tints sampled from the comp: faces cannot be vectors, the stickers already
 * ship in the APK, and expo-image downsamples each chip to its drawn size
 * (~0.3 MB decoded apiece, cached) instead of one 9 MB annulus. */

/** The app-icon tile, centred in the orbit's hole, and its soft halo. */
export const WELCOME_ICON = { x: 612, y: 900, width: 332, height: 332 } as const;
export const WELCOME_ICON_GLOW = { x: 520, y: 808, width: 516, height: 516 } as const;

/** The gradient wordmark: measured ink 1912..2088, cap height ⇒ 190 px em. */
export const WELCOME_WORDMARK = { y: 1912, height: 176, fontSize: 190, baseline: 2048 } as const;
export const WELCOME_WORDMARK_RAMP = ["#822EFE", "#0D91FB"] as const;

/** "Welcome to Whisper" — ink band 2160..2236. */
export const WELCOME_HEADING = { y: 2160, height: 76, fontSize: 106 } as const;
export const WELCOME_HEADING_INK = "#000000";

/** The four tagline lines: pitch 76, cap 48, centred in a 1056-wide column. */
export const WELCOME_TAGLINE = { x: 260, y: 2300, width: 1056, fontSize: 66, lineHeight: 76 } as const;
export const WELCOME_TAGLINE_INK = "#9AA0A6";
export const WELCOME_TAGLINE_COPY =
  "Stay Anonymous. Stay Connected, real people honest conversations, zero pressure. Whisper your thoughts discover people create connections.";

/** The Start pill's own ramp, sampled across the comp's button. */
export const WELCOME_BUTTON_RAMP = ["#12A5FD", "#457EFE", "#7656FA", "#9B40FA"] as const;
export const WELCOME_BUTTON_TYPE = { fontSize: 98, chevron: 64 } as const;

/** The people orbit: ring centre, radius, chip size and the nine seats at
 *  40° steps from the top, each with the tint pair its photo tile carried.
 *  Four accent dots sit between seats on the outer guide. */
export const WELCOME_ORBIT_RING = { cx: 788, cy: 1020, radius: 560, chip: 300, chipRadius: 74 } as const;
export const WELCOME_ORBIT_SEATS = [
  { angle: 90, tint: ["#69A8F8", "#B48CF2"], ghost: "happy" },
  { angle: 50, tint: ["#B48CF2", "#8E5CF5"], ghost: "cool" },
  { angle: 10, tint: ["#9FB4DE", "#7E8FD8"], ghost: "love" },
  { angle: 330, tint: ["#A879F0", "#7C4DEA"], ghost: "party" },
  { angle: 290, tint: ["#F0C79E", "#E89B7C"], ghost: "joy" },
  { angle: 250, tint: ["#B9C2D6", "#8FA0BE"], ghost: "wow" },
  { angle: 210, tint: ["#8FA8DF", "#E8B7CE"], ghost: "huh" },
  { angle: 170, tint: ["#E9C3E8", "#F3D9F0"], ghost: "sleep" },
  { angle: 130, tint: ["#F3C9D8", "#E8A9C4"], ghost: "thumbs" },
] as const;
export const WELCOME_ORBIT_DOTS = [
  { angle: 113.8, radius: 664, color: "#8532FD", size: 26 },
  { angle: -33.8, radius: 652, color: "#2832FD", size: 24 },
  { angle: 231.5, radius: 640, color: "#A74CFD", size: 26 },
  { angle: -48.8, radius: 648, color: "#139CFD", size: 24 },
] as const;
/** Two hairline guides the comp drew under the seats. */
export const WELCOME_ORBIT_GUIDES = [664, 470] as const;
export const WELCOME_ORBIT_GUIDE_INK = "#ECEAFB";
/** One 64-second turn, as the photographic orbit rotated. */
export const WELCOME_ORBIT_TURN_MS = 64_000;

/** The corner blooms: rotated roundings, lavender left, periwinkle right. */
export const WELCOME_BLOOMS = [
  { x: -280, y: 2940, size: 840, rotate: "-14deg", color: "#E4DFFA" },
  { x: 1080, y: 2900, size: 860, rotate: "10deg", color: "#E6EBFC" },
] as const;
export const WELCOME_PAPER = "#FEFEFF";
