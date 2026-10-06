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
