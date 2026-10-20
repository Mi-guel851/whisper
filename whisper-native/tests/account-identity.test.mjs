import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { ageOf, shouldRevalidate } from "../lib/freshness.ts";

/**
 * CACHED IDENTITY, SERVER-CONFIRMED BADGES.
 *
 * The drawer used to paint "no handle, not verified" and then replace it when
 * three independent queries answered. These checks pin the one shared store
 * that replaced them, and the rule that makes the badge safe: it is only ever
 * what the server's own function says.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("freshness is a window, and a clock that went backwards cannot freeze it", () => {
  const now = 1_000_000;
  assert.equal(shouldRevalidate(now - 1_000, 60_000, now), false);
  assert.equal(shouldRevalidate(now - 60_000, 60_000, now), true);
  assert.equal(shouldRevalidate(0, 60_000, now), true);
  assert.equal(shouldRevalidate(null, 60_000, now), true);
  assert.equal(shouldRevalidate(now + 5_000, 60_000, now), true);
  assert.equal(ageOf(now - 250, now), 250);
  assert.equal(ageOf(undefined, now), Number.POSITIVE_INFINITY);
});

test("one account store, hydrated from cache before any network read", () => {
  const account = read("../lib/account.ts");
  assert.match(account, /readCache<Profile>\(`profile:\$\{userId\}`\)/);
  assert.match(account, /readCache<boolean>\(verifiedCacheKey\(userId\)\)/);
  assert.match(account, /readCache<Wallet>\(`wallet:\$\{userId\}`\)/);
  /* Deduplicated refresh, not one request per screen. */
  assert.match(account, /if \(inFlight\) return inFlight;/);
  assert.match(account, /if \(verificationInFlight\) return verificationInFlight;/);
  /* A cache hit is returned before reconciliation. */
  assert.match(account, /useSyncExternalStore\(/);
  assert.match(account, /export function useAccount\(/);
});

test("verification is only ever the server's answer", () => {
  const account = read("../lib/account.ts");
  assert.match(account, /supabase\.rpc\("verified_author_ids", \{ ids: \[userId\] \}\)/);
  assert.match(account, /const verified = \(data as string\[\]\)\.includes\(userId\);/);
  assert.match(account, /if \(error \|\| !Array\.isArray\(data\)\) return null;/);
  /* A failed check leaves the previous value alone instead of asserting false. */
  assert.doesNotMatch(account, /return false;\s*\/\/\s*not verified/);
  /* Nothing in the store may write the protected column. */
  assert.doesNotMatch(account, /from\("profiles"\)/);
  assert.doesNotMatch(account, /\.update\(\{/);
  /* The one setter is explicitly for an already-confirmed status. */
  assert.match(account, /export function setAccountVerification\(userId: string, verified: boolean\)/);
});

test("the drawer paints known identity immediately and never resets verification", () => {
  const drawer = read("../components/feed/FeedDrawer.tsx");
  assert.match(drawer, /import \{ useAccount \} from "@\/lib\/account"/);
  assert.match(drawer, /const account = useAccount\(userId\);/);
  assert.match(drawer, /const handle = account\.profile\?\.username \?\? null;/);
  assert.match(drawer, /const coins = account\.balance;/);
  assert.match(drawer, /const verified = account\.verified === true;/);
  /* The old warm-up and the per-open reads are gone. */
  assert.doesNotMatch(drawer, /setVerified\(false\);/);
  assert.doesNotMatch(drawer, /fetchProfileVerified/);
  assert.doesNotMatch(drawer, /fetchProfile\(/);
  assert.doesNotMatch(drawer, /fetchWallet\(/);
  /* The creator entitlement is cached too, not re-read on every open. */
  assert.match(drawer, /checkCreatorAccessCached\(userId\)/);
});

test("the feed hero and home window read the same cache, not their own copies", () => {
  const feed = read("../app/(tabs)/feed.tsx");
  const home = read("../components/feed/HomeWindow.tsx");
  for (const source of [feed, home]) {
    assert.match(source, /useAccount\(userId\)/);
    assert.match(source, /account\.verified === true/);
  }
  assert.doesNotMatch(feed, /fetchProfileVerified/);
  assert.doesNotMatch(home, /verified_author_ids/);
});

test("a confirmed verification result is broadcast to every badge", () => {
  const profile = read("../screens/profile/ProfileScreen.tsx");
  const sheet = read("../screens/profile/VerificationSheet.tsx");
  assert.match(profile, /if \(status && viewerId\) setAccountVerification\(viewerId, status\.verified\);/);
  assert.match(sheet, /if \(fresh && userId\) setAccountVerification\(userId, fresh\.verified\);/);
});

test("a profile edit reaches the shared identity, and a wallet read reaches the balance", () => {
  const profile = read("../screens/profile/ProfileScreen.tsx");
  assert.match(profile, /patchAccountProfile\(viewerId, \{/);
  assert.match(profile, /setAccountBalance\(viewerId, wallet\.balance\)/);
});

test("the account store belongs to a session and is cleared on sign-out", () => {
  const root = read("../app/_layout.tsx");
  assert.match(root, /resetAccount\(\);/);
  assert.match(root, /resetCreatorCache\(\);/);
});

test("a settings toggle still flips before the write and rolls back on refusal", () => {
  const settings = read("../app/settings.tsx");
  const start = settings.indexOf("const flip = async");
  const end = settings.indexOf("/* USERNAME", start);
  const handler = settings.slice(start, end);
  assert.ok(handler.indexOf("setPrefs((current) => ({ ...current, [key]: value }));") < handler.indexOf("await saveNotificationPref"));
  assert.match(handler, /setPrefs\(\(current\) => \(\{ \.\.\.current, \[key\]: previous \}\)\)/);
  assert.match(handler, /showToast\(safeErrorMessage/);
});
