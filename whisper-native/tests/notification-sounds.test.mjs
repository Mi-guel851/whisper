/**
 * Notification sounds: the pure rules, and the agreement between the native
 * client and the server sender. A mismatch in a channel id would route a push
 * to a channel that does not exist, so the cross-check is the important test.
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync, statSync } from "node:fs";
import { test } from "node:test";

import {
  BUILT_IN_SOUNDS,
  BUILT_IN_SOUND_KEYS,
  CUSTOM_SOUND_MAX_VERSION,
  DEFAULT_SOUND,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_DURATION_MS,
  IMPORT_MIN_DURATION_MS,
  NOTIFICATION_SOUND_KEYS,
  SOUND_CATEGORIES,
  allSoundChannels,
  channelIdFor,
  customChannelIdFor,
  extensionOf,
  prefsForServer,
  resolvedSound,
  sanitizeSoundName,
  validateImportCandidate,
} from "../lib/notificationSoundsCore.ts";

import {
  NOTIFICATION_SOUND_KEYS as SERVER_SOUND_KEYS,
  SOUND_CATEGORY_KEYS,
  androidPushData,
  parseSoundPrefs,
  soundChannelFor,
  soundForRoute,
} from "../../supabase/functions/_shared/pushPayload.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

/* ---------------------------------------------------------------------------
 * Client <-> server agreement
 * ------------------------------------------------------------------------- */

test("server and client agree on the sound keys and categories", () => {
  assert.deepEqual([...SERVER_SOUND_KEYS], [...NOTIFICATION_SOUND_KEYS]);
  assert.deepEqual([...SOUND_CATEGORY_KEYS], SOUND_CATEGORIES.map((c) => c.key));
});

test("every category and built-in sound produces the same channel id on both sides", () => {
  for (const category of SOUND_CATEGORIES) {
    for (const sound of BUILT_IN_SOUND_KEYS) {
      assert.equal(
        soundChannelFor(category.key, sound),
        channelIdFor(category.key, sound),
        `${category.key}/${sound}`
      );
    }
  }
});

test("the custom sound is versioned per device, and both sides build the same id", () => {
  /* No version (a device that never imported a file): no channel, on either
     side. The fallback is the category default — never a guessed channel. */
  assert.equal(soundChannelFor("message", "custom"), null);
  assert.equal(soundChannelFor("message", "custom", 0), null);
  assert.equal(customChannelIdFor("message", 0), null);
  assert.equal(customChannelIdFor("message", -3), null);
  /* With a version: the same id on both sides, for every category. */
  for (const category of SOUND_CATEGORIES) {
    assert.equal(soundChannelFor(category.key, "custom", 3), customChannelIdFor(category.key, 3));
  }
  assert.equal(customChannelIdFor("message", 1), "messages_custom_v1");
  assert.equal(customChannelIdFor("call", 427), "calls_custom_v427");
  /* The version cap matches the server's column CHECK. */
  assert.equal(customChannelIdFor("feed", CUSTOM_SOUND_MAX_VERSION + 1), `feed_custom_v${CUSTOM_SOUND_MAX_VERSION}`);
});

test("the server sends a push to the channel the client created for the chosen sound", () => {
  const created = new Set(allSoundChannels().map((c) => c.id));
  for (const category of SOUND_CATEGORIES) {
    for (const sound of BUILT_IN_SOUND_KEYS) {
      const channel = soundChannelFor(category.key, sound);
      assert.ok(created.has(channel), `client never creates ${channel}`);
    }
  }
});

test("per-sound channel ids never collide with the legacy *_chime_v3 channels", () => {
  /* v3 generation (2026-10-28): v1/v2 channels could carry a poisoned sound
     (system fallback baked in when the APK could not resolve the resource),
     and Android restores a deleted channel's settings on same-id recreate,
     so healing means fresh ids. `messages_whisper_chime_v3` is NOT the legacy
     `messages_chime_v3` — the exact-id check below is what matters. */
  const LEGACY = /^(messages|calls|friend_requests|whispers|feed|coins|general)_chime_v3$/;
  for (const { id } of allSoundChannels()) {
    assert.doesNotMatch(id, LEGACY, id);
    assert.match(id, /^[a-z_]+_v3$/, id);
  }
  const ids = allSoundChannels().map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, "channel ids are unique");
  /* The built-in grid only; the custom sound's channels are versioned per
     device and created separately (asserted below). */
  assert.equal(ids.length, SOUND_CATEGORIES.length * BUILT_IN_SOUND_KEYS.length);
  for (const { id } of allSoundChannels()) {
    assert.doesNotMatch(id, /_custom_v/, "the custom sound has no unversioned channel");
  }
  /* Custom ids never collide with any built-in id or the legacy channels. */
  const custom = customChannelIdFor("message", 2);
  assert.ok(custom && !ids.includes(custom) && !/_chime_v3$/.test(custom));
});

