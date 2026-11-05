/**
 * Premium personalization (202610180004) and the 7-day call gate
 * (202610180002) — the native half.
 *
 * Static guards in the repo's style: no device, no emulator, no network. What
 * they pin is the WIRING, because the wiring is what silently breaks:
 *
 *   - the plugin's channel-manager patch (an imported file as a channel sound
 *     is only possible with it, and a prebuild that quietly stops applying it
 *     turns every custom channel into the system default);
 *   - the 20-coin unlock flow (purchase BEFORE upload, the server's own
 *     register RPC, the per-device version);
 *   - the bubble-style market (one catalogue shared by server, web and native;
 *     the price sent is the price shown);
 *   - the 7-day gate (the lock explains itself; the server's refusal is
 *     surfaced, never swallowed).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  BUILT_IN_SOUND_KEYS,
  BUILT_IN_SOUNDS,
  CUSTOM_SOUND_MAX_VERSION,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_DURATION_MS,
  IMPORT_MIN_DURATION_MS,
  NOTIFICATION_SOUND_KEYS,
  channelIdFor,
  customChannelIdFor,
} from "../lib/notificationSoundsCore.ts";
import { BUBBLE_STYLES, migrateBubbleStyleKey } from "../lib/bubbleStyleCore.ts";
import plugin from "../plugins/withWhisperNotifications.js";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

/* ------------------------------------------------------------------------- */
/* The plugin patch: a file:// URI as a channel's sound                       */
/* ------------------------------------------------------------------------- */

test("the plugin patches the channel manager, and the patch is what a custom channel needs", () => {
  /* Stock expo-notifications resolves a channel's sound to an APK raw
     resource and falls back to the system default for anything else — a
     `file://` path contains dots, so it is treated as a resource basename.
     The patch parses a file:// URI directly; without it, every custom channel
     silently rings the default. */
  const source = read("../plugins/withWhisperNotifications.js");
  assert.match(source, /CHANNEL_MANAGER_FILE/);
  assert.match(source, /AndroidXNotificationsChannelManager\.java/);
  assert.match(source, /WHISPER_CHANNEL_SOUND_FROM_FILE/);
  assert.match(source, /filename\.startsWith\("file:\/\/"\)/);
  assert.match(source, /return Uri\.parse\(filename\);/);
  /* The stock resolution must survive for every other sound. */
  assert.match(source, /return mSoundResolver\.resolve\(filename\);/);
  /* applyPatch validates the anchor before writing, like every other patch. */
  assert.match(source, /patchChannelManagerSource/);
  assert.match(source, /resolveChannelManagerFile/);
});

test("the channel-manager patch applies once and is idempotent on a real-shaped source", () => {
  /* The exact SDK-57 anchor, as verified against the published
     AndroidXNotificationsChannelManager.java. */
  const stock = [
    "public class AndroidXNotificationsChannelManager implements NotificationsChannelManager {",
    "  protected Uri createSoundUriFromArguments(ReadableArguments args) {",
    "    if (!args.containsKey(SOUND_KEY)) {",
    "      return Settings.System.DEFAULT_NOTIFICATION_URI;",
    "    }",
    '    String filename = args.getString(SOUND_KEY);',
    "    if (filename == null) {",
    "      return null;",
    "    }",
    "    // Otherwise it should be a sound filename",
    "    return mSoundResolver.resolve(filename);",
    "  }",
    "}",
  ].join("\n");

  const once = plugin.patchChannelManagerSource(stock);
  assert.notEqual(once, stock, "the patch did not apply");
  assert.match(once, /WHISPER_CHANNEL_SOUND_FROM_FILE/);
  assert.ok(once.indexOf('filename.startsWith("file://")') < once.indexOf("return mSoundResolver.resolve(filename);"), "the file check comes first");
  const twice = plugin.patchChannelManagerSource(once);
  assert.equal(twice, once, "a second run must be a no-op");
  assert.equal(once.split("WHISPER_CHANNEL_SOUND_FROM_FILE").length, 2, "the marker appears exactly once");
});

