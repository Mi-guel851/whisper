/*
 * OS integration: the pieces that only exist at the seam between React Native
 * and Android — system-bar appearance, the window surface behind them, chat
 * drafts that survive unmount, the Bluetooth permission a headset needs, and
 * the permission/plugin rules that make `expo prebuild` produce a shippable
 * manifest.
 *
 * Pure logic is imported and exercised; wiring is asserted against the source,
 * the same way the rest of this suite covers native-adjacent code that cannot
 * run in Node.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { navigationBarStyleFor, statusBarStyleFor } from "../lib/systemBarsCore.ts";
import { chatDraftKey, sanitizeChatDraft, CHAT_DRAFT_MAX_CHARS } from "../lib/chatDraftCore.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const appJson = JSON.parse(read("../app.json"));

test("the navigation bar follows the APP theme, not the device theme", () => {
  /* expo-navigation-bar names the bar, not the buttons: a light theme needs
     dark icons, and that is spelled "dark". The mapping must never be the
     naive same-name copy. */
  assert.equal(navigationBarStyleFor("light"), "dark");
  assert.equal(navigationBarStyleFor("dark"), "light");
  assert.equal(navigationBarStyleFor("mono"), "light");
  assert.equal(statusBarStyleFor("light"), "dark");
  assert.equal(statusBarStyleFor("dark"), "light");
  assert.equal(statusBarStyleFor("mono"), "light");

  const bars = read("../lib/systemBars.ts");
  assert.match(bars, /\.setStyle\(navigationBarStyleFor\(theme\)\)/);
  assert.doesNotMatch(bars, /style:\s*"auto"/, "the device theme is the wrong input");
  /* The module is resolved lazily: a static import would throw while the
     bundle evaluates on a binary that predates it (see the OTA test in
     native-service-contract.test.mjs). */
  assert.doesNotMatch(bars, /^import \* as NavigationBar/m);
  assert.match(bars, /import type \* as NavigationBarApi/);
});

