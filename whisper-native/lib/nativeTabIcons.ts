import { PALETTE_ID } from "@/lib/theme";
import type { TabName } from "@/lib/navigation";

/** Web dock silhouettes, pre-rasterized as template images. NativeTabs owns
 * selection and tinting; the ghost changes to a bell when Whispers is active. */
export const NATIVE_TAB_ICONS: Record<TabName, { default: number; selected: number }> = {
  feed: { default: require("../assets/tab-icons/home-off.png"), selected: require("../assets/tab-icons/home-on.png") },
  discover: { default: require("../assets/tab-icons/discover-off.png"), selected: require("../assets/tab-icons/discover-on.png") },
  dms: { default: require("../assets/tab-icons/inbox-off.png"), selected: require("../assets/tab-icons/inbox-on.png") },
  notifications: { default: require("../assets/tab-icons/whispers-off.png"), selected: require("../assets/tab-icons/whispers-on.png") },
  profile: { default: require("../assets/tab-icons/profile-off.png"), selected: require("../assets/tab-icons/profile-on.png") },
};

/**
 * THE FOCUSED ICON CARRIES THE WHISPER RAMP.
 *
 * The same silhouettes with cyan → blue → violet baked into the artwork.
 * Android renders the selected drawable untinted (the container tint would
 * flatten any gradient to one colour — see the WHISPER_TAB_GRADIENT_ICON
 * patch in scripts/patch-native-tabs.cjs), so the gradient has to live in
 * the pixels. iOS still template-tints them, which flattens the ramp to
 * `selectedColor` exactly as before — the ramp shows where the platform can
 * actually draw it.
 */
export const NATIVE_TAB_ICONS_GRADIENT: Record<TabName, { default: number; selected: number }> = {
  feed: { default: NATIVE_TAB_ICONS.feed.default, selected: require("../assets/tab-icons/home-on-gradient.png") },
  discover: { default: NATIVE_TAB_ICONS.discover.default, selected: require("../assets/tab-icons/discover-on-gradient.png") },
  dms: { default: NATIVE_TAB_ICONS.dms.default, selected: require("../assets/tab-icons/inbox-on-gradient.png") },
  notifications: { default: NATIVE_TAB_ICONS.notifications.default, selected: require("../assets/tab-icons/whispers-on-gradient.png") },
  profile: { default: NATIVE_TAB_ICONS.profile.default, selected: require("../assets/tab-icons/profile-on-gradient.png") },
};

/**
 * The icon set for the live palette. The mono palette's selected colour is
 * white (`COLORS.purple` in mono), so it keeps the plain template; every
 * other palette gets the baked ramp. Reads `PALETTE_ID` by default so the
 * layout stays a description, while tests can pass an explicit id.
 */
export function nativeTabIcons(paletteId: string = PALETTE_ID): Record<TabName, { default: number; selected: number }> {
  return paletteId === "mono" ? NATIVE_TAB_ICONS : NATIVE_TAB_ICONS_GRADIENT;
}
