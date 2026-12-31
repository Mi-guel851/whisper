import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => readFile(path.join(here, "..", relative), "utf8");
const readRoot = (relative) => readFile(path.join(here, "..", "..", relative), "utf8");

/* 2026-12-30 native stability/performance pass. Each guard pins a root cause
   that made the app feel slow or fragile, not a cosmetic preference. */

test("feed open: Android fade, fetch on focus, seeded rows never skeleton-blanked", async () => {
  const route = await read("app/public-feed.tsx");
  assert.match(route, /Platform\.OS === "android" \? FAST_ANDROID_PUSH_TRANSITION : PUBLIC_FEED_TRANSITION/,
    "public feed must not override Android back to the 400ms slide");
  const feed = await read("screens/feed/PublicFeedScreen.tsx");
  assert.match(feed, /if \(isOnline\(\) && !paintable && !cachedForQuery\) setSkeletonScreen\(true\);/);
  const focus = feed.slice(feed.indexOf("useFocusEffect(useCallback(() => {\n    let alive = true;"));
  assert.ok(focus.indexOf("openReloadRef.current(false)") < focus.indexOf("const work = scheduleUiWork"),
    "the feed fetch starts on focus, not after transition-end + idle");
  assert.match(feed, /const candidateSize = reset && options\.refresh \? 40 : FEED_PAGE_SIZE;/,
    "refresh never asks past the server clamp");
});

