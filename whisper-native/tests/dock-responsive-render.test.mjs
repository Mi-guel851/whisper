/**
 * THE DOCK IS A NATIVE CONTROL — this suite pins the contract that replaced
 * the JS tab bar.
 *
 * The old suite rendered `GlassTabBar` through a fake `expo-router/js-tabs`
 * navigator and asserted its optimistic highlight, its press coalescing and its
 * frame-scheduled navigation. All of that machinery existed because a tab
 * switch waited for JS. It is gone: `NativeTabs` hands the bar to
 * UITabBarController / BottomNavigationView, the OS selects the tab and swaps
 * the scene, and JS is told afterwards so it can render the screen.
 *
 * What still needs guarding is the part that is *ours*: the tab list, its
 * order, its labels, its badges, and the fact that the layout describes that
 * data rather than hiding behaviour in a hand-written copy. Those are checked
 * against the real `lib/nativeTabBar.ts` (see helpers/load-tab-policy.mjs) and
 * the real layout source.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import * as navigation from "../lib/navigation.ts";
import { loadTabPolicy } from "./helpers/load-tab-policy.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const dock = loadTabPolicy(root);

test("the dock declares the five reference tabs, in order, with native icons", () => {
  assert.equal(
    dock.NATIVE_TABS.map((item) => item.name).join(","),
    "feed,discover,dms,notifications,profile"
  );
  /* Order is the OS draw order, and muscle memory depends on it. The names are
     the app's single tab vocabulary (`lib/navigation.ts`). */
  /* `deepEqual` here compares values across a `vm` realm, where arrays are not
     reference-equal — join to a plain string before comparing. */
  assert.equal([...dock.NATIVE_TAB_NAMES].join(","), [...navigation.TAB_NAMES].join(","));
  for (const item of dock.NATIVE_TABS) {
    assert.ok(item.label.length > 0, `${item.name} has a label`);
    /* Both platforms' icon vocabularies are filled, so neither can fall back to
       a blank tab item. */
    assert.ok(item.sfSymbol.default && item.sfSymbol.selected, `${item.name} has SF Symbols`);
    /* Android draws the app's own Ionicon — the same glyph pair the web dock
       uses — so there is one icon vocabulary across phone and site instead of
       the platform's Material Symbols next to the product's icons. */
    assert.ok(item.icon.default, `${item.name} has an Ionicons resting glyph`);
    assert.ok(item.icon.selected, `${item.name} has an Ionicons active glyph`);
    assert.match(item.icon.default, /-outline$|^[a-z-]+$/, `${item.name} names a real glyph`);
  }
  /* No tab carries a resting dot. A badge is a count, and zero means the OS
     draws nothing — a permanent dot on Whispers told the user they had
     notifications they did not have, and it never cleared. */
  assert.equal(dock.NATIVE_TABS.filter((item) => item.persistentDot).length, 0);
  assert.equal(dock.NATIVE_TAB_BY_NAME.dms.label, "Inbox");
});

test("the dock's route list cannot drift from the router's", () => {
  for (const item of dock.NATIVE_TABS) {
    assert.ok(navigation.TAB_NAMES.includes(item.name), `${item.name} is a TAB_NAMES entry`);
  }
  assert.equal(dock.missingRoutes([...navigation.TAB_NAMES]).join(","), "");
  assert.equal(dock.missingRoutes(["feed"]).join(","), "discover,dms,notifications,profile");
});

test("badge text is capped, summed per tab and absent when there is nothing to show", () => {
  /* No badge means `undefined` — the OS draws nothing, which is cheaper than an
     empty chip. */
  assert.equal(dock.badgeValueFor("feed", { unreadMessages: 9, unreadWhispers: 9, unreadAlerts: 9 }), undefined);
  assert.equal(dock.badgeValueFor("dms", { unreadMessages: 3, unreadWhispers: 0, unreadAlerts: 0 }), "3");
  assert.equal(dock.badgeValueFor("dms", { unreadMessages: 12, unreadWhispers: 0, unreadAlerts: 0 }), "9+");
  /* Whispers is whispers + alerts, exactly as the JS dock summed them. */
  assert.equal(dock.badgeValueFor("notifications", { unreadMessages: 0, unreadWhispers: 2, unreadAlerts: 3 }), "5");
  assert.equal(dock.badgeValueFor("profile", { unreadMessages: 4, unreadWhispers: 4, unreadAlerts: 4 }), undefined);
  assert.equal(dock.badgeValueFor("dms", { unreadMessages: Number.NaN, unreadWhispers: 0, unreadAlerts: 0 }), undefined);
});

