/** Live native chrome only: Android 12+ RenderEffect, never RenderScript. */
export function supportsLiveChrome(platform: string, version: number | string): boolean {
  return platform === "ios" || (platform === "android" && Number(version) >= 31);
}
export const CHROME_BLUR_METHOD = "dimezisBlurViewSdk31Plus" as const;
export const CHROME_BLUR_INTENSITY = 48;
export const CHROME_BLUR_REDUCTION = 4;
