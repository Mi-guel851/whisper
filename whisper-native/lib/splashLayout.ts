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
// The original image's Start pill. Bounds measured from its actual painted
// pixels (x 246..1333, y 2671..2889), with a small margin on every side.
// The previous hit box started 116 px too high and missed the lower half.
export const WELCOME_BUTTON = { x: 235, y: 2660, width: 1110, height: 240 } as const;
/* welcome-orbit.webp is the transparent layer holding ONLY the nine portraits,
 * on the SAME 1576-wide canvas as `welcome-base.webp`. Its canvas is 1576² and
 * its top edge sits at y=232 of the base's 3264-tall canvas, which is the box
 * below. It must be scaled by ITS OWN canvas width, never by the base's — that
 * mistake is what blew the ring up to 1.8× the screen (see WELCOME_SCENE). */
export const WELCOME_ORBIT = { x: 0, y: 232, width: 1576, height: 1576 } as const;

/* ── THE COMPOSED WELCOME SCENE ──────────────────────────────────────────────
 * The welcome is TWO layers on ONE canvas, and it has to be built that way:
 *
 *   welcome-base.webp   1576×3264  background, the stationary ghost, wordmark,
 *                                   copy, Start pill, corner waves
 *   welcome-orbit.webp  1576×1576  the nine portraits, transparent elsewhere
 *
 * The base carries the ghost and the type, the orbit carries only the people,
 * and the orbit turns around the ghost. `welcome-dark.webp` is a SINGLE painted
 * 872×1804 composite — the whole scene already flattened — so pairing it with
 * the orbit doubles the artwork: two ghosts, two Start pills, ring at the wrong
 * size. That is exactly what the 2026-12-06 screenshot shows.
 *
 * So the scene is built here, in one place, and the two layers can never be
 * given different scales: everything below is the same 1576×3264 canvas.
 */
export const WELCOME_SCENE = {
  base: WELCOME_ART,
  orbit: WELCOME_ORBIT,
} as const;

/** The scene's Start pill, in the 1576×3264 canvas. The pin geometry is the same
 *  measured region used for the splash, because it is the same painted pill. */
export const WELCOME_SCENE_BUTTON = WELCOME_BUTTON;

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

/** The welcome route is ready only after its artwork (or fallback) is ready.
 * Other destinations must never wait for a screen they are not showing. */
export function splashDestinationReady(
  segments: readonly string[], signedIn: boolean, shellReady: boolean, welcomeReady: boolean,
) {
  return shellReady && isSplashDestination(segments, signedIn) && (!isWelcomeRoute(segments) || welcomeReady);
}

/* ── THE ORIGINAL WELCOME SCENE (restored 2026-10-29) ─────────────────────
 * welcome-base.webp and welcome-orbit.webp are the exact assets used by the
 * earlier build. Together they retain the reference's original portraits, ghost
 * icon, type, colors, shadows and curved corners; no lookalike is redrawn.
 * Images are downscaled to their native views by expo-image, so the phone does
 * not need to decode both sources at full resolution. The static JPEG is a
 * complete 61° composite of the same assets and is only loaded on error.
 */
/** The reference screenshot captured the slowly rotating orbit at ~61°. */
export const WELCOME_ORBIT_START_DEG = 61;
export const WELCOME_ORBIT_TURN_MS = 64_000;
export const WELCOME_PAPER = "#050208";
// Dark artwork pixels; the complete painted pill is covered by the native CTA.
/* RETIRED AS A RUNTIME LAYER. `welcome-dark.webp` is a single 872×1804 image of
 * the whole welcome scene, and it was being composited UNDER the orbit — so the
 * scene appeared twice (two ghosts, two Start pills) and the orbit, mapped
 * through this 872-wide canvas, scaled to 1576/872 = 1.81× the screen.
 *
 * The screen composites `welcome-base.webp` + `welcome-orbit.webp` instead, both
 * on the 1576×3264 canvas. These constants are kept only because the splash
 * fallback path and the asset tests still refer to that plate's geometry; nothing
 * in the welcome scene may use `DARK_WELCOME_ART` as a mapping. */
export const DARK_WELCOME_ART = { width: 872, height: 1804 } as const;
export const DARK_WELCOME_BUTTON = { x: 128, y: 1470, width: 616, height: 136 } as const;
export const WELCOME_BUTTON_RAMP = ["#12A5FD", "#457EFE", "#7656FA", "#9B40FA"] as const;
export const WELCOME_TAGLINE_COPY =
  "Stay Anonymous. Stay Connected, real people honest conversations, zero pressure. Whisper your thoughts discover people create connections.";
