/** iOS keeps UIKit's native translucent tabs. Android uses an absolute
 * tab bar so a sampled blur can sit behind the controls and scrolling scene. */
import Ionicons from "@expo/vector-icons/Ionicons";
import { Tabs } from "expo-router";
import { BlurView } from "@/lib/safeBlur";
import { StyleSheet } from "react-native";
import { GLASS } from "@/lib/theme";
import { NativeTabs } from "expo-router/unstable-native-tabs";

const VectorIcon = NativeTabs.Trigger.VectorIcon;
import React, { useEffect } from "react";
import { Platform } from "react-native";

import { useBadges } from "@/lib/badges";
import { noteStage } from "@/lib/crashGuard";
import {
  NATIVE_TABS,
  badgeValueFor,
  supportsTranslucentTabBar,
  tabBarPalette,
  tabBarPlatformProps,
  tabIconsAvailable,
} from "@/lib/nativeTabBar";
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
  const translucent = supportsTranslucentTabBar(Platform.OS, Platform.Version);
  const platformProps = tabBarPlatformProps(Platform.OS, translucent);
  const icons = tabIconsAvailable(Platform.OS);

  /* The recorder's last stage: the app itself. Reaching this screen and staying
     on it is what tells the next launch "we got in, the crash was earlier" —
     see `lib/crashGuard.ts`. */
  useEffect(() => {
    noteStage("app");
  }, []);

  // Android's native BottomNavigationView cannot sample the scene under it.
  // Use an absolute JS tab bar there; iOS retains its native translucent bar.
  if (Platform.OS === "android") return (
    <Tabs screenOptions={{
      headerShown: false,
      freezeOnBlur: true,
      tabBarActiveTintColor: palette.selected,
      tabBarInactiveTintColor: palette.idle,
      tabBarLabelStyle: { fontSize: 10, fontWeight: "600" },
      tabBarStyle: { position: "absolute", backgroundColor: "transparent", borderTopWidth: 0, elevation: 0 },
      tabBarBackground: () => <BlurView allowLiveBlur intensity={15} tint={GLASS.tint} style={StyleSheet.absoluteFill} />,
    }}>
      {NATIVE_TABS.map(item => <Tabs.Screen key={item.name} name={item.name} options={{
        title: item.label,
        tabBarBadge: badgeValueFor(item.name, badges),
        tabBarBadgeStyle: { backgroundColor: palette.badgeBackground, color: palette.badgeText },
        tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? item.icon.selected : item.icon.default} size={size} color={color} />,
      }} />)}
    </Tabs>
  );

  return (
    <NativeTabs
      /* A platform tab bar draws its own material; the palette supplies the
         selection colour and the badge chip. Where the OS cannot do a
         translucent bar, `tabBarPlatformProps` returns the opaque colour. */
      tintColor={palette.selected}
      iconColor={{ default: palette.idle, selected: palette.selected }}
      labelStyle={{ fontSize: 10, fontWeight: "600", color: palette.idle }}
      badgeBackgroundColor={palette.badgeBackground}
      badgeTextColor={palette.badgeText}
      /* The native host keeps every scene mounted, so coming back to a tab
         restores its scroll position and state without a JS remount — the
         keep-alive half of "switching feels instant". */
      {...platformProps}
    >
      {NATIVE_TABS.map((item) => {
        const value = badgeValueFor(item.name, badges);
        return (
          <NativeTabs.Trigger key={item.name} name={item.name}>
            {/* iOS takes an SF Symbol; Android takes a Material Symbol it
                renders natively. Where the icon module is missing (an OTA
                bundle on an older binary) the tab keeps its label instead of
                taking the dock down. */}
            {icons ? (
              <NativeTabs.Trigger.Icon
                sf={item.sfSymbol}
                /* iOS draws an SF Symbol; Android draws the app's own Ionicon,
                   and one icon set is nameable once. The active state is the
                   filled glyph and the resting state the outline — the same
                   two-state contract the web dock and the old JS dock used, so
                   the phone and the site show the same five shapes. Missing
                   glyphs used to be caught at compile time by the old dock's
                   `keyof typeof Ionicons.glyphMap` typing; `icon` carries that
                   typing now, so a typo is still a `tsc` error. */
                src={{
                  default: <VectorIcon family={Ionicons} name={item.icon.default} />,
                  selected: <VectorIcon family={Ionicons} name={item.icon.selected} />,
                }}
                selectedColor={palette.selected}
              />
            ) : null}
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
