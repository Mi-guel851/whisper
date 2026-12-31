import { readFileSync as readCurrentFile } from "node:fs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  TAB_NAMES,
  activeTabFor,
  isTabPressNoop,
  tabFromPathname,
  tabFromSegments,
} from "../lib/navigation.ts";

/**
 * NAVIGATION HIGHLIGHTING — THE ROOT CAUSE.
 *
 * The dock answered "which tab is active" from the tab navigator's own index,
 * which is not the same thing as the route the app is showing. This suite pins
 * the single mapping every highlight now comes from, and pins the structural
 * fixes that make a second highlight (or a blank screen) impossible to
 * reintroduce silently.
 */

test("every tab has exactly one address, and route groups are ignored", () => {
  for (const tab of TAB_NAMES) {
    assert.equal(tabFromPathname(`/${tab}`), tab);
    assert.equal(tabFromSegments(["(tabs)", tab]), tab);
    /* A nested route inside a tab is still that tab. */
    assert.equal(tabFromSegments(["(tabs)", tab, "anything"]), tab);
  }
});

test("legacy aliases resolve to the destination they redirect to", () => {
  assert.equal(tabFromPathname("/app"), "feed");
  assert.equal(tabFromPathname("/inbox"), "notifications", "legacy inbox alias -> Whispers tab");
  assert.equal(tabFromPathname("/profile"), "profile");
  assert.equal(tabFromPathname("/discover"), "discover");
  assert.equal(tabFromSegments(["(tabs)", "feed", "[id]"]), "feed");
  assert.equal(tabFromPathname("/whispers"), "notifications");
});

test("non-tab routes highlight nothing — they never borrow the previous tab", () => {
  for (const path of ["/conversation", "/u/someone", "/friends", "/settings", "/coins", "/whisper-detail", "/call"]) {
    assert.equal(tabFromPathname(path), null, path);
  }
  assert.equal(activeTabFor({ pathname: "/conversation", navigatorTab: "notifications" }), null);
  assert.equal(activeTabFor({ pathname: "/friends", navigatorTab: "feed" }), null);
});

test("the live pathname wins, and the navigator is only a first-frame fallback", () => {
  assert.equal(activeTabFor({ pathname: "/profile", navigatorTab: "feed" }), "profile");
  assert.equal(activeTabFor({ pathname: null, navigatorTab: "discover" }), "discover");
  /* An invalid navigator name cannot become a highlight. */
  assert.equal(activeTabFor({ pathname: null, navigatorTab: "not-a-tab" }), null);
  /* Pressing the active destination is a no-op; pressing any other is not. */
  assert.equal(isTabPressNoop("feed", "feed"), true);
  assert.equal(isTabPressNoop("feed", "notifications"), false);
  assert.equal(isTabPressNoop(null, "notifications"), false);
});

test("the dock's highlight is the platform's selection, themed from one palette", async () => {
  /* There is no JS `focused` flag any more: `NativeTabs` draws the selected
     state itself, so a second lit item is impossible by construction — the OS
     owns exactly one selection. What must survive is (a) the accent it uses
     coming from the theme palette, and (b) every tab being declared once in the
     policy module, from which the layout renders. */
  const source = readCurrentFile(new URL("../app/(tabs)/_layout.tsx", import.meta.url), "utf8");
  const policy = readCurrentFile(new URL("../lib/nativeTabBar.ts", import.meta.url), "utf8");
  assert.match(source, /selectedColor=\{palette\.selected\}/);
  assert.match(source, /tintColor=\{palette\.selected\}/);
  assert.doesNotMatch(source, /accessibilityState=\{\{ selected/);
  assert.match(policy, /selected: COLORS\.purple/);
});

test("a screen that throws cannot become a blank page", () => {
  const dock = readFileSync(new URL("../app/(tabs)/_layout.tsx", import.meta.url), "utf8");
  const root = readFileSync(new URL("../app/_layout.tsx", import.meta.url), "utf8");
  const boundary = readFileSync(new URL("../components/RouteErrorBoundary.tsx", import.meta.url), "utf8");

  /* A tab that throws is contained by the native host's own error boundary
     (`NativeTabs`' `unstable_screenErrorBoundary` is not set, so Expo Router's
     default `Try` boundary wraps every tab screen) and by the root layout's
     per-route boundary below. The JS dock used to need a per-scene boundary of
     its own because it mounted scenes itself; that responsibility moved to the
     navigator, and the assertion that a tab cannot become a blank page is now
     the root's. */
  assert.match(dock, /<NativeTabs/);
  assert.match(root, /<RouteErrorBoundary key=\{route\?\.key\} label=\{route\?\.key\}>/);
  assert.match(boundary, /Try again/);
  assert.match(boundary, /Go home/);
  /* Recovery is a real navigation, not a promise. */
  assert.match(boundary, /router\.replace\("\/\(tabs\)\/feed"\)/);
  assert.match(boundary, /safeErrorMessage/);
});

test("unknown links land on a recovery route instead of a dead window", () => {
  const notFound = readFileSync(new URL("../app/+not-found.tsx", import.meta.url), "utf8");
  assert.match(notFound, /router\.replace\("\/\(tabs\)\/feed"\)/);
  assert.match(notFound, /Open inbox/);
});

test("the launch fork goes straight to the dock instead of through a redirect", () => {
  const index = readFileSync(new URL("../app/index.tsx", import.meta.url), "utf8");
  assert.match(index, /return <Redirect href="\/\(tabs\)\/feed" \/>;/);
  assert.doesNotMatch(index, /return <Redirect href="\/app" \/>;/);
});

test("the drawer navigates into the existing tab group instead of pushing a second one", () => {
  const drawer = readFileSync(new URL("../components/feed/FeedDrawer.tsx", import.meta.url), "utf8");
  assert.match(drawer, /route: "\/\(tabs\)\/profile"/);
  assert.match(drawer, /route: "\/\(tabs\)\/discover"/);
  assert.match(drawer, /const tabDestination = typeof route === "string" && route\.startsWith\("\/\(tabs\)\/"\);/);
  assert.match(drawer, /if \(tabDestination\) router\.navigate\(route\);/);
  const settings = readFileSync(new URL("../app/settings.tsx", import.meta.url), "utf8");
  /* Settings is pushed over the existing tab group; Back reveals that dock
     rather than constructing another tab navigator. */
  assert.match(settings, /router\.back\(\)/);
  /* And nothing in the app pushes a tab destination any more. */
  for (const file of [
    "../app/analytics.tsx",
    "../app/feed-search.tsx",
    "../app/topic/[topic].tsx",
    "../app/(tabs)/notifications.tsx",
    "../app/_layout.tsx",
    "../components/feed/WhoToFollowModule.tsx",
    "../screens/profile/ProfileScreen.tsx",
  ]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(
      source,
      /router\.push\(\s*[\{\s]*[^)]*"\)?\/\(tabs\)/,
      `${file} must not push the tab group`
    );
  }
});

test("focus does not reset a screen's data on every return", () => {
  const profile = readFileSync(new URL("../screens/profile/ProfileScreen.tsx", import.meta.url), "utf8");
  const inbox = readFileSync(new URL("../screens/InboxScreen.tsx", import.meta.url), "utf8");
  const friends = readFileSync(new URL("../app/friends.tsx", import.meta.url), "utf8");
  for (const source of [profile, inbox, friends]) {
    assert.match(source, /shouldRevalidate\(/);
  }
});
