/**
 * INBOX MERGED INTO WHISPERS — nav, badge, deep-link and alias guards.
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
assert.deepEqual([...WHISPERS_SEGMENTS], ["whispers", "inbox", "alerts"]);
assert.equal(parseWhispersSegment("inbox"), "inbox");
assert.equal(parseWhispersSegment("nope"), null);
assert.equal(parseWhispersSegment(null), null);

/* Combined tab badge. */
assert.equal(combinedWhispersBadge({ whispers: 2, inbox: 3, alerts: 4 }), 9);
assert.equal(combinedWhispersBadge({ whispers: 0, inbox: 0, alerts: 0 }), 0);

/* Smart default: newest unread > last-used > whispers. */
assert.equal(
  smartDefaultSegment({
    unread: { whispers: 1, inbox: 1, alerts: 1 },
    newestUnreadAt: { whispers: 100, inbox: 300, alerts: 200 },
    lastUsed: "alerts",
  }),
  "inbox",
  "newest unread wins over last-used"
);
assert.equal(
  smartDefaultSegment({
    unread: { whispers: 0, inbox: 0, alerts: 0 },
    lastUsed: "inbox",
  }),
  "inbox",
  "nothing unread restores last-used"
);
assert.equal(
  smartDefaultSegment({ unread: { whispers: 0, inbox: 0, alerts: 0 }, lastUsed: null }),
  "whispers"
);
assert.equal(
  smartDefaultSegment({
    unread: { whispers: 2, inbox: 0, alerts: 0 },
    lastUsed: "alerts",
  }),
  "whispers",
  "unread beats last-used even without a timestamp"
);

/* Notification kind -> segment. */
assert.equal(segmentForNotificationKind("message"), "inbox");
assert.equal(segmentForNotificationKind("whisper"), "whispers");
assert.equal(segmentForNotificationKind("friend_request"), "alerts");
assert.equal(segmentForNotificationKind(undefined), "alerts");

/* Legacy routes alias into segments. */
assert.equal(segmentForLegacyRoute("/inbox"), "inbox");
assert.equal(segmentForLegacyRoute("/notifications?tab=alerts"), "whispers");
assert.equal(segmentForLegacyRoute("/dashboard"), null);

/* --- Native nav: 4 tabs, no Inbox icon, combined badge, swipe order --- */
const navigation = read("whisper-native/lib/navigation.ts");
assert.match(navigation, /TAB_NAMES = \["feed", "discover", "notifications", "profile"\]/);
assert.match(navigation, /inbox: "notifications"/, "legacy inbox alias -> Whispers tab");
const tabBar = read("whisper-native/lib/nativeTabBar.ts");
assert.doesNotMatch(tabBar, /name: "dms"/, "no Inbox dock item");
assert.match(tabBar, /unreadWhispers \+ badges\.unreadMessages \+ badges\.unreadAlerts/, "combined badge");
const swipe = read("whisper-native/lib/tabSwipe.ts");
assert.doesNotMatch(swipe, /dms: "Inbox"/);
assert.match(swipe, /notifications: "Whispers"/);
assert.equal(exists("whisper-native/app/(tabs)/dms.tsx"), false, "dms tab route gone");
assert.equal(exists("whisper-native/screens/InboxScreen.tsx"), true, "inbox reused as component");
assert.match(read("whisper-native/app/inbox.tsx"), /notifications\?tab=inbox/, "native alias redirect");
const nativeWhispers = read("whisper-native/app/(tabs)/notifications.tsx");
assert.match(nativeWhispers, /key: "inbox", label: "Inbox"/);
assert.match(nativeWhispers, /<InboxScreen embedded active=\{tab === "inbox"\}/);
assert.match(nativeWhispers, /smartDefaultSegment/);
assert.match(nativeWhispers, /WHISPERS_SEGMENT_STORAGE_KEY/, "last-used persisted");
assert.match(nativeWhispers, /badges\.unreadMessages/, "inbox segment badge");
assert.match(nativeWhispers, /MOTION\.spatial\.fast/, "slider uses motion scheme");
const layout = read("whisper-native/app/_layout.tsx");
assert.match(layout, /segmentForNotificationKind\(hint\.type\)/, "push lands on its segment");
assert.match(layout, /segmentForLegacyRoute\(route\)/, "legacy route lands on its segment");

/* --- Web nav: 4 tabs, combined badge, alias, segments --- */
const bottomNav = read("components/BottomNavigation.tsx");
assert.doesNotMatch(bottomNav, /label: "Inbox"/, "no Inbox dock icon on web");
assert.match(bottomNav, /grid-cols-4/);
assert.match(bottomNav, /badges\.whispers \+ badges\.chats \+ badges\.alerts/, "combined badge");
assert.match(read("app/inbox/page.tsx"), /redirect\("\/notifications\?tab=inbox"\)/, "web alias redirect");
assert.equal(exists("components/inbox/InboxScreen.tsx"), true);
const webWhispers = read("app/notifications/page.tsx");
assert.match(webWhispers, /value: "inbox"/);
assert.match(webWhispers, /<InboxScreen embedded onUnreadChange=\{setInboxUnread\}/);
assert.match(webWhispers, /smartDefaultSegment/);
assert.match(webWhispers, /WHISPERS_SEGMENT_STORAGE_KEY/);
assert.match(read("components/dashboard/DashboardSidebar.tsx"), /\/notifications\?tab=inbox/, "drawer/sidebar Messages");
assert.match(read("components/dashboard/DashboardTopbar.tsx"), /\/notifications\?tab=inbox/, "topbar shortcut");
assert.match(read("lib/push/useRegisterPushNotifications.ts"), /tab=inbox/, "DM push -> Inbox segment");
assert.match(read("lib/push/useRegisterPushNotifications.ts"), /tab=whispers/, "whisper push -> Whispers segment");

console.log("whispers segments: ok");
