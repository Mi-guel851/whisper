import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { startPushRegistrationRetry } from "../lib/pushRegistrationRetry.ts";

const require = createRequire(import.meta.url);
const loadTsx = require("./helpers/load-tsx.cjs");
const file = (path) => fileURLToPath(new URL(path, import.meta.url));
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
const flush = () => new Promise((done) => setImmediate(done));

// Execute the actual token, registration, foreground-handler and device-session
// modules. Only the native boundary, storage and Supabase transport are faked.
function harness() {
  const state = {
    user: "account-a",
    nativeToken: "installation-new",
    permission: "granted",
    permissionRequests: 0,
    profileEnabled: true,
    activeChat: "chat-a",
    data: new Map([["whisper:notification-channels-ready", "4:1.2.2"]]),
    rows: new Map(),
    calls: [],
    events: [],
    v2Error: null,
    legacyError: null,
    failTokenWrite: false,
    previewResult: true,
    soundResult: "synced",
  };
  const storage = {
    getItem: async (key) => state.data.get(key) ?? null,
    setItem: async (key, value) => {
      if (state.failTokenWrite && key === "whisper:push-token") throw new Error("storage failed " + value);
      state.data.set(key, value);
    },
    removeItem: async (key) => { state.data.delete(key); },
  };
  const notifications = {
    AndroidImportance: { HIGH: 4, MAX: 5, DEFAULT: 3 },
    AndroidNotificationVisibility: { PRIVATE: 0 },
    AndroidAudioUsage: { NOTIFICATION: 1 },
    AndroidAudioContentType: { SONIFICATION: 1 },
    setNotificationHandler: (handler) => { state.handler = handler; },
    setNotificationCategoryAsync: async () => {},
    getPermissionsAsync: async () => ({ status: state.permission }),
    requestPermissionsAsync: async () => { state.permissionRequests++; return { status: state.permission }; },
    getDevicePushTokenAsync: async () => ({ data: state.nativeToken, type: "android" }),
    addPushTokenListener: (listener) => { state.tokenListener = listener; return { remove: () => { state.removed = true; } }; },
    dismissAllNotificationsAsync: async () => { state.events.push("dismiss"); },
    clearLastNotificationResponseAsync: async () => {},
  };
  const supabase = {
    auth: { getSession: async () => ({ data: { session: state.user ? { user: { id: state.user } } : null }, error: null }) },
    rpc: async (name, args) => {
      state.calls.push({ name, args });
      if (name === "register_device_token_v2" || name === "register_device_token") {
        const user = state.user; // The authenticated caller at request creation.
        if (name === "register_device_token_v2" && state.registerStarted) {
          state.registerStarted.resolve();
          await state.registerContinue.promise;
        }
        const error = name === "register_device_token_v2" ? state.v2Error : state.legacyError;
        if (error) return { error };
        state.rows.set(args.p_fcm_token, user);
        state.events.push("registered:" + user);
        return { error: null };
      }
      return { data: name === "set_device_message_preview" ? state.previewResult : true, error: null };
    },
    from: (table) => {
      if (table === "profiles") return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { push_notifications: state.profileEnabled } }) }) }) };
      assert.equal(table, "device_tokens");
      return {
        upsert: async (row) => { state.calls.push({ name: "upsert", row }); state.rows.set(row.fcm_token, row.user_id); return { error: null }; },
        delete: () => ({ eq: (firstKey, token) => ({ eq: async (secondKey, user) => {
          assert.equal(firstKey, "fcm_token");
          assert.equal(secondKey, "user_id");
          state.events.push("revoke:" + user);
          if (state.rows.get(token) === user) state.rows.delete(token);
          return { error: null };
        } }) }),
      };
    },
  };
  const pushToken = loadTsx(file("../lib/pushToken.ts"), {
    "@react-native-async-storage/async-storage": { __esModule: true, default: storage },
  });
  const push = loadTsx(file("../lib/push.ts"), {
    "@react-native-async-storage/async-storage": { __esModule: true, default: storage },
    "expo-constants": { __esModule: true, default: { expoConfig: { version: "1.2.2" } } },
    "expo-device": { isDevice: true },
    "expo-notifications": notifications,
    "react-native": { Platform: { OS: "android" }, AppState: { get currentState() { return state.appState ?? "active"; } } },
    "./activeConversation": { activeConversationId: () => state.activeChat },
    "./coins": { MISSING_FUNCTION_CODES: new Set(["PGRST202", "42883"]) },
    "./notificationPolicy": { getMessagePreviewMode: async () => "hidden" },
    "./notificationSoundsCore": { allSoundChannels: () => [] },
    "./notificationSounds": {
      restoreCustomChannelsOnLaunch: async () => {},
      syncNotificationSoundsToServer: async () => { state.events.push("sync-sounds"); return state.soundResult; },
    },
    "./pushToken": pushToken,
    "./pushRecovery": { enrollPushRecovery: async () => true, deactivatePushRecovery() {} },
    "./supabase": { supabase, authRequest: async (_operation, request) => request() },
    "@/lib/theme": { COLORS: { cyan: "#00ffff" } },
  });
  const device = loadTsx(file("../lib/deviceSession.ts"), {
    "expo-notifications": notifications,
    "./calls/pendingRing": { takePendingRing: async () => null },
    "./notificationPolicy": { setNotificationsSignedIn: async (value) => { state.events.push("gate:" + value); } },
    "./intentQueue": { setIntentOwner: () => {} },
    "./outbox": { setOutboxAccount: () => {}, kickOutbox: () => {} },
    "./feedOfflineStore": { removeFeedHistory() {} },
    "./push": { clearBadge: async () => {} },
    "./typing": { typingManager: { setTyping: async () => {}, setRecording: async () => {}, clearOwner: () => {}, subscribe: () => () => {} } },
    "./pushToken": pushToken,
    "./messageReceipts": { clearMessageReceipts: async () => {} },
    "./supabase": { supabase },
  });
  return { state, pushToken, push, device };
}

