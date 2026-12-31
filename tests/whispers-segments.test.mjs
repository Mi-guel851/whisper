/**
 * WHISPERS | ALERTS + INSTANT INBOX — nav, badge, deep-link guards.
 *
 * Run: node --experimental-strip-types tests/whispers-segments.test.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const exists = (f) => fs.existsSync(path.join(root, f));

const seg = await import("../shared/whispersSegments.ts");
const {
  WHISPERS_SEGMENTS,
  parseWhispersSegment,
  combinedWhispersBadge,
  smartDefaultSegment,
  segmentForNotificationKind,
  segmentForLegacyRoute,
} = seg;

/* Segment order is the slider order on both platforms. */
assert.deepEqual([...WHISPERS_SEGMENTS], ["whispers", "alerts"]);
assert.equal(parseWhispersSegment("inbox"), null, "inbox is not a segment");
assert.equal(parseWhispersSegment("nope"), null);
assert.equal(parseWhispersSegment(null), null);

/* Combined tab badge. */
assert.equal(combinedWhispersBadge({ whispers: 2, alerts: 4 }), 6);
assert.equal(combinedWhispersBadge({ whispers: 0, alerts: 0 }), 0);

/* Smart default: newest unread > last-used > whispers. */
assert.equal(
  smartDefaultSegment({
    unread: { whispers: 1, alerts: 1 },
    newestUnreadAt: { whispers: 100, alerts: 200 },
    lastUsed: "alerts",
  }),
  "alerts",
  "newest unread wins over last-used"
);
assert.equal(
  smartDefaultSegment({
    unread: { whispers: 0, alerts: 0 },
    lastUsed: "alerts",
  }),
  "alerts",
  "nothing unread restores last-used"
);
assert.equal(
  smartDefaultSegment({ unread: { whispers: 0, alerts: 0 }, lastUsed: null }),
  "whispers"
);
assert.equal(
  smartDefaultSegment({
    unread: { whispers: 2, alerts: 0 },
    lastUsed: "alerts",
  }),
  "whispers",
  "unread beats last-used even without a timestamp"
);

/* Notification kind -> segment. */
assert.equal(segmentForNotificationKind("message"), null, "DM -> inbox page, not a segment");
assert.equal(segmentForNotificationKind("whisper"), "whispers");
assert.equal(segmentForNotificationKind("friend_request"), "alerts");
assert.equal(segmentForNotificationKind(undefined), "alerts");

/* Legacy routes alias into segments. */
assert.equal(segmentForLegacyRoute("/inbox"), null, "/inbox is the DM page itself");
assert.equal(segmentForLegacyRoute("/notifications?tab=alerts"), "whispers");
assert.equal(segmentForLegacyRoute("/dashboard"), null);

/* --- Native nav: 4 tabs, no Inbox icon, combined badge, swipe order --- */
const navigation = read("whisper-native/lib/navigation.ts");
assert.match(navigation, /TAB_NAMES = \["feed", "discover", "notifications", "profile"\]/);
assert.doesNotMatch(navigation, /inbox: "notifications"/, "inbox is a pushed page, not a tab");
const tabBar = read("whisper-native/lib/nativeTabBar.ts");
assert.doesNotMatch(tabBar, /name: "dms"/, "no Inbox dock item");
assert.match(tabBar, /unreadWhispers \+ badges\.unreadAlerts/, "whispers+alerts badge, DM excluded");
const swipe = read("whisper-native/lib/tabSwipe.ts");
assert.doesNotMatch(swipe, /dms: "Inbox"/);
assert.match(swipe, /notifications: "Whispers"/);
assert.equal(exists("whisper-native/app/(tabs)/dms.tsx"), false, "dms tab route gone");
assert.equal(exists("whisper-native/screens/InboxScreen.tsx"), true, "inbox reused as component");
assert.match(read("whisper-native/app/inbox.tsx"), /<InboxScreen \/>/, "native inbox is a real page");
const nativeWhispers = read("whisper-native/app/(tabs)/notifications.tsx");
assert.doesNotMatch(nativeWhispers, /key: "inbox"/, "no Inbox segment native");
assert.doesNotMatch(nativeWhispers, /InboxScreen/, "inbox not embedded in Whispers");
assert.match(nativeWhispers, /smartDefaultSegment/);
assert.match(nativeWhispers, /WHISPERS_SEGMENT_STORAGE_KEY/, "last-used persisted");
assert.match(read("whisper-native/app/(tabs)/feed.tsx"), /unreadMessages/, "header chat icon DM badge");
assert.match(read("whisper-native/app/(tabs)/feed.tsx"), /chatbubble-outline/, "header chat icon, no bell");
assert.doesNotMatch(read("whisper-native/app/(tabs)/feed.tsx"), /notifications-outline/, "no header bell native");
assert.match(read("whisper-native/app/(tabs)/feed.tsx"), /prefetchRouteShell\(ROUTES\.INBOX\)/, "press-in inbox prefetch");
assert.match(read("whisper-native/lib/prefetch.ts"), /ROUTES\.INBOX/, "background inbox shell prefetch");
assert.match(nativeWhispers, /MOTION\.spatial\.fast/, "slider uses motion scheme");
const layout = read("whisper-native/app/_layout.tsx");
assert.match(layout, /segmentForNotificationKind\(hint\.type\)/, "push lands on its segment");
assert.match(layout, /segmentForLegacyRoute\(route\)/, "legacy route lands on its segment");