test("a moved anchor fails the prebuild loudly instead of patching nothing", () => {
  const moved = "  protected Uri createSoundUriFromArguments(ReadableArguments args) {\n    return null;\n  }";
  assert.throws(() => plugin.patchChannelManagerSource(moved), /expo-notifications changed/);
});

/* ------------------------------------------------------------------------- */
/* The custom sound: choice key, versioned channel, register flow            */
/* ------------------------------------------------------------------------- */

test("'custom' is a choice but never a built-in, and its channel is versioned per device", () => {
  assert.deepEqual([...NOTIFICATION_SOUND_KEYS], ["whisper_chime", "ring_burst", "send_snap", "silent", "custom"]);
  assert.deepEqual([...BUILT_IN_SOUND_KEYS], ["whisper_chime", "ring_burst", "send_snap", "silent"]);
  assert.equal("custom" in BUILT_IN_SOUNDS, false, "custom names the imported file, not a bundled resource");
  assert.equal(channelIdFor("message", "whisper_chime"), "messages_whisper_chime_v3");
  assert.throws(() => channelIdFor("message", "custom"), /versioned per device/);
  /* Version 0 means "no imported file on this device": no channel, and the
     sender falls back to the category default. */
  assert.equal(customChannelIdFor("message", 0), null);
  assert.equal(customChannelIdFor("message", 1), "messages_custom_v1");
  assert.equal(customChannelIdFor("call", CUSTOM_SOUND_MAX_VERSION), `calls_custom_v${CUSTOM_SOUND_MAX_VERSION}`);
});

test("the import limits match the server's register RPC", () => {
  const market = read("../../supabase/migrations/202610180004_personalization_market.sql");
  assert.match(market, /p_duration_ms is null or p_duration_ms not between 300 and 10000/);
  assert.equal(IMPORT_MIN_DURATION_MS, 300);
  assert.equal(IMPORT_MAX_DURATION_MS, 10000);
  assert.equal(IMPORT_MAX_BYTES, 1024 * 1024);
  assert.match(market, /v_max_bytes bigint := 1048576/);
});

test("the register flow buys the unlock before it uploads, and only then versions the device", () => {
  const lib = read("../lib/notificationSounds.ts");
  const registerStart = lib.indexOf("export async function registerImportedSound(");
  const registerEnd = lib.indexOf("\nexport ", registerStart + 10);
  const registerBody = lib.slice(registerStart, registerEnd);
  assert.ok(registerStart >= 0, "registerImportedSound exists");
  /* Order, because order is the contract: purchase → upload → register →
     version. An upload before the purchase would store a file for an account
     that never paid; a version bump before the register RPC would route
     pushes to a channel for a sound the server does not know. */
  const buyAt = registerBody.indexOf("purchaseCustomSoundUnlock()");
  const uploadAt = registerBody.indexOf(".upload(");
  const rpcAt = registerBody.indexOf("register_custom_notification_sound");
  const versionAt = registerBody.indexOf("counter + 1");
  assert.ok(buyAt >= 0 && uploadAt > buyAt, "the unlock purchase happens before the upload");
  assert.ok(rpcAt > uploadAt, "the register RPC happens after the upload");
  assert.ok(versionAt > rpcAt, "the version bumps after the server confirmed");
  /* The expected price is the number the UI shows, so the server can refuse
     a mismatch (WH201). It is sent by the purchase the register flow opens
     with. */
  assert.match(read("../lib/coins.ts"), /CUSTOM_SOUND_UNLOCK_COST = 20/);
  const buyStart = lib.indexOf("export async function purchaseCustomSoundUnlock(");
  const buyEnd = lib.indexOf("\nexport ", buyStart + 10);
  const buyBody = lib.slice(buyStart, buyEnd);
  assert.match(buyBody, /p_expected_price: CUSTOM_SOUND_UNLOCK_COST/);
  assert.match(buyBody, /WH201/, "a price mismatch is a named refusal");
});

