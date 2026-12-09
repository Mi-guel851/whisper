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
