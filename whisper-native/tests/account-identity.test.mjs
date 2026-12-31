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
  assert.doesNotMatch(account, /readCache<Profile>\(`profile:\$\{userId\}`\)/);
  assert.match(account, /display_name: null/);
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
  assert.match(drawer, /import \{[^}]*\buseAccount\b[^}]*\} from "@\/lib\/account"/);
  assert.match(drawer, /const account = useAccount\(userId\);/);
  assert.match(drawer, /const handle = account\.profile\?\.username \?\? null;/);
  assert.match(drawer, /const coins = account\.balance;/);
  assert.match(drawer, /const verified = account\.verified === true;/);
  /* The old warm-up and the per-open reads are gone. */
  assert.doesNotMatch(drawer, /setVerified\(false\);/);
  assert.doesNotMatch(drawer, /fetchProfileVerified/);
  assert.doesNotMatch(drawer, /fetchProfile\(/);
  assert.doesNotMatch(drawer, /fetchWallet\(/);
  /* No Creator Console entitlement read: the drawer has no console entry. */
  assert.doesNotMatch(drawer, /checkCreatorAccess|CreatorBadge|Create official post/);
});

test("the feed hero and home window read the same cache, not their own copies", () => {
  const feed = read("../app/(tabs)/feed.tsx");
  const home = read("../components/feed/HomeWindow.tsx");
  /* Home reads its identity straight off the shared account store. */
  assert.match(feed, /const account = useAccount\(userId\);/);
  assert.match(feed, /account\.profile/);
  /* The window renders the redesigned hero and stats from props its parent
     hands down — it must never fetch an identity of its own. */
  assert.match(home, /<AnonymousLinkHero/);
  assert.match(home, /<HomeStatsRow/);
  assert.doesNotMatch(feed, /fetchProfileVerified/);
  assert.doesNotMatch(home, /fetchProfileVerified/);
  assert.doesNotMatch(home, /verified_author_ids/);
  assert.doesNotMatch(home, /fetchProfile\(/);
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
  assert.doesNotMatch(root, /resetCreatorCache/);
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

/* ---------------------------------------------------- instant + durable --- */

test("what the store knows survives the screen that learned it", () => {
  const account = read("../lib/account.ts");
  const cache = read("../lib/offlineCache.ts");
  /* A synchronous peek, so the FIRST commit after a remount has the value. */
  assert.match(cache, /export function peekCache<T>\(key: string\): CacheEntry<T> \| null/);
  assert.match(account, /peekCacheSync<CachedAccount>\(accountCacheKey\(userId\)\)/, "sync MMKV seed, keyed by userId");
  /* One snapshot key for the three values the drawer, hero and header share. */
  assert.match(account, /function accountCacheKey\(userId: string\) \{\s*return `account:\$\{userId\}`;/);
  assert.match(account, /void writeCache\(accountCacheKey\(userId\), snapshot\)/);
  /* A cache entry never overwrites a fresher server answer. */
  assert.match(account, /if \(!current\.profile && cached\.profile\) next\.profile = \{ \.\.\.cached\.profile, display_name: null \};/);
  assert.match(account, /if \(current\.verified === null && typeof cached\.verified === "boolean"\)/);
  /* Pre-v2 caches can contain real peer/own names; the upgrade discards them. */
  assert.doesNotMatch(account, /readCache<Profile>\(`profile:\$\{userId\}`\)/);
  assert.match(account, /display_name: null/);
});

test("an optimistic edit is persisted, not just painted", () => {
  const account = read("../lib/account.ts");
  /* Every accepted change writes through: `update` is the only mutator, and it
     persists. That is what makes an edited username survive a cold start. */
  const update = account.slice(account.indexOf("function update("), account.indexOf("export function subscribeAccount"));
  assert.match(update, /current = merged;\s*persistAccount\(userId\);/);
  assert.match(account, /export function patchAccountProfile\(/);
  assert.match(account, /export function setAccountBalance\(/);
});

test("a failed read is not treated as a fresh one", () => {
  const account = read("../lib/account.ts");
  assert.match(account, /const answered = profile !== null \|\| wallet !== null;/);
  assert.match(account, /\.\.\.\(answered \? \{ syncedAt: Date\.now\(\) \} : \{\}\)/);
});

test("the account is hydrated by the session, before any screen asks", () => {
  const session = read("../lib/session.tsx");
  assert.match(session, /if \(userId\) void hydrateAccount\(userId\);/);
  assert.match(session, /else resetAccount\(\);/);
});

test("Settings reads identity from the store and never invents a balance", () => {
  const settings = read("../app/settings.tsx");
  const load = settings.slice(settings.indexOf("const load = useCallback"), settings.indexOf("useEffect(() => {\n    void load();"));
  /* No private profile/balance query, and no `?? 0` fallback. */
  assert.doesNotMatch(load, /fetchProfile\(/);
  assert.doesNotMatch(load, /wallet\?\.balance \?\? 0/);
  assert.doesNotMatch(settings, /\?\? 0\)/);
  assert.match(settings, /const account = useAccount\(userId\);/);
  assert.doesNotMatch(settings, /fetchWallet\(/);
  /* Edit Profile owns username editing; Settings must not duplicate it. */
  assert.doesNotMatch(settings, /openUsernameEditor|usernameOpen|saveUsername/);
  assert.match(read("../screens/profile/ProfileScreen.tsx"), /username: trimmedUsername/);
});
