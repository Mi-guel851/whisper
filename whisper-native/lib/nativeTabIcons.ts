import { PALETTE_ID } from "@/lib/theme";
import type { TabName } from "@/lib/navigation";

/**
 * Web dock silhouettes, pre-rasterized as pure-white template images.
 * NativeTabs owns selection and tinting; the ghost changes to a bell when
 * Whispers is active.
 *
 * STOCK TINTING, DELIBERATELY (2026-12-31). The focused icon used to carry a
 * baked cyan-to-violet ramp (`*-on-gradient.png`), which required the native
 * patch to disable Material's container tint (`itemIconTintList = null`) and
 * tint each idle drawable through a side channel instead. That side channel
 * was fragile: the idle tint depended on appearance-pass ordering and on
 * Material not clearing per-drawable tints when it binds an item, and Home --
 * which starts selected, so its idle state is never the one on screen during
 * the first passes -- could end up pure-white template on the translucent
 * bar (white-on-white over light content) in both dark themes.
 *
 * The fix is to let the platform do what it already does correctly: the
 * container tint list colours idle icons with the palette's idle colour and
 * the selected icon with the brand colour (`COLORS.purple` -- violet in the
 * dark theme, white in mono, both legible on the dark bar), on every tab,
 * from the first frame, with no ordering assumptions.
 *
 * TRADEOFF: the selected icon is flat brand colour on Android instead of
 * the baked gradient ramp. iOS already flattened the ramp to `selectedColor`
 * through template tinting, so this also makes the two platforms agree. The
 * gradient PNGs stay in assets/ untouched; restoring the ramp needs a
 * tint-proof native path (or pre-tinted idle artwork), not the side channel.
 */
export const NATIVE_TAB_ICONS: Record<TabName, { default: number; selected: number }> = {
  feed: { default: require("../assets/tab-icons/home-off.png"), selected: require("../assets/tab-icons/home-on.png") },
  discover: { default: require("../assets/tab-icons/discover-off.png"), selected: require("../assets/tab-icons/discover-on.png") },
  dms: { default: require("../assets/tab-icons/inbox-off.png"), selected: require("../assets/tab-icons/inbox-on.png") },
  notifications: { default: require("../assets/tab-icons/whispers-off.png"), selected: require("../assets/tab-icons/whispers-on.png") },
  profile: { default: require("../assets/tab-icons/profile-off.png"), selected: require("../assets/tab-icons/profile-on.png") },
};

/**
 * The icon set for the live palette. Both dark themes use the same template
 * silhouettes; the palette reaches the icons through the native tint list
 * (`iconColor`/`selectedColor` in the tab layout), not through artwork.
 * Reads `PALETTE_ID` by default so the layout stays a description, while
 * tests can pass an explicit id.
 */
export function nativeTabIcons(paletteId: string = PALETTE_ID): Record<TabName, { default: number; selected: number }> {
  void paletteId;
  return NATIVE_TAB_ICONS;
}