/* --- Web nav: 4 tabs, combined badge, alias, segments --- */
const bottomNav = read("components/BottomNavigation.tsx");
assert.doesNotMatch(bottomNav, /label: "Inbox"/, "no Inbox dock icon on web");
assert.match(bottomNav, /grid-cols-4/);
assert.match(bottomNav, /badges\.whispers \+ badges\.alerts/, "whispers+alerts badge, DM excluded");
assert.match(read("app/inbox/page.tsx"), /<InboxScreen \/>/, "web inbox is a real page");
assert.equal(exists("components/inbox/InboxScreen.tsx"), true);
const webWhispers = read("app/notifications/page.tsx");
assert.doesNotMatch(webWhispers, /value: "inbox"/, "no Inbox segment web");
assert.match(webWhispers, /tab.*=== "inbox"[\s\S]*?location\.replace\("\/inbox"\)/, "legacy ?tab=inbox -> /inbox");
assert.doesNotMatch(webWhispers, /InboxScreen/, "inbox not embedded in Whispers web");
assert.match(webWhispers, /smartDefaultSegment/);
assert.match(webWhispers, /WHISPERS_SEGMENT_STORAGE_KEY/);
assert.match(read("components/dashboard/DashboardSidebar.tsx"), /href: "\/inbox"/, "sidebar Messages -> /inbox");
assert.match(read("components/dashboard/DashboardTopbar.tsx"), /href="\/inbox"/, "topbar chat icon -> /inbox");
assert.doesNotMatch(read("components/dashboard/DashboardTopbar.tsx"), /NotificationBell/, "no header bell web");
assert.match(read("components/dashboard/DashboardTopbar.tsx"), /router\.prefetch\("\/inbox"\)/, "inbox route prefetched");
/* Header inbox icon must actually RENDER VISIBLE, not just exist in JSX:
   legacy mobile CSS hid a[href="/inbox"] (from when Inbox was a tab and
   the bell held the header slot), stranding phone users (2027-01-01). */
const topbar = read("components/dashboard/DashboardTopbar.tsx");
assert.match(topbar, /label="Open messages" count=\{badges\.chats\}/, "inbox icon aria label + DM badge");
assert.ok(
  topbar.indexOf("dashboard-theme-toggle") < topbar.indexOf('href="/inbox"') &&
  topbar.indexOf('href="/inbox"') < topbar.indexOf('href="/profile"'),
  "inbox icon sits after theme toggle, before avatar"
);
const globalsCss = read("app/globals.css");
assert.doesNotMatch(
  globalsCss,
  /a\.dashboard-top-action\[href="\/inbox"\]\s*\{\s*display:\s*none/,
  "no CSS hides the header inbox icon at any breakpoint"
);
assert.match(
  globalsCss,
  /a\.dashboard-top-action\[href="\/inbox"\]\s*\{\s*display:\s*grid/,
  "header inbox icon explicitly visible on mobile"
);
const nativeHome = read("whisper-native/app/(tabs)/feed.tsx");
assert.ok(
  nativeHome.indexOf('accessibilityLabel="Search whispers"') < nativeHome.indexOf('accessibilityLabel="Open messages"') &&
  nativeHome.indexOf('accessibilityLabel="Open messages"') < nativeHome.indexOf('accessibilityLabel="Open your profile"'),
  "native header: search, inbox icon, avatar order"
);
assert.match(nativeHome, /unreadMessages/, "native inbox icon wears DM unread badge");
assert.match(read("components/inbox/InboxScreen.tsx"), /inboxSnapshot/, "cache-first inbox paint");
assert.match(read("lib/push/useRegisterPushNotifications.ts"), /"\/inbox"/, "DM push -> inbox page");
assert.match(read("lib/push/useRegisterPushNotifications.ts"), /tab=whispers/, "whisper push -> Whispers segment");

console.log("whispers segments: ok");

/* --- No rings around faces; Active rail opens profile, not /u/ --- */
const railWeb = read("components/dashboard/HomePeopleRail.tsx");
assert.match(railWeb, /href=\{`\/people\/\$\{friend\.id\}`\} prefetch/, "active friend -> profile");
assert.match(railWeb, /href=\{`\/people\/\$\{person\.id\}`\} prefetch/, "suggested person -> profile");
assert.doesNotMatch(railWeb, /\/u\/\$\{encodeURIComponent/, "rail never opens anonymous-send");
assert.doesNotMatch(read("components/dashboard/HomePeopleRail.module.css"), /linear-gradient/, "no rail ring gradient");
assert.doesNotMatch(read("app/globals.css"), /\.avatar-ring \{\n  padding: 2px;/, "no hairline avatar ring");
assert.doesNotMatch(read("app/globals.css"), /conic-gradient\(from 210deg/, "no header avatar conic ring");
const railNative = read("whisper-native/components/home/HomePeopleRail.tsx");
assert.match(railNative, /backgroundColor: "transparent"/, "native rail plain, no ring");
assert.match(railNative, /prefetchRouteShell\(\{ pathname: "\/u", params: \{ userId: friend\.id \} \}\)/, "profile press-in prefetch");
assert.doesNotMatch(read("whisper-native/app/(tabs)/feed.tsx"), /borderColor: COLORS\.violet,\n      padding: 1/, "no native header avatar ring");
console.log("rings + profile routing: ok");

/* --- Web QR popup matches native sheet --- */
const hero = read("components/dashboard/AnonymousLinkHero.tsx");
assert.match(hero, /Point a camera here to open your Whisper link\./, "native subtitle");
assert.match(hero, /rgba\(0,0,0,0\.5\)/, "dark scrim, no blur");
assert.doesNotMatch(hero, /backdrop-blur|backdropFilter/, "no popup blur");
assert.match(hero, /event\.key === "Escape"/, "Esc closes");
assert.match(hero, /aria-modal="true"/, "modal a11y");
assert.match(hero, /translateY\(24px\)/, "premium downward exit");
console.log("qr popup: ok");