test("feed pagination cannot stall on a duplicate page and hasMore uses the raw page", async () => {
  const feed = await read("screens/feed/PublicFeedScreen.tsx");
  assert.match(feed, /for \(let attempt = 0; attempt < 3; attempt\+\+\)/);
  assert.match(feed, /const nextOffset = reset \? 0 : offsetRef\.current;/,
    "chained pages read the synchronous offset, not stale state");
  const lib = await read("lib/feed.ts");
  assert.match(lib, /hasMore: raw\.length === limit/);
  assert.match(lib, /hasMore: rawLegacy\.length === limit/);
  assert.match(lib, /const \[profileResult, displayResult, galleryResult\] = await Promise\.all\(\[/,
    "identity hydration is parallel, not three sequential round-trips");
});

test("no unfiltered global realtime channels on the feed or presence heartbeat", async () => {
  const feed = await read("screens/feed/PublicFeedScreen.tsx");
  assert.doesNotMatch(feed, /feed-views/);
  const presence = await read("lib/presence.ts");
  const reaffirm = presence.slice(presence.indexOf("private startReaffirming()"));
  assert.doesNotMatch(reaffirm.slice(0, reaffirm.indexOf("private stopReaffirming")),
    /\.track\(/, "periodic re-track is a broadcast storm on a global channel");
  assert.match(presence, /ids\.every\(\(id, i\) => this\.users\[i\]\?\.id === id\)/,
    "unchanged presence membership does not re-emit");
});

test("timeline avatars do no per-recycle SQLite or network subscription work", async () => {
  const avatar = await read("components/Avatar.tsx");
  assert.match(avatar, /const lean = timeline && !persistent;/);
  assert.match(avatar, /useNetworkState\(!lean\)/);
  assert.match(avatar, /useEffect\(\(\)=>\{if\(lean\)return;/);
  const dms = await read("screens/InboxScreen.tsx");
  assert.match(dms, /<Avatar timeline authorId=\{other\} size=\{ROW_AVATAR\}/,
    "inbox rows use the lean avatar");
});

test("inbox reaction attach preserves preview identity when unchanged", async () => {
  const shared = await readRoot("shared/inboxPreview.ts");
  assert.match(shared, /if \(same\) return \[id, message\] as const;/);
  assert.match(shared, /changed \? Object\.fromEntries\(entries\) : previews/);
});

test("notification mark-read is one server-side update, never a 1000-id round trip", async () => {
  const actions = await read("lib/messageNotificationActions.ts");
  const readPath = actions.slice(actions.indexOf("async function markConversationRead"),
    actions.indexOf("async function muteConversation"));
  assert.doesNotMatch(readPath, /\.limit\(1000\)/);
  assert.doesNotMatch(readPath, /\.in\("id", ids\)/);
  assert.match(readPath, /\.update\(\{ read_at: now, delivered_at: now \}\)[\s\S]*?\.is\("read_at", null\)/);
});

test("conversation screen is keyed by conversation so per-thread state cannot leak", async () => {
  const conv = await read("app/conversation.tsx");
  assert.match(conv, /key=\{`\$\{userId \?\? "signed-out"\}:\$\{normalizeRouteId\(params\.conversationId\)\}`\}/);
  assert.match(conv, /historicalWindow\.current = false;\s*\n\s*windowEvictions\.current\.clear\(\);/);
});

test("inbox refresh preserves row/preview identity and sorts without parse-per-compare", async () => {
  const core = await read("lib/inboxLiveCore.ts");
  assert.match(core, /reuseUnchanged\(row, liveById\.get\(row\.id\)\)/);
  assert.match(core, /previews\[id\] = reuseUnchanged\(preview, live\.previews\[id\]\)/);
  const dms = await read("screens/InboxScreen.tsx");
  assert.doesNotMatch(dms, /index=\{index\}/, "unused index prop defeats ChatCard memo on reorder");
  assert.match(dms, /sortVisibleInboxRows\(kept, pinned,/, "visible sort lives in the delta core");
  const deltaCore = await read("lib/inboxDeltaCore.ts");
  assert.match(deltaCore, /const activity = new Map\(\s*rows\.map/, "activity parsed once per row, not per compare");
});

test("home preview has no unfiltered live-prepend channel; android header blur is solid", async () => {
  const home = await read("app/(tabs)/feed.tsx");
  assert.doesNotMatch(home, /home-feed-live/);
  const chrome = await read("lib/liveChrome.ts");
  assert.match(chrome, /return platform === "ios";/,
    "live blur over a scrolling list is iOS-only; Android composites a solid header");
});

test("no unfiltered global feed/social realtime channels remain", async () => {
  const engagement = await read("lib/useFeedEngagement.ts");
  assert.doesNotMatch(engagement, /feed-social/);
  const friends = await read("app/friends.tsx");
  assert.match(friends, /table: "friend_requests", filter: `receiver_id=eq\.\$\{userId\}`/);
  assert.match(friends, /table: "friend_requests", filter: `sender_id=eq\.\$\{userId\}`/);
});

test("expo updates config is schema-valid (manual check in code)", async () => {
  const app = JSON.parse(await read("app.json"));
  assert.ok(["ON_ERROR_RECOVERY", "ON_LOAD", "WIFI_ONLY", "NEVER"].includes(app.expo.updates.checkAutomatically));
  assert.match(await read("components/UpdateReadyPrompt.tsx"), /Updates\.checkForUpdateAsync\(\)/);
});

test("OS call end hangs up; notification taps are not suppressed forever", async () => {
  const callKeep = await read("lib/calls/callKeep.ts");
  assert.match(callKeep, /addEventListener\("endCall", end\)/);
  assert.doesNotMatch(callKeep, /addEventListener\("endCall", decline\)/);
  const provider = await read("components/calls/CallSessionProvider.tsx");
  assert.match(provider, /callStatusRef\.current === "incoming"\) declineRef\.current\(\);\s*else callSession\.hangUp/);
  const push = await read("lib/push.ts");
  assert.match(push, /handledResponses = new Map<string, number>\(\)/);
  assert.match(push, /response\.notification\.date/);
  assert.match(push, /HANDLED_RESPONSE_TTL_MS/);
});

test("focus refetches are throttled and badge refresh is account-scoped", async () => {
  const notifications = await read("app/(tabs)/notifications.tsx");
  assert.match(notifications, /focusLoadedAt/);
  const friends = await read("app/friends.tsx");
  assert.doesNotMatch(friends, /friendsLoadedAt\.current = 0/);
  assert.match(friends, /reuseSet\(previous, new Set\(users\.map/);
  const badges = await read("lib/badges.ts");
  assert.match(badges, /refreshPromise && refreshFor === userId/);
});

test("inbox tap cannot double-push; transcript window is capped on realtime", async () => {
  const dms = await read("screens/InboxScreen.tsx");
  assert.match(dms, /navLockUntil/);
  assert.match(dms, /drawDistance=\{700\}/);
  const conversation = await read("app/conversation.tsx");
  assert.match(conversation, /next\.length <= 1200/);
  assert.match(conversation, /Paint once, at completion/);
});

test("corrupt local rows cannot wedge restore; session identity is stable", async () => {
  const sync = await read("lib/localFirst/sync.ts");
  assert.match(sync, /One corrupt row used to block this batch forever/);
  const session = await read("lib/session.tsx");
  assert.match(session, /previous\?\.access_token === next\?\.access_token/);
});
