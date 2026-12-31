/** Native tabs on both platforms. Android's native host supplies its blur
 * below BottomNavigationView; touches and tab selection remain native. */
import { NativeTabs } from "expo-router/unstable-native-tabs";

import React, { useEffect } from "react";
import { NativeModules, Platform } from "react-native";

import { useBadges } from "@/lib/badges";
import { noteStage } from "@/lib/crashGuard";
import { haptic } from "@/lib/haptics";
import {
  NATIVE_TABS,
  badgeValueFor,
  supportsTranslucentTabBar,
  tabBarPalette,
  tabBarPlatformProps,
} from "@/lib/nativeTabBar";
import { nativeTabIcons } from "@/lib/nativeTabIcons";
import { usePaletteSubscription } from "@/lib/theme";

export default function TabLayout() {
  const badges = useBadges();
  /* THE DOCK FOLLOWS THE THEME IMMEDIATELY.
     `tabBarPalette()` reads the live palette, but this component never
     subscribed to it — every screen gets a re-render from `useStyles` on a
     palette change, and the tab bar did not, so it kept the colours it resolved
     on its last render until something else forced a redraw (a badge count, a
     tab switch, or a relaunch). That is the "the nav bar only changes after I
     close and reopen the app" report. The values were never stale; the
     component just was. */
  usePaletteSubscription();
  const palette = tabBarPalette();
  /* Template silhouettes in both dark themes; the palette reaches them
     through the native tint list below (idle colour / brand selected
     colour), which Material applies from the first frame -- including to
     Home, the initially-selected tab. */
  const icons = nativeTabIcons();
  const translucent = supportsTranslucentTabBar(Platform.OS, Platform.Version);
  const nativeBlur = Platform.OS === "android" && NativeModules.WhisperNativeTabBlur?.available === true;
  const platformProps = tabBarPlatformProps(Platform.OS, translucent, nativeBlur);
  /* The recorder's last stage: the app itself. Reaching this screen and staying
     on it is what tells the next launch "we got in, the crash was earlier" —
     see `lib/crashGuard.ts`. */
  useEffect(() => {
    noteStage("app");
  }, []);

  return (
    <NativeTabs
      /* A platform tab bar draws its own material; the palette supplies the
         selection colour and the badge chip. Where the OS cannot do a
         translucent bar, `tabBarPlatformProps` returns the opaque colour. */
      tintColor={palette.selected}
      iconColor={{ default: palette.idle, selected: palette.selected }}
      labelStyle={{
        default: { fontSize: 10, fontWeight: "600", color: palette.idle },
        selected: { fontSize: 10, fontWeight: "700", color: palette.selected },
      }}
      badgeBackgroundColor={palette.badgeBackground}
      badgeTextColor={palette.badgeText}
      /* Native selection is immediate; the tick is the tactile half of that
         acknowledgement, so a tab press feels received before the scene swap
         finishes. `tabPress` also fires for a re-tap, which is exactly when a
         light confirmation is most useful. */
      screenListeners={{ tabPress: () => haptic("selection") }}
      /* The native host keeps every scene mounted, so coming back to a tab
         restores its scroll position and state without a JS remount — the
         keep-alive half of "switching feels instant". */
      {...platformProps}
    >
      {NATIVE_TABS.map((item) => {
        const value = badgeValueFor(item.name, badges);
        return (
          <NativeTabs.Trigger key={item.name} name={item.name}>
            <NativeTabs.Trigger.Icon
              src={icons[item.name]}
              renderingMode="template"
              selectedColor={palette.selected}
            />
            <NativeTabs.Trigger.Label>{item.label}</NativeTabs.Trigger.Label>
            {/* A badge exists only when there is something to count.
                This used to render `hidden={!item.persistentDot}`, which put a
                permanent dot on Whispers with nothing behind it — an alert dot
                that never goes away stops meaning "you have notifications" and
                starts meaning "the app is broken". `badgeValueFor` already
                returns `undefined` at zero, so the resting state is no badge at
                all. */}
            {value ? <NativeTabs.Trigger.Badge>{value}</NativeTabs.Trigger.Badge> : null}
          </NativeTabs.Trigger>
        );
      })}
    </NativeTabs>
  );
}