test("translucency follows the platform: iOS always, Android 12+ only", () => {
  assert.equal(dock.supportsTranslucentTabBar("ios", 15), true);
  assert.equal(dock.supportsTranslucentTabBar("android", 36), true);
  assert.equal(dock.supportsTranslucentTabBar("android", 31), true);
  assert.equal(dock.supportsTranslucentTabBar("android", 30), false);
});

test("each platform is sent only the appearance props it understands", () => {
  const ios = dock.tabBarPlatformProps("ios", true);
  assert.equal(ios.blurEffect, "systemChromeMaterial");
  assert.equal(ios.backgroundColor, "transparent");
  assert.ok(!("rippleColor" in ios), "iOS is never sent an Android-only prop");

  const iosOpaque = dock.tabBarPlatformProps("ios", false);
  assert.equal(iosOpaque.blurEffect, "none");
  assert.equal(iosOpaque.disableTransparentOnScrollEdge, true);

  const android = dock.tabBarPlatformProps("android", true);
  const rebuiltAndroid = dock.tabBarPlatformProps("android", true, true);
  assert.notEqual(rebuiltAndroid.backgroundColor, android.backgroundColor, "only rebuilt binaries use a lighter native blur tint");
  assert.equal(dock.tabBarPlatformProps("android", false, true).backgroundColor, dock.tabBarPlatformProps("android", false).backgroundColor, "older Android keeps its fallback");
  assert.equal(android.disableIndicator, false);
  assert.equal(android.labelVisibilityMode, "labeled");
  assert.equal(android.backBehavior, "initialRoute");
  assert.ok(!("blurEffect" in android), "Android is never sent an iOS-only prop");

  /* Below API 31 the bar is the theme's opaque surface, not a translucent plate
     with nothing behind it. */
  assert.notEqual(dock.tabBarPlatformProps("android", false).backgroundColor, android.backgroundColor);
});

test("the layout is a description of the tab data, not a second copy of it", () => {
  const source = readFileSync(new URL("../app/(tabs)/_layout.tsx", import.meta.url), "utf8");
  /* The native navigator, not a JS one. */
  assert.match(source, /import \{ NativeTabs \} from "expo-router\/unstable-native-tabs";/);
  assert.doesNotMatch(source, /expo-router\/js-tabs/);
  /* One source of tab truth. */
  assert.match(source, /\{NATIVE_TABS\.map\(\(item\) => \{/);
  /* Badges come from the single root store, read once for the whole dock. */
  assert.match(source, /const badges = useBadges\(\);/);
  assert.match(source, /badgeValueFor\(item\.name, badges\)/);
  /* The crash recorder's last stage still fires when the dock mounts. */
  assert.match(source, /noteStage\("app"\)/);
  /* No JS blur behind a bar the OS draws. */
  assert.doesNotMatch(source, /GlassSurface|BlurView|MaskedView|LinearGradient/);
});

test("tab decisions are still correct across time reversal and after the coalescing window", () => {
  /* `shouldNavigateTabPress` no longer gates the dock — the OS cannot fire two
     selections for one tap — but it still guards programmatic `openTab` callers
     (notification taps, deep links, drawer links) and its edge cases stay
     pinned. */
  const decide = navigation.shouldNavigateTabPress;
  assert.equal(decide("feed", "feed", { tab: null, at: 0 }, 1000), false);
  assert.equal(decide("feed", "discover", { tab: null, at: 0 }, 1000), true);
  assert.equal(decide("feed", "feed", { tab: "discover", at: 1000 }, 1050), true);
  assert.equal(decide("feed", "discover", { tab: "discover", at: 1000 }, 1050), false);
  assert.equal(decide("feed", "feed", { tab: "discover", at: 1000 }, 2000), false);
  assert.equal(decide("feed", "discover", { tab: "discover", at: 1000 }, 999), true);
});

test("the tab vocabulary has exactly one pure mapping from route to tab", () => {
  assert.equal(navigation.tabFromPathname("/feed"), "feed");
  assert.equal(navigation.tabFromPathname("/inbox"), "dms");
  assert.equal(navigation.tabFromPathname("/(tabs)/notifications"), "notifications");
  assert.equal(navigation.tabFromPathname("/chat/123"), null);
  assert.equal(navigation.activeTabFor({ pathname: "/profile", navigatorTab: "feed" }), "profile");
  assert.equal(navigation.isTabPressNoop("feed", "feed"), true);
  assert.equal(navigation.isTabPressNoop("feed", "dms"), false);
  /* A URL that is not a tab never falls back to the navigator's remembered one:
     that is what used to leave the inbox looking selected behind a chat. */
  assert.equal(navigation.activeTabFor({ pathname: "/chat/123", navigatorTab: "dms" }), null);
});