test("failed backend registration retains the last revocable token and never returns a false success", async () => {
  const { state, pushToken, push } = harness();
  pushToken.activatePushTokenOwner("account-a");
  state.data.set("whisper:push-token", "installation-old");
  state.rows.set("installation-old", "account-a");
  state.v2Error = { code: "42501", message: "refused installation-new" };
  assert.equal(await push.registerForPushNotifications("account-a"), null);
  assert.equal(state.data.get("whisper:push-token"), "installation-old");
  assert.equal(state.rows.get("installation-old"), "account-a");
  assert.deepEqual(state.calls.map((call) => call.name), ["register_device_token_v2"]);
  assert.equal(state.events.includes("sync-sounds"), false);
});

test("rotation saves only after acceptance, cleans only this account's old token, and restores preview and sounds", async () => {
  const { state, pushToken, push } = harness();
  pushToken.activatePushTokenOwner("account-a");
  state.data.set("whisper:push-token", "installation-old");
  state.rows.set("installation-old", "account-a");
  state.rows.set("other-device", "account-a");
  state.rows.set("other-account-device", "account-b");
  assert.equal(await push.registerForPushNotifications("account-a"), "installation-new");
  assert.equal(state.data.get("whisper:push-token"), "installation-new");
  assert.equal(state.rows.has("installation-old"), false);
  assert.equal(state.rows.get("other-device"), "account-a");
  assert.equal(state.rows.get("other-account-device"), "account-b");
  assert.equal(state.rows.get("installation-new"), "account-a");
  const preview = state.calls.find((call) => call.name === "set_device_message_preview");
  assert.equal(preview.args.p_fcm_token, "installation-new");
  assert.equal(preview.args.p_mode, "hidden");
  assert.ok(state.events.includes("sync-sounds"));
});

test("a preference-sync failure reports an incomplete resync but retains the accepted token for sign-out", async () => {
  const { state, pushToken, push } = harness();
  pushToken.activatePushTokenOwner("account-a");
  state.previewResult = false;
  assert.equal(await push.registerForPushNotifications("account-a"), null);
  assert.equal(state.rows.get("installation-new"), "account-a");
  assert.equal(state.data.get("whisper:push-token"), "installation-new");
  state.previewResult = true;
  state.soundResult = "failed";
  assert.equal(await push.registerForPushNotifications("account-a"), null);
  state.soundResult = "synced";
  assert.equal(await push.registerForPushNotifications("account-a"), "installation-new");
});

