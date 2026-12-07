/**
 * THE DOCK — a native tab bar.
 *
 * WHAT CHANGED AND WHY
 *
 * This file used to declare a JS tab bar: a `GlassTabBar` rendered by Expo
 * Router's JS tabs navigator, with its own optimistic highlight, a
 * `createTabWorkGate` that paused background work on press, a
 * `createLatestFrameTask` to coalesce rapid taps, a blur-target registry so the
 * dock could sample the active scene, and a spring indicator. Each of those
 * existed to hide the same thing: a tab switch went through JS before the
 * screen changed, so on a mid-range phone it took longer than a frame.
 *
 * The dock is now `NativeTabs` from `expo-router/unstable-native-tabs`, which
 * is `UITabBarController` on iOS and `BottomNavigationView` on Android (via
 * react-native-screens' bottom tabs). The OS owns selection, the scene swap and
 * the press feedback. JS renders the screens and nothing else:
 *
 *   - no optimistic highlight: the native control is the selection;
 *   - no work gate: there is no JS window to protect, because the switch does
 *     not wait for JS;
 *   - no blur target: the bar is a platform material, not a sampled snapshot;
 *   - no press-target wrapper: the OS item handles touch, ripple and a11y.
 *
 * WHAT IS KEPT
 *
 *   - `freezeOnBlur` (react-freeze, enabled in `app/_layout.tsx`): a tab you
 *     have left stops reconciling but keeps its state and scroll position. The
 *     native tab bar makes this cheap to *have* and it is what makes coming
 *     back to a tab feel instant.
 *   - the five reference tabs, their labels, their badges — unread DMs on
 *     Inbox, whispers + alerts on Whispers, and the persistent activity dot —
 *     read from `lib/badges.ts`, the root-level store that outlives any tab.
 *   - `noteStage("app")`, the crash recorder's last stage (see lib/crashGuard).
 *
 * The platform details (SF Symbols vs Material Symbols, the appearance API,
 * badge text, translucent support) live in `lib/nativeTabBar.ts` so they are
 * pure and testable.
 */
import Ionicons from "@expo/vector-icons/Ionicons";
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