test("importing stays local and free; removing resets categories that pointed at the file", () => {
  const lib = read("../lib/notificationSounds.ts");
  const importStart = lib.indexOf("export async function importCustomSound(");
  const importEnd = lib.indexOf("\nexport ", importStart + 10);
  assert.doesNotMatch(lib.slice(importStart, importEnd), /storage\.from\(|\.upload\(/, "importing never uploads");
  const removeStart = lib.indexOf("export function removeImportedSound(");
  const removeEnd = lib.indexOf("\nexport ", removeStart + 10);
  const removeBody = lib.slice(removeStart, removeEnd);
  assert.match(removeBody, /isCustomSoundKey\(prefs\[category\.key\]\)/, "a custom choice is reset when its file is gone");
  assert.match(removeBody, /delete_custom_notification_sound/, "a registered sound is removed from the account");
});

test("the device's version reaches the server and the channels are re-asserted at launch", () => {
  const lib = read("../lib/notificationSounds.ts");
  assert.match(lib, /set_device_custom_sound_version/);
  const push = read("../lib/push.ts");
  /* Channels must exist BEFORE a push arrives, so the launch path (where the
     token is registered and every other channel is created) re-asserts them. */
  assert.match(push, /restoreCustomChannelsOnLaunch\(\)/);
  /* Anchored on the CREATION map (the destructure of id/category/name/
     resource), not on any earlier mention of allSoundChannels: between the
     grid and the custom restore there now also sits the sound-verification
     guard (schema 3), so the window is wider but the order is the pin. */
  assert.match(
    push,
    /allSoundChannels\(\)\.map\(\(\{ id, category, name, resource \}\)[\s\S]{0,2500}restoreCustomChannelsOnLaunch/,
    "custom channels are created with the built-in grid, after it"
  );
});

test("the settings screen wires the real actions, including the paid one", () => {
  const screen = read("../app/notification-sounds.tsx");
  for (const call of [
    "importCustomSound",
    "registerImportedSound",
    "previewImportedSound",
    "removeImportedSound",
    "scheduleTestNotification",
  ]) {
    assert.match(screen, new RegExp(call), `${call} must be wired`);
  }
  /* A coin spend is confirmed before it happens, with the price in the
     button — the same convention as every other purchase in the app. */
  assert.match(screen, /Unlock · \$\{CUSTOM_SOUND_UNLOCK_COST\} coins/);
  /* The custom chip is offered only when this phone holds a registered file. */
  assert.match(screen, /activeCustomSound\(state\)/);
});

/* ------------------------------------------------------------------------- */
/* The bubble-style market: one catalogue, server-priced                     */
/* ------------------------------------------------------------------------- */

test("the catalogue is the server's, and the web app sells the same six styles", () => {
  const market = read("../../supabase/migrations/202610180004_personalization_market.sql");
  const serverIds = market.match(/array\['aurora', 'midnight', 'violet', 'ember', 'mint', 'glass'\]/);
  assert.ok(serverIds, "the server's valid_bubble_styles");
  const webLib = read("../../lib/bubbleStyle.ts");
  for (const style of BUBBLE_STYLES) {
    assert.match(webLib, new RegExp(`key: "${style.key}"`), `${style.key} must exist on the web`);
  }
  assert.deepEqual(
    BUBBLE_STYLES.map((s) => s.key),
    ["aurora", "midnight", "violet", "ember", "mint", "glass"]
  );
  assert.equal(BUBBLE_STYLES.filter((s) => s.free).length, 1, "only aurora is free");
});

test("the stored choice migrates onto the market's ids, never to an unowned style", () => {
  assert.equal(migrateBubbleStyleKey("violet"), "violet");
  assert.equal(migrateBubbleStyleKey("night"), "midnight");
  /* The old free looks the server never knew resolve to the free default. */
  assert.equal(migrateBubbleStyleKey("default"), "aurora");
  assert.equal(migrateBubbleStyleKey("ocean"), "aurora");
  assert.equal(migrateBubbleStyleKey("rose"), "aurora");
  assert.equal(migrateBubbleStyleKey(null), "aurora");
  assert.equal(migrateBubbleStyleKey("bogus"), "aurora");
});

test("the conversation applies a style through the server, at the price it showed", () => {
  const convo = read("../app/conversation.tsx");
  const menu = read("../components/chat/MessageActionMenu.tsx");
  /* The RPC is the only writer of a purchase; the price sent is the price
     shown. WH201 is the server refusing a mismatch. */
  assert.match(read("../lib/bubbleStyle.ts"), /p_expected_price: BUBBLE_STYLE_COST/);
  assert.match(read("../lib/coins.ts"), /BUBBLE_STYLE_COST = 5/);
  assert.match(convo, /applyBubbleStyle\(style, userId\)/);
  /* A coin spend is confirmed before it happens. */
  assert.match(convo, /Buy · \$\{BUBBLE_STYLE_COST\} coins/);
  /* The palette shows the market's truth: owned restores, unowned prices. */
  assert.match(menu, /ownedStyles/);
  assert.match(menu, /swatchPrice/);
  /* Only the sender's own bubbles carry the purchased style. */
  assert.match(convo, /const bubbleColors = mine \? bubbleStyleOf\(bubbleStyleId\)\.colors : undefined;/);
});

/* ------------------------------------------------------------------------- */
/* The 7-day call gate                                                        */
/* ------------------------------------------------------------------------- */

test("the gate reads the server's eligibility, live", () => {
  const gate = read("../lib/calls/callGate.ts");
  assert.match(gate, /conversation_call_eligibility/);
  /* The two realtime feeds that can change the answer. */
  assert.match(gate, /conversation_chat_days/);
  assert.match(gate, /conversation_call_unlocks/);
  /* A gate that cannot be read is quiet, never a wrong lock. */
  assert.match(gate, /return null;/);
});

test("the locked call button explains itself; the unlocked one still calls", () => {
  const convo = read("../app/conversation.tsx");
  assert.match(convo, /lock-closed-outline/);
  assert.match(convo, /Calls are included with Premium and Gold, or unlock after 7 mutual chat days/);
  assert.match(convo, /useCallGate\(/);
  assert.match(convo, /callSession\.startCall\(\{ conversationId, peerId: otherId \}\)/);
  /* The engine surfaces the server's refusal — WH100 is a sentence, not a
     silent failure. */
  const engine = read("../lib/calls/callSession.ts");
  assert.match(engine, /this\.notice\(error\.message \|\| "Couldn't start the call\."\)/);
});

test("voice only, globally: no video call surface anywhere in the native app", () => {
  const engine = read("../lib/calls/callSession.ts");
  const convo = read("../app/conversation.tsx");
  /* The engine never sends a media type and never asks for a camera, and the
     conversation has exactly one call entry point — the voice one. */
  assert.doesNotMatch(engine, /p_media_type/, "the engine never sends a media type");
  assert.doesNotMatch(engine, /media === "video"/);
  assert.doesNotMatch(engine, /acquireCamera|addTrack\(videoTrack/, "no camera in the native call engine");
  assert.doesNotMatch(convo, /startVideoCall|VideoCall|start a video call/i);

  /* THE LOG MAY STILL SAY "Video call" (202610210001). A call is a record of
     what happened, and the other participant may have had their camera on
     from the web app. Reporting that is not a video-call feature: there is no
     way to start or accept one from here. */
  assert.match(convo, /"Video call"/);
  assert.match(convo, /view\.kind === "video" \? "videocam"/);
});
