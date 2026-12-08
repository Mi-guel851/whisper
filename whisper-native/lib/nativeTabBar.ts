/**
 * NATIVE TAB BAR POLICY — everything the dock decides, in one pure module.
 *
 * THE DOCK IS NOT A REACT COMPONENT ANY MORE
 *
 * The tab bar used to be a JS view: a press ran JS, the handler asked the
 * navigator to move, the navigator committed, the layout re-rendered, the dock
 * repainted. On a mid-range Android that chain is the visible delay between
 * tapping a tab and seeing the next screen — and it is why the old bar needed
 * an optimistic highlight, a work gate, a frame-scheduled navigation task and a
 * comment explaining why a fade could leave two tabs lit.
 *
 * The dock is now the platform's own control:
 *
 *   iOS      UITabBarController (through react-native-screens' bottom tabs)
 *   Android  BottomNavigationView (Material), same route
 *
 * reached through `expo-router`'s `NativeTabs` (`expo-router/unstable-native-tabs`).
 * Selection happens in native code, the scene swap happens in native code, and
 * JS is only told afterwards so it can render the tab's content. There is no
 * optimistic state to reconcile because there is no JS in the path — the
 * selection *is* the route.
 *
 * WHAT THIS MODULE OWNS
 *
 * The parts that are policy rather than platform: which tabs exist, what each
 * one is called, which icon each platform should draw, how the theme maps onto
 * the two native appearance APIs, and which tabs carry a badge. Those are
 * plain data and pure functions so `tests/native-tab-bar.test.mjs` can check
 * them without a device — and so the layout file stays a description, not a
 * place where behaviour hides.
 */
import { Platform } from "react-native";
import type { ColorValue } from "react-native";
import type { SFSymbol } from "expo-symbols";
import type { Ionicons } from "@expo/vector-icons";

import { COLORS, GLASS, PALETTE_ID } from "@/lib/theme";
import { TAB_NAMES, type TabName } from "@/lib/navigation";

/** One destination in the native dock. */
export type NativeTabItem = {
  /** The expo-router route name inside `(tabs)`. */
  name: TabName;
  /** Human label drawn by the OS control. */
  label: string;
  /**
   * iOS SF Symbol. This is what the platform tab bar can draw natively; the
   * app's own Ionicons are a JS font and cannot be handed to UIKit.
   */
  sfSymbol: { default: SFSymbol; selected: SFSymbol };
  /**
   * THE APP'S OWN ICON, for Android.
   *
   * This is the same Ionicons glyph pair the JS dock drew (filled when active,
   * outline at rest) and the same pair the web dock draws, so phone and site
   * now show one icon set instead of two vocabularies. `expo-router`'s
   * `VectorIcon` rasterises the glyph to an image with the icon font before the
   * tab bar mounts, and `BottomNavigationView` draws it like any other tab
   * icon — so it is still native compositing, not a JS view inside the bar.
   *
   * Material Symbols were the previous answer because they are what Android
   * "ships"; visually they are a different family from the app, and matching
   * the web matters more than matching the platform's defaults.
   */
  icon: { default: keyof typeof Ionicons.glyphMap; selected: keyof typeof Ionicons.glyphMap };
};

/**
 * The five reference tabs.
 *
 * Names match `TAB_NAMES` in `lib/navigation.ts` (the app's single tab
 * vocabulary) and the files in `app/(tabs)/`. Keep the order: it is the order
 * the OS draws them in, and it is what a muscle-memory tap relies on.
 */
export const NATIVE_TABS: readonly NativeTabItem[] = [
  {
    name: "feed",
    label: "Home",
    sfSymbol: { default: "house", selected: "house.fill" },
    icon: { default: "home", selected: "home" },
  },
  {
    name: "discover",
    label: "Discover",
    sfSymbol: { default: "safari", selected: "safari.fill" },
    icon: { default: "compass", selected: "compass" },
  },
  {
    name: "dms",
    label: "Inbox",
    sfSymbol: { default: "bubble.left.and.bubble.right", selected: "bubble.left.and.bubble.right.fill" },
    icon: { default: "chatbubble-ellipses", selected: "chatbubble-ellipses" },
  },
  {
    name: "notifications",
    label: "Whispers",
    sfSymbol: { default: "bell", selected: "bell.fill" },
    icon: { default: "notifications", selected: "notifications" },
  },
  {
    name: "profile",
    label: "Profile",
    sfSymbol: { default: "person", selected: "person.fill" },
    icon: { default: "person", selected: "person" },
  },
] as const;

/** The route name → item map, so a screen can point at its own tab. */
export const NATIVE_TAB_BY_NAME: Record<TabName, NativeTabItem> = Object.fromEntries(
  NATIVE_TABS.map((item) => [item.name, item])
) as Record<TabName, NativeTabItem>;

/** Tab names, derived from the tab list — never a second hand-kept copy. */
export const NATIVE_TAB_NAMES: readonly TabName[] = NATIVE_TABS.map((item) => item.name);

/** Counts fed by `lib/badges.ts`; the dock never queries anything itself. */
export type TabBadges = {
  unreadMessages: number;
  unreadWhispers: number;
  unreadAlerts: number;
};