test("the default path still uses the legacy channel when no sound is chosen", () => {
  const data = androidPushData({ route: "message", title: "t", body: "b" });
  assert.equal(data.channelId, "messages_chime_v3");
});

test("a chosen sound routes the push to its v3 channel", () => {
  const data = androidPushData({ route: "message", title: "t", body: "b", sound: "ring_burst" });
  assert.equal(data.channelId, "messages_ring_burst_v3");
  const silent = androidPushData({ route: "friend_request", title: "t", body: "b", sound: "silent" });
  assert.equal(silent.channelId, "friend_requests_silent_v3");
});

test("an unknown sound value routes to the default channel, never to a guessed one", () => {
  const data = androidPushData({ route: "message", title: "t", body: "b", sound: "../../evil" });
  assert.equal(data.channelId, "messages_chime_v3");
});

test("whisper notifications use the message sound category", () => {
  assert.equal(soundChannelFor("whisper", "ring_burst"), "messages_ring_burst_v3");
  const data = androidPushData({ route: "whisper", title: "t", body: "b", sound: "ring_burst" });
  assert.equal(data.channelId, "messages_ring_burst_v3");
});

test("the sound is not leaked into the payload as a free-form field", () => {
  const data = androidPushData({ route: "message", title: "t", body: "b", sound: "ring_burst" });
  assert.equal(data.sound, undefined);
  assert.equal(Object.values(data).includes("ring_burst"), false, "only the channel id carries it");
});

/* ---------------------------------------------------------------------------
 * Stored preferences: strict on the way in, never coerced
 * ------------------------------------------------------------------------- */

test("parseSoundPrefs keeps only known categories with known sounds", () => {
  const prefs = parseSoundPrefs({ message: "ring_burst", call: "nope", bogus: "send_snap", feed: 7 });
  assert.deepEqual(prefs, { message: "ring_burst" });
});

test("parseSoundPrefs accepts a JSON string and rejects malformed input", () => {
  assert.deepEqual(parseSoundPrefs('{"call":"silent"}'), { call: "silent" });
  assert.deepEqual(parseSoundPrefs("{not json"), {});
  assert.deepEqual(parseSoundPrefs(null), {});
  assert.deepEqual(parseSoundPrefs(["message"]), {});
  assert.deepEqual(parseSoundPrefs({ message: { nested: true } }), {});
});

test("resolvedSound falls back to the default for anything not built in", () => {
  assert.equal(resolvedSound({}, "message"), DEFAULT_SOUND);
  assert.equal(resolvedSound({ message: "/sdcard/Music/x.mp3" }, "message"), DEFAULT_SOUND);
  assert.equal(resolvedSound(null, "feed"), DEFAULT_SOUND);
  assert.equal(resolvedSound({ message: "ring_burst" }, "message"), "ring_burst");
});

test("prefsForServer sends only built-in keys for known categories", () => {
  const out = prefsForServer({ message: "send_snap", call: "custom-file-name.mp3", extra: "x" });
  assert.deepEqual(out, { message: "send_snap" });
});

/* ---------------------------------------------------------------------------
 * Built-in catalogue and Android resource names
 * ------------------------------------------------------------------------- */

test("every built-in sound with a resource has a valid Android raw resource name", () => {
  for (const key of BUILT_IN_SOUND_KEYS) {
    const resource = BUILT_IN_SOUNDS[key].resource;
    if (resource === null) {
      assert.equal(key, "silent");
      continue;
    }
    assert.match(resource, /^[a-z][a-z0-9_]*\.wav$/, `${key}: ${resource} is not a valid res/raw name`);
  }
  /* "custom" is a CHOICE, not a built-in: it names the imported file and has
     no bundled resource, so it must not appear in the built-in catalogue. */
  assert.equal("custom" in BUILT_IN_SOUNDS, false);
});

test("every built-in sound resource exists as an asset and is registered with the Android plugin", () => {
  const app = JSON.parse(read("../app.json"));
  const plugin = app.expo.plugins.find((p) => Array.isArray(p) && p[0] === "expo-notifications")[1];
  for (const key of BUILT_IN_SOUND_KEYS) {
    const resource = BUILT_IN_SOUNDS[key].resource;
    if (!resource) continue;
    const asset = new URL(`../assets/sounds/${resource}`, import.meta.url);
    assert.ok(existsSync(asset), `missing asset ${resource}`);
    assert.ok(statSync(asset).size > 0, `${resource} is empty`);
    assert.ok(
      plugin.sounds.includes(`./assets/sounds/${resource}`),
      `${resource} is not in app.json expo-notifications.sounds, so Android will not ship it`
    );
  }
});