test("registration checks the expected account and only falls back when an RPC is missing", async () => {
  const { state, pushToken, push } = harness();
  pushToken.activatePushTokenOwner("account-a");
  state.user = "account-b";
  assert.equal(await push.saveDeviceToken("new", "android", "account-a"), false);
  assert.equal(state.calls.length, 0);
  state.user = "account-a";
  state.v2Error = { code: "PGRST202", message: "missing" };
  assert.equal(await push.saveDeviceToken("new", "android", "account-a"), true);
  assert.deepEqual(state.calls.slice(0, 2).map((call) => call.name), ["register_device_token_v2", "register_device_token"]);
  assert.equal(state.calls.some((call) => call.name === "upsert"), false);
});

test("the legacy upsert fallback runs only when both registration RPCs are missing and still syncs preferences", async () => {
  const { state, pushToken, push } = harness();
  pushToken.activatePushTokenOwner("account-a");
  state.v2Error = { code: "PGRST202" };
  state.legacyError = { code: "42883" };
  assert.equal(await push.saveDeviceToken("fallback-token", "android", "account-a"), true);
  assert.deepEqual(state.calls.slice(0, 3).map((call) => call.name), ["register_device_token_v2", "register_device_token", "upsert"]);
  assert.equal(state.rows.get("fallback-token"), "account-a");
  assert.equal(state.data.get("whisper:push-token"), "fallback-token");
  assert.ok(state.calls.some((call) => call.name === "set_device_message_preview"));
  assert.ok(state.events.includes("sync-sounds"));
});

test("a locally unrememberable token is rolled back for this account and sensitive errors are not logged", async () => {
  const { state, pushToken, push } = harness();
  pushToken.activatePushTokenOwner("account-a");
  state.data.set("whisper:push-token", "installation-old");
  state.rows.set("installation-old", "account-a");
  state.rows.set("other-device", "account-a");
  state.failTokenWrite = true;
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.map(String).join(" "));
  try {
    assert.equal(await push.saveDeviceToken("sensitive-test-token", "android", "account-a"), false);
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(state.rows.has("sensitive-test-token"), false);
  assert.equal(state.rows.get("installation-old"), "account-a");
  assert.equal(state.rows.get("other-device"), "account-a");
  assert.equal(state.data.get("whisper:push-token"), "installation-old");
  assert.ok(warnings.length > 0);
  assert.equal(warnings.join(" ").includes("sensitive-test-token"), false);
});

test("even an untrusted backend error code cannot put a token in logs", async () => {
  const { state, pushToken, push } = harness();
  pushToken.activatePushTokenOwner("account-a");
  state.v2Error = { code: "SECRET123", message: "SECRET123" };
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.map(String).join(" "));
  try { assert.equal(await push.saveDeviceToken("SECRET123", "android", "account-a"), false); }
  finally { console.warn = originalWarn; }
  assert.equal(warnings.join(" ").includes("SECRET123"), false);
});

test("sign-out gates immediately, waits for an in-flight rotation, and cannot erase the next account's registration", async () => {
  const { state, push, device } = harness();
  state.rows.set("other-device", "account-a");
  state.data.set("whisper:push-token", "installation-old");
  state.rows.set("installation-old", "account-a");
  await device.enterDeviceSession("account-a");
  state.registerStarted = deferred();
  state.registerContinue = deferred();
  const oldRegistration = push.saveDeviceToken("rotated-a", "android", "account-a");
  await state.registerStarted.promise;
  const leaving = device.releaseDeviceSession("account-a", { revokeToken: true });
  const entering = device.enterDeviceSession("account-b");
  state.user = "account-b";
  const newRegistration = push.saveDeviceToken("new-b", "android", "account-b");
  await flush();
  assert.ok(state.events.includes("gate:false"), "native gate closes while the old RPC is still blocked");
  assert.equal(state.rows.has("new-b"), false, "the next registration cannot overtake sign-out");
  state.registerContinue.resolve();
  assert.equal(await oldRegistration, false, "the old account left during its registration");
  await leaving;
  await entering;
  assert.equal(await newRegistration, true);
  assert.equal(state.rows.has("rotated-a"), false);
  assert.equal(state.rows.has("installation-old"), false);
  assert.equal(state.rows.get("new-b"), "account-b");
  assert.equal(state.rows.get("other-device"), "account-a");
  assert.equal(state.data.get("whisper:push-token"), "new-b");
  assert.ok(state.events.indexOf("gate:false") < state.events.indexOf("revoke:account-a"));
  assert.ok(state.events.indexOf("revoke:account-a") < state.events.indexOf("dismiss"));
  const before = state.events.slice();
  await device.releaseDeviceSession("account-a", { revokeToken: true });
  assert.deepEqual(state.events, before, "a late release for A cannot gate or clear B");
});