/**
 * What the native badge for one tab should show.
 *
 * `undefined` means "no badge at all" — the OS then draws nothing, which is
 * cheaper than an empty string. Above nine it caps at `9+` exactly as the JS
 * dock did, so the chip cannot grow wider than the icon cell.
 */
export function badgeValueFor(name: TabName, badges: TabBadges): string | undefined {
  const count =
    name === "dms"
      ? badges.unreadMessages
      : name === "notifications"
        ? badges.unreadWhispers + badges.unreadAlerts
        : 0;
  if (!Number.isFinite(count) || count <= 0) return undefined;
  return count > 9 ? "9+" : String(Math.floor(count));
}

/**
 * Whether the platform can draw the tab bar translucently.
 *
 * iOS always can (that is what a UITabBar is). Android needs API 31 for a
 * blurred Material surface and the frosted look below it needs 30+; older
 * devices get an opaque bar rather than a translucent plate with nothing
 * behind it.
 */
export function supportsTranslucentTabBar(platform: string, version: number | string): boolean {
  if (platform === "ios") return true;
  return Number(version) >= 31;
}

/**
 * The tab bar's own palette.
 *
 * Deliberately a *flat* theme read rather than a glass material: the dock is
 * drawn by the OS, so the honest way to theme it is the native appearance API,
 * and a solid colour with the theme's tint is what both platforms render best
 * while scrolling beneath it. The bar is translucent where the platform
 * supports it (`supportsTranslucentTabBar`), which is what gives the frosted
 * look without a JS blur.
 */
export function tabBarPalette(): {
  background: string;
  selected: string;
  idle: string;
  badgeBackground: string;
  badgeText: string;
  indicator: string;
  ripple: string;
} {
  const dark = GLASS.tint === "dark";
  return {
    background: dark ? "rgba(8,8,12,0.72)" : "rgba(255,255,255,0.78)",
    selected: COLORS.purple,
    idle: dark ? "rgba(255,255,255,0.55)" : "rgba(22,23,44,0.5)",
    badgeBackground: COLORS.pink,
    badgeText: COLORS.contrast,
    indicator: PALETTE_ID === "mono" ? "rgba(255,255,255,0.16)" : COLORS.cyanSoft,
    ripple: COLORS.cyanSoft,
  };
}

/**
 * The Material/UIKit details that do not exist on the other platform.
 *
 * Expo Router's `NativeTabs` takes these as top-level props and forwards them to
 * the right host; splitting them here keeps the layout free of `Platform.OS`
 * branches and makes the values testable.
 */
export function tabBarPlatformProps(platform: string, translucent: boolean, nativeBlur = false): TabBarPlatformProps {
  const palette = tabBarPalette();
  if (platform === "ios") {
    return {
      /* UIKit's own material. `systemChromeMaterial` is the one iOS uses for
         bars over scrolling content; without it the bar is one flat colour. */
      blurEffect: translucent ? "systemChromeMaterial" : "none",
      backgroundColor: translucent ? "transparent" : opaqueBackground(),
      disableTransparentOnScrollEdge: !translucent,
      shadowColor: darkShadow(),
    };
  }
  return {
    /* The rebuilt Android host inserts a native sampled layer below the
       control. Old APKs retain their previous readable background. */
    backgroundColor: nativeBlur && translucent
      ? GLASS.tint === "dark" ? "rgba(8,8,12,0.36)" : "rgba(255,255,255,0.42)"
      : translucent ? palette.background : opaqueBackground(),
    rippleColor: palette.ripple,
    indicatorColor: palette.indicator,
    disableIndicator: false,
    labelVisibilityMode: "labeled",
    backBehavior: "initialRoute",
  };
}

/** Exactly the props each platform's native tab host understands. */
export type TabBarPlatformProps =
  | {
      blurEffect: "none" | "systemChromeMaterial";
      backgroundColor: string;
      disableTransparentOnScrollEdge: boolean;
      shadowColor: ColorValue;
    }
  | {
      backgroundColor: string;
      rippleColor: string;
      indicatorColor: string;
      disableIndicator: boolean;
      labelVisibilityMode: "labeled";
      backBehavior: "initialRoute";
    };

function darkShadow(): ColorValue {
  return GLASS.tint === "dark" ? "rgba(0,0,0,0.6)" : "rgba(22,23,44,0.08)";
}

function opaqueBackground(): string {
  return GLASS.tint === "dark" ? "#0B0B0C" : "#FFFFFF";
}

/**
 * Which tabs the current build can actually draw.
 *
 * Android's Material Symbols are fetched through `expo-symbols`; if that module
 * is missing (an OTA bundle landing on an older binary) the icon falls back to
 * the platform's text-only item rather than crashing the dock. The tab itself
 * stays — a tab bar with a missing glyph is still usable, a tab bar that throws
 * is not.
 */
export function tabIconsAvailable(platform: string): boolean {
  if (platform === "ios") return true;
  try {
    /* eslint-disable-next-line @typescript-eslint/no-require-imports */
    require("expo-symbols");
    return true;
  } catch {
    return false;
  }
}

/** Guard for the one place the dock's tab list and the router's must agree. */
export function missingRoutes(routeNames: readonly string[]): TabName[] {
  return NATIVE_TABS.map((item) => item.name).filter((name) => !routeNames.includes(name));
}

export { TAB_NAMES };
export type { TabName };
export const TAB_BAR_PLATFORM = Platform.OS;