test("the client creates a channel for every category and sound, with the matching sound", () => {
  const push = read("../lib/push.ts");
  assert.match(push, /allSoundChannels\(\)\.map\(/);
  /* The resource is the channel's sound, and the category decides the
     importance — both through the one shared channel shape (see
     `tests/notification-channels.test.mjs` for the rest of that shape). */
  assert.match(push, /channelShape\(importanceForSoundCategory\(category\), resource, category === "call"\)/);
  assert.match(push, /sound,\s*\n\s*vibrationPattern:/);
  assert.doesNotMatch(push, /sound: sound \?\? "default"/);
});

/* ---------------------------------------------------------------------------
 * Imported files
 * ------------------------------------------------------------------------- */

test("validateImportCandidate accepts a short, small, supported file", () => {
  assert.deepEqual(validateImportCandidate({ name: "ping.MP3", sizeBytes: 50_000, durationMs: 1200 }), { ok: true });
});

test("validateImportCandidate rejects each unsafe or unsupported case with its own reason", () => {
  assert.deepEqual(validateImportCandidate({ name: "x.flac", sizeBytes: 1, durationMs: 1 }), { ok: false, reason: "unsupported-format" });
  assert.deepEqual(validateImportCandidate({ name: "noext", sizeBytes: 1, durationMs: 1 }), { ok: false, reason: "unsupported-format" });
  assert.deepEqual(validateImportCandidate({ name: "a.wav", sizeBytes: null, durationMs: 1 }), { ok: false, reason: "unreadable" });
  assert.deepEqual(validateImportCandidate({ name: "a.wav", sizeBytes: 0, durationMs: 1 }), { ok: false, reason: "empty" });
  assert.deepEqual(validateImportCandidate({ name: "a.wav", sizeBytes: IMPORT_MAX_BYTES + 1, durationMs: 1 }), { ok: false, reason: "too-large" });
  assert.deepEqual(validateImportCandidate({ name: "a.wav", sizeBytes: 10, durationMs: IMPORT_MAX_DURATION_MS + 1 }), { ok: false, reason: "too-long" });
  assert.deepEqual(validateImportCandidate({ name: "a.wav", sizeBytes: 10, durationMs: 0 }), { ok: false, reason: "unreadable" });
});

test("sanitizeSoundName strips paths, control characters and extensions and caps the length", () => {
  assert.equal(sanitizeSoundName("../../etc/passwd.mp3"), "etc passwd");
  assert.equal(sanitizeSoundName("ring\u0007tone.ogg"), "ring tone");
  assert.equal(sanitizeSoundName("   "), "Imported sound");
  assert.ok(sanitizeSoundName("x".repeat(200)).length <= 40);
  assert.equal(extensionOf("Alarm.M4A"), "m4a");
});

test("importing is local and free; uploading happens only inside the gated register flow", () => {
  const lib = read("../lib/notificationSounds.ts");
  assert.match(lib, /new Directory\(Paths\.document, "notification-sounds"\)/);
  assert.match(lib, /copyToCacheDirectory: true/);
  /* The upload exists now — the 20-coin unlock — but ONLY inside
     registerImportedSound, after purchaseCustomSoundUnlock succeeded. The
     import path itself (importCustomSound) still copies locally and stops. */
  assert.match(lib, /export async function registerImportedSound\(/);
  const registerStart = lib.indexOf("export async function registerImportedSound(");
  const registerEnd = lib.indexOf("\nexport ", registerStart + 10);
  const registerBody = lib.slice(registerStart, registerEnd);
  const uploadAt = lib.indexOf(".from(\"custom-sounds\")");
  assert.ok(uploadAt > registerStart && uploadAt < registerEnd, "the upload lives inside registerImportedSound");
  assert.ok(
    registerBody.indexOf("purchaseCustomSoundUnlock()") < registerBody.indexOf(".upload("),
    "the unlock purchase happens before the upload"
  );
  const importStart = lib.indexOf("export async function importCustomSound(");
  const importEnd = lib.indexOf("\nexport ", importStart + 10);
  const importBody = lib.slice(importStart, importEnd);
  assert.doesNotMatch(importBody, /storage\.from\(|\.upload\(/, "importing never uploads");
  // The RPC still receives only the category map of known keys.
  assert.match(lib, /p_sounds: prefsForServer\(current\.prefs\)/);
});

test("the sound store never persists a picker URI as a long-term reference", () => {
  const lib = read("../lib/notificationSounds.ts");
  // The record holds the app-private file name only, not the picker uri.
  assert.match(lib, /fileName: string;/);
  assert.doesNotMatch(lib, /uri: string;\s*\n\s*sizeBytes/);
});

test("the Settings entry point and the screen are wired to real actions", () => {
  const settings = read("../app/settings.tsx");
  assert.match(settings, /router\.push\("\/notification-sounds"\)/);
  const screen = read("../app/notification-sounds.tsx");
  for (const call of [
    "setCategorySound",
    "previewBuiltInSound",
    "importCustomSound",
    "renameImportedSound",
    "removeImportedSound",
    "scheduleTestNotification",
    "restoreDefaultSounds",
  ]) {
    assert.match(screen, new RegExp(call), call);
  }
  assert.match(screen, /Alert\.alert\("Remove this sound\?"/);
});

/* ---------------------------------------------------------------------------
 * Server routing for each sender
 * ------------------------------------------------------------------------- */

test("the direct-message and friend-request senders read and apply the device's sound choice", () => {
  const dm = read("../../supabase/functions/notify-new-direct-message/index.ts");
  /* custom_sound_version (202610180004) rides along: a "custom" choice only
     routes to the device's imported-file channel when the sender knows the
     version. */
  assert.match(dm, /readPushDeviceTokens\(supabase, receiverId\)/);
  assert.match(dm, /soundForRoute\("message", parseSoundPrefs\(t\.notification_sounds\)\)/);
  assert.match(dm, /customSoundVersion: t\.custom_sound_version/);
  const fr = read("../../supabase/functions/notify-friend-request/index.ts");
  assert.match(fr, /select\("fcm_token, platform, notification_sounds, custom_sound_version,direct_boot_ready"\)/);
  assert.match(fr, /soundForRoute\("friend_request", parseSoundPrefs\(t\.notification_sounds\)\)/);
  assert.match(fr, /customSoundVersion: t\.custom_sound_version/);
});

test("the sound pref helpers are exercised end to end on the server", () => {
  const prefs = parseSoundPrefs({ message: "ring_burst", friend_request: "silent" });
  assert.equal(soundForRoute("message", prefs), "ring_burst");
  assert.equal(soundForRoute("friend_request", prefs), "silent");
  assert.equal(soundForRoute("feed", prefs), null);
});

/* ---------------------------------------------------------------------------
 * Migration
 * ------------------------------------------------------------------------- */

test("the migration adds a shape-checked column and an owner-only, allow-listed RPC", () => {
  const sql = read("../../supabase/migrations/202610110001_device_notification_sounds.sql");
  assert.match(sql, /add column if not exists notification_sounds jsonb not null default '\{\}'::jsonb/);
  assert.match(sql, /jsonb_typeof\(notification_sounds\) = 'object'/);
  assert.match(sql, /octet_length\(notification_sounds::text\) <= 512/);
  assert.match(sql, /security definer/);
  assert.match(sql, /and user_id = caller;/);
  assert.match(sql, /revoke execute on function public\.set_device_notification_sounds\(text, jsonb\) from anon;/);
  assert.match(sql, /raise exception 'unknown notification sound'/);
  assert.match(sql, /raise exception 'unknown notification category'/);
  // Allow-lists in the original migration match the BUILT-IN sets.
  for (const key of BUILT_IN_SOUND_KEYS) assert.match(sql, new RegExp(`'${key}'`));
  for (const category of SOUND_CATEGORY_KEYS) assert.match(sql, new RegExp(`'${category}'`));
  /* "custom" joined the allow-list with the personalization market (202610180004):
     the choice a device with an imported file makes, versioned on its token row. */
  const market = read("../../supabase/migrations/202610180004_personalization_market.sql");
  assert.match(market, /'whisper_chime', 'ring_burst', 'send_snap', 'silent', 'custom'/);
  assert.match(market, /create or replace function public\.set_device_custom_sound_version/);
  assert.match(market, /add column if not exists custom_sound_version int not null default 0;/);
  assert.match(market, /device_tokens_custom_sound_version_range[\s\S]{0,200}check \(custom_sound_version between 0 and 999\)/);
});

test("a token that changes owner resets its sound choices, as message_preview already does", () => {
  const sql = read("../../supabase/migrations/202610110001_device_notification_sounds.sql");
  const resets = sql.match(/notification_sounds = case[\s\S]*?else '\{\}'::jsonb/g) ?? [];
  assert.equal(resets.length, 2, "both registration entry points reset the choice");
});
