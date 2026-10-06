import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * OFFLINE COLD START — the contract.
 *
 * A user on a plane, in a tunnel, or behind a network that blackholes packets
 * must be able to open the app and land, in this order:
 *
 *   1. dark launch art (never white),
 *   2. their own cached data,
 *   3. an offline chip and a retry,
 * and NEVER be bounced to onboarding/sign-in because a check "failed".
 *
 * Each assertion below is the source pin of one of those promises.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("a failed auth/profile check is never a sign-out", () => {
  const session = read("../lib/session.tsx");
  /* The inactivity sign-out is the ONE local verdict that may clear the
     session, and a catch may not: storage or network failures are explicitly
     not evidence. Pin both halves of that sentence. */
  assert.match(session, /isInactive\(previous\)/);
  assert.match(session, /failures are not evidence/);
  assert.match(session, /Never sign out because local storage or a network request failed/);
  /* Session restore reads AsyncStorage-backed storage — offline it simply
     finds the session. No network call gates the restored value. */
  assert.match(session, /supabase\.auth\.getSession\(\)/);
});

test("the router never bounces an offline user to the start page", () => {
  const index = read("../app/index.tsx");
  /* 1. The local answer comes first: offline, the route is decided without a
     single packet. 2. With no local answer, the fresh check is RACED against
     the launch floor and a timeout means "unknown". */
  assert.match(index, /cachedProfileComplete\(userId\)/);
  assert.match(index, /MIN_SPLASH_MS/);
  assert.match(index, /setProfileCheck\("unknown"\)/);
  /* And "unknown" goes HOME, not to onboarding: only a missing session may
     reach the welcome screen. */
  assert.match(index, /both go home/);
  assert.match(index, /if \(session\) \{[\s\S]*?Redirect href="\/app"/);
});

test("queries and auth exchanges are bounded so loading becomes cache + retry", () => {
  const client = read("../lib/supabase.ts");
  /* RN fetch has no timeout; a hung request keeps a skeleton alive far past
     the point where showing the cache would have been kind. */
  assert.match(client, /QUERY_BUDGET_MS = 25_000/);
  assert.match(client, /requestBudgetMs/);
  assert.match(client, /global: \{ fetch: fetchWithBudget \}/);
  /* The budget is only the wait for the first response — headers in, body
     streams unbounded. */
  assert.match(client, /const response = await fetch\(input, \{ \.\.\.init, signal: controller\.signal \}\);/);
  /* Timed out throws a transport-classified TypeError ("timed out"), so every
     screen's existing catch shows cache + offline state, not an error wall. */
  assert.match(client, /new TypeError\("Network request timed out"\)/);
  /* Storage and realtime are deliberately exempt — a photo PUT on a slow
     radio must not be killed. */
  assert.match(client, /if \(budget === null\) return fetch\(input, init\);/);
});

test("the launch frame under the splash is dark, and hydration is local-first", () => {
  const screen = read("../components/Screen.tsx");
  assert.match(screen, /root: \{ flex: 1, backgroundColor: COLORS\.background \}/);
  const cache = read("../lib/offlineCache.ts");
  /* A failed fetch must never erase a good entry — the whole offline-open UX
     rests on this one rule. */
  assert.match(cache, /A FAILED FETCH NEVER ERASES A GOOD ENTRY/);
  assert.match(cache, /readCache/);
  const app = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8"));
  assert.equal(app.expo.backgroundColor, "#0B0917");
});
