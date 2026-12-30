/**
 * Live-blurred chrome policy.
 *
 * iOS only. On Android 12+ the RenderEffect path re-samples and blurs the
 * scrolling list behind the header on EVERY frame — the single most
 * expensive thing a flinging feed can ask the GPU to do, and the opposite
 * of X's opaque chrome. Android gets the translucent solid header instead
 * (see FeedHeaderBackdrop's fallback), which paints once and composites
 * for free while the list scrolls under it. Popup backdrops keep their
 * own one-shot blur (autoUpdate={false}); this policy is only for chrome
 * that sits over a continuously scrolling surface.
 */
export function supportsLiveChrome(platform: string, _version: number | string): boolean {
  return platform === "ios";
}
export const CHROME_BLUR_METHOD = "dimezisBlurViewSdk31Plus" as const;
export const CHROME_BLUR_INTENSITY = 48;
export const CHROME_BLUR_REDUCTION = 4;
