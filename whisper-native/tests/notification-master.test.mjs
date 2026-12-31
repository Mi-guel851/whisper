/**
 * ONE NOTIFICATION SWITCH — native guard (web twin:
 * tests/notification-master.test.mjs). Settings shows a single
 * "Push notifications" toggle: on writes every underlying preference on,
 * off writes every one off, a mixed legacy account displays on and its
 * first tap turns everything off, and loading writes nothing.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  NOTIFICATION_MASTER_COPY,
  NOTIFICATION_PREF_KEYS,
  notificationMasterOn,
  notificationMasterPatch,
  writeNotificationMaster,
} from "../../shared/notificationMaster.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const settings = read("../app/settings.tsx");
const profile = read("../lib/profile.ts");

test("master semantics: any-on displays on, patch is all-or-nothing", () => {
  assert.equal(NOTIFICATION_PREF_KEYS.length, 13);
  assert.ok(!NOTIFICATION_PREF_KEYS.includes("find_a_match_enabled"));
  const mixed = { ...notificationMasterPatch(false), notify_whispers: true };
  assert.equal(notificationMasterOn(mixed), true);
  assert.deepEqual(notificationMasterPatch(!notificationMasterOn(mixed)),
    notificationMasterPatch(false), "first tap on a mixed account turns all off");
  assert.equal(notificationMasterOn(notificationMasterPatch(false)), false);
  assert.equal(NOTIFICATION_MASTER_COPY.label, "Push notifications");
});

test("master write covers every column; failure restores the exact mix", async () => {
  const calls = [];
  await writeNotificationMaster(
    async (patch) => { calls.push(patch); return { error: null }; },
    true,
    notificationMasterPatch(false)
  );
  assert.deepEqual(Object.assign({}, ...calls), notificationMasterPatch(true));

  const previous = { ...notificationMasterPatch(false), notify_calls: true };
  const rollbackCalls = [];
  await assert.rejects(
    writeNotificationMaster(
      async (patch) => {
        rollbackCalls.push(patch);
        if ("notify_messages" in patch)
          return { error: { code: "42501", message: "permission denied" } };
        return { error: null };
      },
      true,
      previous
    ),
    (error) => error?.message === "permission denied"
  );
  assert.equal(rollbackCalls.at(-1).notify_likes, false, "written tier rolled back");
});

test("settings Notifications section is exactly one master row", () => {
  const section = settings.slice(
    settings.indexOf('<Section title="Notifications">'),
    settings.indexOf('<Section title="Message previews">')
  );
  assert.equal((section.match(/<SettingRow/g) ?? []).length, 1);
  assert.match(section, /label=\{NOTIFICATION_MASTER_COPY\.label\}/);
  assert.match(section, /detail=\{NOTIFICATION_MASTER_COPY\.detail\}/);
  assert.match(section, /value=\{prefsLoaded && notificationMasterOn\(prefs\)\}/);
  assert.doesNotMatch(settings, /label: "(New feed posts|Replies|Likes|Reposts|Quotes|Mentions|Messages|Whispers|Verification|Friend requests|Coin transfers|Calls)"/);
  assert.doesNotMatch(settings, /Feed switches \(posts/);
  /* Discoverability keeps its own switch and persistence. */
  assert.match(settings, /label="Appear in Find a Match"/);
  assert.match(settings, /flip\("find_a_match_enabled", value\)/);
});

test("bulk persistence is local-first, queued offline, exact rollback", () => {
  assert.match(profile, /export async function saveAllNotificationPrefs/);
  assert.match(profile, /\{ notification_prefs: patch \}, \{ pending: true \}/,
    "local pending value first");
  assert.match(profile, /if \(!isOnline\(\)\) return "queued";/);
  assert.match(profile, /if \(isTransportError\(error\)\) return "queued";/);
  assert.match(profile, /\{ notification_prefs: \{ \.\.\.previous \} \}/,
    "definitive refusal restores the previous mix locally");
  assert.match(settings, /saveAllNotificationPrefs\(userId, next, previous\)/);
  assert.match(settings, /refreshPush\(\)/);
  assert.match(settings, /detachNotifications\(\)/);
});
