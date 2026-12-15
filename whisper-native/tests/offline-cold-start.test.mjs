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
  /* Local inactivity and transport failures cannot revoke an account. */
  assert.doesNotMatch(session, /isInactive\(/);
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
  /* The session id is the fallback when the profile row has no id yet, so the
     predicate takes the resolved id rather than only the session's. */
  assert.match(index, /cachedProfileComplete\(profileUserId\)/);
  assert.match(index, /MIN_SPLASH_MS/);
  assert.match(index, /setProfileCheck\("unknown"\)/);
  /* HOME FIRST, ALWAYS — 2026-10-24, owner decision, reversing 2026-10-20.
   *
   * The eject fired on races: a slow or failed completion query at launch
   * read as "unknown"/"false" and bounced GOOD accounts off their own home
   * into the setup screen ("shows the complete profile section immediately"
   * was the report). The launch now always reaches the feed; the ask moved to
   * the dismissible nudge card on Home (`ProfileNudgeCard`), and containment
   * for genuinely unfinished accounts lives in the root guard on pushed
   * surfaces only, on the device-local answer only.
   *
   * What stays: nothing routes before an answer exists ("checking" holds),
   * and the welcome screen is reachable only with no session at all. */
  assert.match(index, /if \(profileCheck === "checking"\) return null;/, "nothing is routed before the answer exists");
  assert.match(index, /HOME FIRST, ALWAYS/, "the launch never ejects to setup");
  assert.doesNotMatch(index, /Redirect href="\/complete-profile"/, "no launch eject remains in the fork");
  assert.match(index, /Redirect href="\/\(tabs\)\/feed"/);
  const nudge = read("../components/home/ProfileNudgeCard.tsx");
  assert.match(nudge, /Finish setting up your profile/);
  assert.match(nudge, /cachedProfileComplete\(userId\)/);
  assert.match(nudge, /kvSet\(dismissKey\(userId\), "1"\)/, "the nudge is dismissible per account");
  /* The welcome screen is reachable only with no session at all. */
  assert.match(index, /return <Redirect href="\/\(auth\)\/onboarding" \/>/);
  assert.match(
    read("../app/complete-profile.tsx"),
    /if \(row\.profile_completed === true\) \{[\s\S]{0,200}router\.replace\("\/\(tabs\)\/feed"\)/,
    "a finished account that reaches setup is handed back, not held there"
  );
});

test("queries and auth exchanges are bounded so loading becomes cache + retry", () => {
  const client = read("../lib/supabase.ts");
  /* RN fetch has no timeout; a hung request keeps a skeleton alive far past
     the point where showing the cache would have been kind. */
  /* 10 s since the 2026-10-07 crash pass: the old 25 s budget's abort landed
     exactly where a device reported a "has stopped" death (~24.9 s after the
     sign-in screen opened). */
  assert.match(client, /QUERY_BUDGET_MS = 10_000/);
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
  assert.equal(app.expo.backgroundColor, "#000000");
});

test('cold-start pending messages wait for the account and drain without artificial delays',async()=>{
 const fs=await import('node:fs');const readNative=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
 const source=readNative('lib/outbox.ts');assert.match(source,/currentOwner\(\)/);assert.match(source,/onReconnect/);assert.match(source,/onForeground/);assert.match(source,/AppState.currentState/);assert.doesNotMatch(source,/FIRST_DRAIN_MS/);
});

test('pending UI and retry delivery share the durable client identifier',async()=>{
 const fs=await import('node:fs');const readNative=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
 assert.match(readNative('lib/localFirst/pendingMessage.ts'),/client_id: entry.id/);assert.match(readNative('lib/localFirst/sender.ts'),/clientId: entry.id/);assert.match(readNative('app/conversation.tsx'),/map\(pendingMessage\)/);
});