test("the native token-refresh listener registers the rotated installation and is removed on cleanup", async () => {
  const { state, pushToken, push } = harness();
  pushToken.activatePushTokenOwner("account-a");
  const stop = push.watchPushTokenRefresh("account-a");
  state.tokenListener({ type: "unknown", data: "ignored" });
  state.tokenListener({ type: "android", data: "rotated" });
  await pushToken.serializePushTokenMutation(async () => {});
  assert.equal(state.rows.get("rotated"), "account-a");
  assert.equal(state.data.get("whisper:push-token"), "rotated");
  assert.equal(state.rows.has("ignored"), false);
  stop();
  assert.equal(state.removed, true);
});

test("permission denial is quiet on automatic retry; explicit resync can ask again", async () => {
  const { state, pushToken, push } = harness();
  pushToken.activatePushTokenOwner("account-a");
  state.permission = "denied";
  state.data.set("whisper:push-permission-asked", "1");
  assert.equal(await push.registerForPushNotifications("account-a"), null);
  assert.equal(state.permissionRequests, 0);
  assert.equal(await push.registerForPushNotifications("account-a", { prompt: true }), null);
  assert.equal(state.permissionRequests, 1);
  assert.equal(state.calls.length, 0);
});

test("the user's disabled push setting prevents token and permission requests", async () => {
  const { state, pushToken, push } = harness();
  pushToken.activatePushTokenOwner("account-a");
  state.profileEnabled = false;
  state.permission = "denied";
  assert.equal(await push.registerForPushNotifications("account-a", { prompt: true }), null);
  assert.equal(state.permissionRequests, 0);
  assert.equal(state.calls.length, 0);
});

test("sound sync clears stale custom versions and reports failed custom-channel updates", async () => {
  const calls = [];
  let customReply = { data: true, error: null };
  const loadSound = (saved) => loadTsx(file("../lib/notificationSounds.ts"), {
    "@react-native-async-storage/async-storage": { __esModule: true, default: { getItem: async () => JSON.stringify(saved) } },
    "expo-file-system": {}, "expo-document-picker": {}, "expo-audio": {}, "expo-notifications": {},
    "react-native": { Platform: { OS: "android", Version: 35 } },
    "./audioPlayer": {}, "./authTimeout": {},
    "./pushToken": { readStoredPushToken: async () => "installation" },
    "./supabase": { supabase: { rpc: async (name, args) => {
      calls.push({ name, args });
      return name === "set_device_notification_sounds" ? { data: true, error: null } : customReply;
    } } },
    "./coins": {},
    "./notificationSoundsCore": {
      prefsForServer: (prefs) => prefs, isCustomSoundKey: (value) => value === "custom",
      isSoundCategory: (value) => value === "message", isNotificationSoundKey: (value) => value === "custom",
      CUSTOM_SOUND_MAX_VERSION: 999, SOUND_CATEGORIES: [{ key: "message" }],
    },
    __fallback: (request) => request.endsWith(".wav") ? 1 : undefined,
  });
  const sounds = loadSound({ prefs: {}, custom: [], customVersion: 0 });
  assert.equal(await sounds.syncNotificationSoundsToServer(), "synced");
  assert.equal(calls[0].name, "set_device_custom_sound_version");
  assert.equal(calls[0].args.p_version, 0, "zero must replace a previous owner's custom version");
  customReply = { data: null, error: { code: "PGRST202" } };
  assert.equal(await sounds.syncNotificationSoundsToServer(), "synced", "old deployments without custom sounds still work");
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const reloaded = loadSound({ prefs: { message: "custom" }, custom: [], customVersion: 2 });
    assert.equal(await reloaded.syncNotificationSoundsToServer(), "failed");
  } finally { console.warn = originalWarn; }
});

