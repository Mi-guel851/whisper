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
  assert.equal(tabFromPathname("/inbox"), "dms");
  assert.equal(tabFromPathname("/profile"), "profile");
  assert.equal(tabFromPathname("/discover"), "discover");
  assert.equal(tabFromSegments(["(tabs)", "feed", "[id]"]), "feed");
  assert.equal(tabFromPathname("/whispers"), "notifications");
});

test("non-tab routes highlight nothing — they never borrow the previous tab", () => {
  for (const path of ["/conversation", "/u/someone", "/friends", "/settings", "/coins", "/whisper-detail", "/call"]) {
    assert.equal(tabFromPathname(path), null, path);
  }
  assert.equal(activeTabFor({ pathname: "/conversation", navigatorTab: "dms" }), null);
  assert.equal(activeTabFor({ pathname: "/friends", navigatorTab: "feed" }), null);
});

test("the live pathname wins, and the navigator is only a first-frame fallback", () => {
  assert.equal(activeTabFor({ pathname: "/profile", navigatorTab: "feed" }), "profile");
  assert.equal(activeTabFor({ pathname: null, navigatorTab: "discover" }), "discover");
  /* An invalid navigator name cannot become a highlight. */
  assert.equal(activeTabFor({ pathname: null, navigatorTab: "not-a-tab" }), null);
  /* Pressing the active destination is a no-op; pressing any other is not. */
  assert.equal(isTabPressNoop("feed", "feed"), true);
  assert.equal(isTabPressNoop("feed", "dms"), false);
  assert.equal(isTabPressNoop(null, "dms"), false);
});

test("the dock derives the highlight from the route, not from state.index", () => {
  const dock = readFileSync(new URL("../app/(tabs)/_layout.tsx", import.meta.url), "utf8");
  assert.match(dock, /import \{[^}]*activeTabFor[^}]*\} from "@\/lib\/navigation"/);
  assert.match(dock, /const pathname = usePathname\(\);/);
  assert.match(dock, /const activeTab: TabName \| null = activeTabFor\(\{/);
  assert.match(dock, /const \[optimisticTab, setOptimisticTab\] = React\.useState<\{ from: TabName; to: TabName \} \| null>\(null\);/);
  assert.match(dock, /const optimisticTarget = optimisticTab\?\.from === activeTab \? optimisticTab\.to : null;/);
  assert.match(dock, /setOptimisticTab\(\{ from: activeTabRef\.current, to: item\.name as TabName \}\);/);
  assert.match(dock, /const focused = \(optimisticTarget \?\? activeTab\) === item\.name;/);
  assert.match(dock, /Platform\.OS === "android" \?[\s\S]*?color=\{COLORS\.purple\}/);
  /* The old, ambiguous test is gone. */
  assert.doesNotMatch(dock, /focused\s*=\s*state\.index/);
  /* A stable dispatcher lets unchanged items skip rerenders, while the shared
     helper still coalesces repeated taps and preserves rapid A → B → A. */
  assert.match(dock, /const TabButton = React\.memo\(/);
  assert.match(dock, /const onPressTab = React\.useCallback\(/);
  assert.match(dock, /onPressTab=\{onPressTab\}/);
  assert.match(dock, /shouldNavigateTabPress\(activeTabRef\.current, item\.name as TabName, lastPressRef\.current, now\)/);
  assert.match(dock, /const event = navigationRef\.current\.emit/);
  assert.match(dock, /if \(event\.defaultPrevented\) return;/);
});

test("a screen that throws cannot become a blank page", () => {
  const dock = readFileSync(new URL("../app/(tabs)/_layout.tsx", import.meta.url), "utf8");
  const root = readFileSync(new URL("../app/_layout.tsx", import.meta.url), "utf8");
  const boundary = readFileSync(new URL("../components/RouteErrorBoundary.tsx", import.meta.url), "utf8");

  assert.match(dock, /<RouteErrorBoundary label=\{`tab:\$\{routeKey\}`\}>/);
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
  const inbox = readFileSync(new URL("../app/(tabs)/dms.tsx", import.meta.url), "utf8");
  const friends = readFileSync(new URL("../app/friends.tsx", import.meta.url), "utf8");
  for (const source of [profile, inbox, friends]) {
    assert.match(source, /shouldRevalidate\(/);
  }
});
