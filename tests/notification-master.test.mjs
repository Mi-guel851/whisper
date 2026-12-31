/**
 * ONE NOTIFICATION SWITCH — web + native contract.
 *
 * Settings shows a single "Push notifications" toggle on both platforms
 * (plus the bell popup on web). On writes every underlying preference on,
 * off writes every one off. A mixed legacy account displays on (any
 * preference on) and its first tap turns everything off; loading writes
 * nothing. The columns/semantics are unchanged: feed columns gate the
 * Activity row, messages/whispers/verification gate the device alert
 * only — the one copy line says so.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_NOTIFICATION_PREFS,
  NOTIFICATION_MASTER_COPY,
  NOTIFICATION_PREF_KEYS,
  NOTIFICATION_PREF_TIERS,
  isMissingNotificationColumnError,
  notificationMasterOn,
  notificationMasterPatch,
  writeNotificationMaster,
  writeNotificationPrefTiers,
} from "../shared/notificationMaster.ts";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const EXPECTED_KEYS = [
  "push_notifications",
  "notify_feed_posts",
  "notify_replies",
  "notify_likes",
  "notify_reposts",
  "notify_quotes",
  "notify_mentions",
  "notify_messages",
  "notify_whispers",
  "notify_verification",
  "notify_friend_requests",
  "notify_coin_transfers",
  "notify_calls",
];

test("the master owns exactly the thirteen existing columns", () => {
  assert.deepEqual([...NOTIFICATION_PREF_KEYS], EXPECTED_KEYS);
  assert.ok(!NOTIFICATION_PREF_KEYS.includes("find_a_match_enabled"),
    "discoverability is not a notification preference");
  assert.deepEqual(
    NOTIFICATION_PREF_TIERS.flatMap((tier) => [...tier]).sort(),
    [...EXPECTED_KEYS].sort(),
    "tiers partition the keys (pre-migration reads/writes stay tiered)"
  );
  for (const key of EXPECTED_KEYS) assert.equal(DEFAULT_NOTIFICATION_PREFS[key], true, `${key} defaults on (NULL = on)`);
  assert.equal(NOTIFICATION_MASTER_COPY.label, "Push notifications");
  assert.match(NOTIFICATION_MASTER_COPY.detail, /feed Activity entries/);
  assert.match(NOTIFICATION_MASTER_COPY.detail, /still land in your inbox/);
});

test("mixed legacy displays on; first tap targets all-off; all-off displays off", () => {
  const mixed = { ...notificationMasterPatch(false), notify_likes: true };
  assert.equal(notificationMasterOn(mixed), true, "any on => master on");
  assert.deepEqual(notificationMasterPatch(!notificationMasterOn(mixed)),
    notificationMasterPatch(false), "first tap turns everything off");
  assert.equal(notificationMasterOn(notificationMasterPatch(false)), false);
  assert.equal(notificationMasterOn(notificationMasterPatch(true)), true);
  const onlyMasterColumn = { ...notificationMasterPatch(false), push_notifications: true };
  assert.equal(notificationMasterOn(onlyMasterColumn), true);
});

test("master write patches every tier with one value", async () => {
  const calls = [];
  const result = await writeNotificationMaster(
    async (patch) => { calls.push(patch); return { error: null }; },
    false,
    notificationMasterPatch(true)
  );
  assert.equal(result.skippedTiers, 0);
  assert.equal(calls.length, NOTIFICATION_PREF_TIERS.length);
  assert.deepEqual(Object.assign({}, ...calls), notificationMasterPatch(false));
});

test("a pre-migration tier is skipped, not fatal", async () => {
  const calls = [];
  const result = await writeNotificationMaster(
    async (patch) => {
      calls.push(patch);
      if ("notify_likes" in patch)
        return { error: { code: "PGRST204", message: "Could not find the 'notify_likes' column" } };
      return { error: null };
    },
    false,
    notificationMasterPatch(true)
  );
  assert.equal(result.skippedTiers, 1);
  assert.ok(calls.some((patch) => patch.push_notifications === false), "older tier still written");
  assert.ok(calls.some((patch) => patch.notify_messages === false), "newer tier still written");
  assert.ok(isMissingNotificationColumnError({ code: "42703", message: "column x does not exist" }));
  assert.ok(!isMissingNotificationColumnError({ code: "42501", message: "permission denied" }));
  assert.ok(!isMissingNotificationColumnError(null));
});

test("failure rolls written tiers back to the exact previous mix and rethrows", async () => {
  const previous = { ...notificationMasterPatch(true), notify_replies: false, notify_calls: false };
  const calls = [];
  await assert.rejects(
    writeNotificationMaster(
      async (patch) => {
        calls.push(patch);
        if ("notify_likes" in patch) return { error: { code: "42501", message: "permission denied" } };
        return { error: null };
      },
      false,
      previous
    ),
    (error) => error?.message === "permission denied"
  );
  const restore = calls[calls.length - 1];
  assert.equal(restore.push_notifications, true);
  assert.equal(restore.notify_replies, false, "mixed legacy value restored, not flattened");
  assert.equal(restore.notify_calls, false);
});

test("queue flush writes a partial patch tiered, without rollback", async () => {
  const calls = [];
  await writeNotificationPrefTiers(
    async (patch) => { calls.push(patch); return { error: null }; },
    { push_notifications: false, notify_messages: false }
  );
  assert.deepEqual(calls, [{ push_notifications: false }, { notify_messages: false }]);
});

const CATEGORY_LABELS = [
  "Friends' public posts", "New feed posts", "Feed posts", "Replies", "Likes",
  "Reposts", "Quotes", "Mentions", "Messages", "Whispers", "Verification",
  "Friend requests", "Coin transfers", "Voice calls", "Calls",
  "App Notifications", "Master switch for device alerts",
];

test("web settings card and bell show only the master toggle", () => {
  for (const file of ["components/NotificationSettingsCard.tsx", "components/NotificationBell.tsx"]) {
    const source = read(file);
    assert.match(source, /NOTIFICATION_MASTER_COPY\.label/, `${file}: master label`);
    assert.match(source, /NOTIFICATION_MASTER_COPY\.detail/, `${file}: one copy line`);
    assert.match(source, /notificationMasterOn\(/, `${file}: any-on display`);
    assert.match(source, /writeNotificationMaster\(/, `${file}: all-on/all-off write`);
    assert.match(source, /setPrefs\(previous\)/, `${file}: exact optimistic rollback`);
    assert.match(source, /\[key\] !== false/, `${file}: NULL means on`);
    assert.doesNotMatch(source, /CATEGORIES|category\.gates|notif-bell-note|Feed switches/,
      `${file}: no category list or footnote`);
    for (const label of CATEGORY_LABELS)
      assert.ok(!source.includes(`"${label}"`) && !source.includes(`>${label}<`),
        `${file}: "${label}" toggle is gone`);
    /* Loading must not write: the only update path is the tier writer
       inside the tap handler. */
    assert.equal((source.match(/\.update\(/g) ?? []).length, 1, `${file}: single write path`);
  }
  const settings = read("app/settings/page.tsx");
  assert.match(settings, /NotificationSettingsCard/);
  assert.match(settings, /View recent alerts/, "recent-alerts link kept");
  const bell = read("components/NotificationBell.tsx");
  assert.match(bell, /View all notifications/, "bell keeps the Activity link");
});