test("a failed sound-preference read never overwrites the server and can be retried", async () => {
  let blocked = true;
  const calls = [];
  const sounds = loadTsx(file("../lib/notificationSounds.ts"), {
    "@react-native-async-storage/async-storage": { __esModule: true, default: {
      getItem: async () => {
        if (blocked) throw new Error("temporarily unavailable");
        return JSON.stringify({ prefs: {}, custom: [], customVersion: 3 });
      },
    } },
    "expo-file-system": {}, "expo-document-picker": {}, "expo-audio": {}, "expo-notifications": {},
    "react-native": { Platform: { OS: "android", Version: 35 } },
    "./audioPlayer": {}, "./authTimeout": {},
    "./pushToken": { readStoredPushToken: async () => "installation" },
    "./supabase": { supabase: { rpc: async (name, args) => {
      calls.push({ name, args }); return { data: true, error: null };
    } } },
    "./coins": {},
    "./notificationSoundsCore": { prefsForServer: (prefs) => prefs, SOUND_CATEGORIES: [], CUSTOM_SOUND_MAX_VERSION: 999, isCustomSoundKey: (value) => value === "custom" },
    __fallback: (request) => request.endsWith(".wav") ? 1 : undefined,
  });
  const originalWarn = console.warn;
  console.warn = () => {};
  try { assert.equal(await sounds.syncNotificationSoundsToServer(), "failed"); }
  finally { console.warn = originalWarn; }
  assert.equal(calls.length, 0, "unreadable local preferences are not sent as defaults");
  blocked = false;
  assert.equal(await sounds.syncNotificationSoundsToServer(), "synced");
  assert.equal(calls.find((call) => call.name === "set_device_custom_sound_version").args.p_version, 0,
    "a version without a local file must not route pushes to a missing custom channel");
});

test("foreground message presentation suppresses either conversation-id spelling but not calls or other chats", async () => {
  const { state } = harness();
  const decide = (data) => state.handler.handleNotification({ request: { content: { data } } });
  for (const data of [
    { type: "message", conversationId: "chat-a" },
    { type: "message", conversation_id: "chat-a" },
  ]) {
    const behavior = await decide(data);
    assert.equal(behavior.shouldShowBanner, false);
    assert.equal(behavior.shouldShowList, false);
    assert.equal(behavior.shouldPlaySound, false);
  }
  assert.equal((await decide({ type: "message", conversationId: "chat-b" })).shouldShowBanner, true);
  assert.equal((await decide({ type: "call", conversationId: "chat-a" })).shouldShowBanner, true);
  state.appState = "background";
  assert.equal((await decide({ type: "message", conversationId: "chat-a" })).shouldShowBanner, true);
});

test("reconnect during a failed attempt gets one bounded retry; foreground events are throttled and disposal stops them", async () => {
  let foreground, reconnect, now = 0, count = 0, stopped = 0;
  const first = deferred();
  const stop = startPushRegistrationRetry({
    register: () => { count++; return count === 1 ? first.promise : Promise.resolve("registered"); },
    onForeground: (fn) => { foreground = fn; return () => { stopped++; }; },
    onReconnect: (fn) => { reconnect = fn; return () => { stopped++; }; },
    now: () => now,
  });
  assert.equal(count, 1);
  reconnect(); reconnect(); foreground();
  assert.equal(count, 1, "at most one registration is in flight");
  first.resolve(null);
  await flush();
  assert.equal(count, 2, "one reconnect was retained after the failure");
  foreground();
  await flush();
  assert.equal(count, 2, "ordinary foreground churn is throttled");
  now += 30_001;
  foreground();
  await flush();
  assert.equal(count, 3);
  stop();
  now += 30_001;
  reconnect(); foreground();
  await flush();
  assert.equal(count, 3);
  assert.equal(stopped, 2);
});

test("stopping while a registration is in flight cancels its queued reconnect", async () => {
  let reconnect, count = 0;
  const first = deferred();
  const stop = startPushRegistrationRetry({
    register: () => { count++; return first.promise; },
    onForeground: () => () => {},
    onReconnect: (fn) => { reconnect = fn; return () => {}; },
  });
  reconnect();
  stop();
  first.resolve(null);
  await flush();
  assert.equal(count, 1);
});

