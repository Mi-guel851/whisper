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

/** The wordmark's white core, as it sits in the comp. */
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

/** Seven points of light. The comp has no more, so neither does the scene; `o` is
 *  the peak luminance measured at each, which is why they are not all equally
 *  bright. Radius and opacity are in canvas px / 0–1, so they scale with the art. */
export const SPLASH_STARS = [
  { x: 649.0, y: 173.5, r: 2.5, o: 0.36 },
  { x: 166.7, y: 242.0, r: 3.5, o: 0.65 },
  { x: 406.6, y: 297.4, r: 3.0, o: 0.5 },
  { x: 788.1, y: 479.5, r: 3.5, o: 0.58 },
  { x: 76.7, y: 665.9, r: 2.5, o: 0.32 },
  { x: 729.5, y: 1276.0, r: 3.0, o: 0.42 },
  { x: 123.0, y: 1456.0, r: 2.5, o: 0.42 },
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