test("native settings show only the master toggle and persist via the bulk API", () => {
  const settings = read("whisper-native/app/settings.tsx");
  const section = settings.slice(
    settings.indexOf('<Section title="Notifications">'),
    settings.indexOf('<Section title="Message previews">')
  );
  assert.equal((section.match(/<SettingRow/g) ?? []).length, 1, "one row in Notifications");
  assert.match(section, /NOTIFICATION_MASTER_COPY\.label/);
  assert.match(section, /value=\{prefsLoaded && notificationMasterOn\(prefs\)\}/);
  assert.doesNotMatch(settings, /notify_feed_posts|notify_replies|Feed switches/,
    "no category rows or footnote");
  assert.match(settings, /saveAllNotificationPrefs\(userId, next, previous\)/);
  assert.match(settings, /setPrefs\(\(current\) => \(\{ \.\.\.current, \.\.\.previous \}\)\)/,
    "exact optimistic rollback");
  assert.match(settings, /refreshPush\(\)/, "turn-on re-registers the device");
  assert.match(settings, /detachNotifications\(\)/, "turn-off detaches device alerts");
  assert.match(settings, /TYPE\.label/, "typography token on the row");
  assert.match(settings, /MOTION_TIMING\.default/, "motion token on the row dim");

  const profile = read("whisper-native/lib/profile.ts");
  assert.match(profile, /export async function saveAllNotificationPrefs/);
  assert.match(profile, /notificationMasterPatch\(value\)/);
  assert.match(profile, /writeNotificationPrefTiers\(/, "flush is tiered too");
  assert.doesNotMatch(profile, /find_a_match_enabled: value|patch\.find_a_match/,
    "master write never touches discoverability");
});
