/*
 * CLEAN-CARD + SHARED-ACTIVITY PINS.
 *
 * Locks the batch the user signed off visually: no stroke on the native
 * hero, backdrop inside the frost, no "Community" kicker on either
 * platform, no paid-hint disclaimer in send confirmations or help copy,
 * and one server-backed activity log read AND written by both clients.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const hero = read("../whisper-native/components/home/AnonymousLinkHero.tsx");
const nativeFeed = read("../whisper-native/app/(tabs)/feed.tsx");
const webPreview = read("../components/dashboard/PublicFeedPreview.tsx");
const sheet = read("../components/profile/SendWhisperSheet.tsx");
const nativeCard = read("../whisper-native/components/SendWhisperCard.tsx");
const migration = read("../supabase/migrations/202610260001_login_activity.sql");
const nativeLib = read("../whisper-native/lib/loginActivity.ts");
const webLib = read("../lib/loginActivity.ts");
const nativeLog = read("../whisper-native/app/activity-log.tsx");
const webLog = read("../app/activity-log/page.tsx");
const keeper = read("../components/SessionKeepAlive.tsx");
const nativeLayout = read("../whisper-native/app/_layout.tsx");

test("native hero: no stroke, backdrop inside the frost, clear gap", () => {
  assert.match(hero, /glass: \{ borderRadius: 18, borderWidth: 0, overflow: "hidden" \}/);
  assert.match(hero, /marginBottom: 12, alignSelf: "stretch"/);
  /* The Image must sit INSIDE the FrostPanel so the tint frosts it instead
     of painting over it. */
  assert.ok(hero.indexOf("<FrostPanel") < hero.indexOf('require("../../assets/hero-backdrop.jpg")'));
});

test("no Community kicker on either platform", () => {
  assert.doesNotMatch(nativeFeed, /feedKicker">Community/);
  assert.doesNotMatch(webPreview, /dashboard-section-kicker">Community/);
});

test("send confirmations never mention paid hints", () => {
  for (const source of [sheet, nativeCard]) {
    assert.doesNotMatch(source, /Paid hints may show/);
    assert.doesNotMatch(source, /paid hint may show/);
    assert.match(source, /Sent anonymously\. Your name and account were not shared with the recipient\./);
    assert.doesNotMatch(source, /Paid hints|paid hint/);
  }
});

test("one shared activity log, written and read by both clients", () => {
  assert.match(migration, /create table if not exists public\.login_activities/);
  assert.match(migration, /create policy "login activity is readable by its owner"/);
  assert.match(migration, /create policy "login activity is writable by its owner"/);
  assert.match(migration, /grant select, insert, delete on public\.login_activities to authenticated;/);
  for (const lib of [nativeLib, webLib]) {
    assert.match(lib, /export function recordLoginLaunch/);
    assert.match(lib, /export async function fetchLoginActivity/);
  }
  assert.match(nativeLog, /await fetchLoginActivity\(userId\)/);
  assert.match(webLog, /await fetchLoginActivity\(session\.user\.id\)/);
  assert.match(keeper, /recordLoginLaunch\(session\.user\.id\)/);
  assert.match(nativeLayout, /recordLoginLaunch\(userId\)/);
});