test("one component owns both bars and repaints the window surface", () => {
  const layout = read("../app/_layout.tsx");
  assert.match(layout, /<SystemBars \/>/);
  assert.doesNotMatch(layout, /<StatusBar style=/, "the themed bar is no longer mounted separately");

  const component = read("../components/SystemBars.tsx");
  assert.match(component, /applyNavigationBarAppearance\(resolvedTheme\)/);
  assert.match(component, /SystemUI\.setBackgroundColorAsync\(palette\.colors\.background\)/);
  assert.match(component, /AppState\.addEventListener\("change"/, "an activity can be recreated while JS lives");
});

test("the haptics switch is a device preference, not a per-launch default", () => {
  const haptics = read("../lib/haptics.ts");
  assert.match(haptics, /const HAPTICS_KEY = "whisper:haptics-enabled"/);
  assert.match(haptics, /AsyncStorage\.getItem\(HAPTICS_KEY\)/);
  assert.match(haptics, /AsyncStorage\.setItem\(HAPTICS_KEY/);
  const layout = read("../app/_layout.tsx");
  assert.match(layout, /void loadHapticsPreference\(\);/);
});

test("a chat draft is keyed by account AND conversation, and bounded by the column", () => {
  assert.equal(CHAT_DRAFT_MAX_CHARS, 5000, "direct_messages_content_len_check");
  assert.equal(chatDraftKey("user-1", "conv-1"), "whisper:chat-draft:v1:user-1:conv-1");
  assert.notEqual(chatDraftKey("user-1", "conv-1"), chatDraftKey("user-2", "conv-1"));
  assert.notEqual(chatDraftKey("user-1", "conv-1"), chatDraftKey("user-1", "conv-2"));

  assert.equal(sanitizeChatDraft("  hello  "), "  hello  ", "inner text is preserved verbatim");
  assert.equal(sanitizeChatDraft("   \n\t "), "", "a whitespace-only composer is not a draft");
  assert.equal(sanitizeChatDraft(null), "");
  assert.equal(sanitizeChatDraft(42), "");
  assert.equal(sanitizeChatDraft("x".repeat(CHAT_DRAFT_MAX_CHARS + 1)).length, CHAT_DRAFT_MAX_CHARS);
});

test("the conversation screen restores a draft and flushes it on leave", () => {
  const screen = read("../app/conversation.tsx");
  assert.match(screen, /loadChatDraft\(userId, conversationId\)/);
  assert.match(screen, /if \(draftStore\.get\(\)\) return;/, "typing always wins over a slow disk read");
  assert.match(screen, /saveChatDraft\(userId, conversationId, draftStore\.get\(\)\)/);
  assert.match(screen, /void saveChatDraft\(userId, conversationId, draftStore\.get\(\)\);\n    \};/, "cleanup flushes");
});

test("a call asks for Nearby devices before audio routing, and never gates on refusal", () => {
  const permissions = read("../lib/calls/callPermissions.ts");
  assert.match(permissions, /PermissionsAndroid\.PERMISSIONS\.BLUETOOTH_CONNECT/);
  assert.match(permissions, /Number\(Platform\.Version\) < 31/);

  const session = read("../lib/calls/callSession.ts");
  assert.match(session, /await ensureCallBluetoothPermission\(\);/);
  assert.match(session, /does not gate the call/);
});

test("the Android settings deep links carry the package, and the call row targets its channel", () => {
  const presence = read("../lib/backgroundPresence.ts");
  assert.match(presence, /android\.provider\.extra\.APP_PACKAGE/);
  assert.match(presence, /android\.provider\.extra\.CHANNEL_ID/);
  assert.match(presence, /Constants\.expoConfig\?\.android\?\.package/);

  const settings = read("../app/settings.tsx");
  assert.match(settings, /openNotificationSettings\(RINGING_CHANNEL_ID\)/);
  assert.match(settings, /openNotificationSettings\(\)\.then/);
});

test("channel declarations are asserted once per install/version, not on every launch", () => {
  const push = read("../lib/push.ts");
  assert.match(push, /const CHANNELS_READY_KEY = "whisper:notification-channels-ready"/);
  assert.match(push, /const CHANNEL_SCHEMA = \d+;/, "a schema bump is how a JS-only OTA re-asserts a changed channel");
  assert.match(push, /if \(\(await AsyncStorage\.getItem\(CHANNELS_READY_KEY\)\) === stamp\)/);
  assert.match(push, /await ensureAndroidNotificationChannels\(\);/);
  assert.match(push, /await restoreCustomChannelsOnLaunch\(\);/, "device-owned custom channels are still restored each launch");
});

test("the battery button opens Whisper's own app page, not the list of every app", () => {
  const presence = read("../lib/backgroundPresence.ts");
  const fn = presence.slice(presence.indexOf("export async function openBatteryOptimizationSettings"));
  assert.match(fn, /await Linking\.openSettings\(\);/);
  assert.doesNotMatch(fn, /sendIntent\("android\.settings\.APPLICATION_DETAILS_SETTINGS"\)/);
});

test("muting from the tray also retires the alert it acted on", () => {
  const actions = read("../lib/messageNotificationActions.ts");
  const mute = actions.slice(actions.indexOf("async function muteConversation"));
  assert.match(mute, /await dismissDeviceNotification\(conversationId\);/);
});

test("app.json requests no permission the app cannot use", () => {
  const permissions = appJson.expo.android.permissions;
  for (const forbidden of [
    "android.permission.SYSTEM_ALERT_WINDOW",
    "android.permission.READ_MEDIA_IMAGES",
    "android.permission.READ_MEDIA_VIDEO",
    "android.permission.READ_MEDIA_AUDIO",
    "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
    "android.permission.READ_EXTERNAL_STORAGE",
    "android.permission.WRITE_EXTERNAL_STORAGE",
  ]) {
    assert.ok(!permissions.includes(forbidden), `${forbidden} is not used`);
  }
  assert.ok(permissions.includes("android.permission.BLUETOOTH_CONNECT"));

  const plugins = appJson.expo.plugins;
  const named = (name) => plugins.find((entry) => (Array.isArray(entry) ? entry[0] : entry) === name);
  const nav = named("expo-navigation-bar");
  assert.ok(nav, "the system-bar module must be a config plugin");
  assert.equal(nav[1].enforceContrast, true);

  const media = named("expo-media-library");
  assert.deepEqual(media[1].granularPermissions, [], "the app saves, it never reads the library");

  /* The only foreground service Whisper starts is the live call. expo-audio's
     media-playback service/type would otherwise sit in the merged manifest for
     a capability (background playback) nothing uses. */
  const audio = named("expo-audio");
  assert.equal(audio[1].enableBackgroundPlayback, false);
  assert.equal(audio[1].enableBackgroundRecording, false);

  assert.ok(!("navigationBar" in appJson.expo.android), "leanBack visibility would fight the themed bar");
});

test("prebuild's final manifest strips library/template permissions and caps storage", () => {
  const plugin = read("../plugins/withWhisperAndroid.js");
  for (const name of [
    "android.permission.SYSTEM_ALERT_WINDOW",
    "android.permission.READ_MEDIA_IMAGES",
    "android.permission.READ_MEDIA_VIDEO",
    "android.permission.READ_MEDIA_AUDIO",
    "android.permission.READ_MEDIA_VISUAL_USER_SELECTED",
  ]) {
    assert.ok(plugin.includes(`"${name}"`), `${name} is in the drop list`);
  }
  assert.match(plugin, /"tools:node": "remove"/);
  assert.match(plugin, /"android:maxSdkVersion"\] \|\| "32"/);
  assert.doesNotMatch(plugin, /REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",/, "no restricted battery permission");
});

test("plugin order cannot break prebuild: the call plugin accepts kt and the ringing plugin self-heals", () => {
  const calls = read("../plugins/withWhisperCallService.js");
  assert.match(calls, /language !== "kt" && cfg\.modResults\.language !== "kotlin"/);

  const incoming = read("../plugins/withWhisperIncomingCall.js");
  assert.match(incoming, /companionPatchesPresent\(notificationsRoot\)/);
  assert.match(incoming, /require\("\.\/withWhisperNotifications"\)/);
  assert.match(incoming, /notificationsPlugin\.applyPatch\(projectRoot\)/);
});
