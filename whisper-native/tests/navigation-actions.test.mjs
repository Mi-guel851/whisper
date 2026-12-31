import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import { tabTransitionFor } from "../lib/navigation.ts";

/**
 * MOVING BETWEEN TABS WITHOUT STACKING THE DOCK.
 *
 * The reported symptoms — two dock items highlighted, a screen that goes blank
 * after coming back, navigation that responds oddly after a few taps — share one
 * cause: the app reached a tab destination more than one way. `router.push`
 * from a pushed screen (Analytics, a topic, feed search) puts a SECOND tab
 * navigator on the stack; the old one is still mounted underneath with its own
 * remembered index, so the highlight and the visible screen can disagree, and
 * Back lands on a scene nobody expects.
 *
 * `tabTransitionFor` is the decision — noop / switch / return — and this suite
 * pins it, plus the fact that no call site pushes the group any more.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("pressing the tab you are already on does nothing", () => {
  assert.deepEqual(tabTransitionFor({ pathname: "/feed", tab: "feed" }), { kind: "noop" });
  assert.deepEqual(tabTransitionFor({ pathname: "/notifications", tab: "notifications" }), { kind: "noop" });
  /* /inbox is a pushed DM page now: pressing Whispers returns to dock. */
  assert.deepEqual(tabTransitionFor({ pathname: "/inbox", tab: "notifications" }), { kind: "return" });
  assert.deepEqual(tabTransitionFor({ pathname: "/app", tab: "feed" }), { kind: "noop" });
});

test("from one tab to another is a switch inside the group", () => {
  assert.deepEqual(tabTransitionFor({ pathname: "/feed", tab: "notifications" }), { kind: "switch" });
  assert.deepEqual(tabTransitionFor({ pathname: "/notifications", tab: "profile" }), { kind: "switch" });
});

test("from a pushed screen it is a return, never a push", () => {
  for (const pathname of ["/settings", "/analytics", "/friends", "/conversation", "/whisper-detail", "/u"]) {
    assert.deepEqual(
      tabTransitionFor({ pathname, tab: "feed" }),
      { kind: "return" },
      `${pathname} must return to the dock`
    );
  }
  /* Before the first URL is reported there is nothing to return to, but the
     honest answer is still "return": the dock is wherever it is. */
  assert.deepEqual(tabTransitionFor({ pathname: null, tab: "feed" }), { kind: "return" });
});

test("the switch is performed as navigate, the return as dismissTo", () => {
  const actions = read("../lib/navigationActions.ts");
  assert.match(actions, /if \(transition\.kind === "switch"\) router\.navigate\(href as never\);/);
  assert.match(actions, /else router\.dismissTo\(href as never\);/);
  assert.match(actions, /export function returnToTab\(/);
  /* An empty params object must not be sent: it would clear a tab's own params. */
  assert.match(actions, /params && Object\.keys\(params\)\.length > 0/);
});

test("no screen pushes a tab destination any more", () => {
  const sites = [
    "../app/analytics.tsx",
    "../app/feed-search.tsx",
    "../app/topic/[topic].tsx",
    "../app/(tabs)/notifications.tsx",
    "../app/_layout.tsx",
    "../app/settings.tsx",
    "../components/feed/WhoToFollowModule.tsx",
    "../screens/profile/ProfileScreen.tsx",
  ];
  for (const path of sites) {
    const source = read(path);
    assert.doesNotMatch(source, /router\.push\(\s*"\/\(tabs\)\//, `${path} pushes the tab group`);
    assert.doesNotMatch(
      source,
      /router\.push\(\{\s*pathname: "\/\(tabs\)\//,
      `${path} pushes the tab group with params`
    );
  }
});

test("no call site pushes a tab destination anywhere in app or components", () => {
  /* Pushing `/(tabs)/notifications` from Home stacks a second NativeTabs
     navigator: two docks, two highlighted items and a stale Back scene.
     Every tab destination goes through openTab / router.navigate instead. */
  const sources = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) sources.push(full);
    }
  };
  walk(new URL("../app", import.meta.url).pathname);
  walk(new URL("../components", import.meta.url).pathname);
  const tabConsts = /(HOME|DISCOVER|WHISPERS|PROFILE)/; /* INBOX is a pushed page, push is correct */
  const offenders = [];
  for (const file of sources) {
    const text = readFileSync(file, "utf8");
    const pattern = /router\.push\(\s*(?:ROUTES\.(HOME|DISCOVER|WHISPERS|PROFILE)|["'`]\/\(tabs\)\/)/g;
    let match;
    while ((match = pattern.exec(text))) {
      if (tabConsts.test(match[1] ?? "")) offenders.push(`${file}: ${match[0]}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("the dock hands selection to the platform, and programmatic tab moves stay centralized", () => {
  /* The dock no longer derives a highlight at all: the native control *is* the
     selection (UITabBarController / BottomNavigationView). What this app still
     owns is every *programmatic* move into a tab — a notification tap, a deep
     link, a drawer row — and those must keep going through `openTab`, which
     uses `dismissTo` instead of pushing a second copy of the tab group. */
  const layout = read("../app/(tabs)/_layout.tsx");
  assert.match(layout, /<NativeTabs/);
  assert.match(layout, /\{NATIVE_TABS\.map\(\(item\) => \{/);
  /* No hand-rolled selection bookkeeping survives in the layout: no optimistic
     tab index, no press ref, no frame-scheduled navigation task. (The module
     comment names the removed machinery on purpose; asserting on code shapes
     avoids matching that prose.) */
  assert.doesNotMatch(layout, /useState<\{ from: TabName|lastPressRef\.current|navigationTask\.current\?\.schedule|activeTabFor\(\{/);

  const policy = read("../lib/nativeTabBar.ts");
  assert.match(policy, /export const NATIVE_TABS: readonly NativeTabItem\[\] = \[/);

  const actions = read("../lib/navigationActions.ts");
  assert.match(actions, /router\.dismissTo\(href as never\)/);
});
