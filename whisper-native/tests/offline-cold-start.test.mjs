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

test("the queue left over from a previous session is drained after the launch, never during it", () => {
  const outbox = read("../lib/outbox.ts");
  const net = read("../lib/net.ts");

  /* Three triggers, and they are three different events:
       - a reconnect, when the radio came back;
       - a foreground, when the phone came out of a pocket (the network layer
         deliberately stays quiet there, because the radio never went down);
       - one deferred drain after a cold start, so a message queued offline in
         the last session is not stranded behind a healthy-looking connection. */
  assert.match(net, /export function onForeground\(listener: \(\) => void\): \(\) => void \{/);
  assert.match(net, /runForegroundListeners\(\);/);
  assert.match(net, /foregroundListeners\.add\(listener\)/);
  /* The resume hook fires inside the one AppState handler, before the offline
     probe — registered work must not depend on this layer's diagnosis. */
  assert.match(
    net,
    /if \(next !== "active"\) return;\n    \/\* Foreground work first[\s\S]*?runForegroundListeners\(\);\n    if \(state === "offline"\) \{/
  );

  assert.match(outbox, /const stopForeground = onForeground\(\(\) => kickOutbox\(\)\);/);
  assert.match(outbox, /const FIRST_DRAIN_MS = 1_500;/);
  assert.match(outbox, /const firstDrain = setTimeout\(\(\) => kickOutbox\(\), FIRST_DRAIN_MS\);/);
  /* Both triggers are torn down with the registration; a leaked foreground
     listener would keep flushing after the root sender is gone. */
  assert.match(outbox, /stopForeground\(\);\n    clearTimeout\(firstDrain\);/);
  /* And the drain is cheap by construction: no queue, no request. */
  assert.match(outbox, /if \(!isOnline\(\)\) return \{ sent: 0, failed: 0 \};/);
  assert.match(outbox, /if \(entries\.length === 0\) return \{ sent: 0, failed: 0 \};/);
});

test("optimistic send and the queue still share one order and one identity", () => {
  const conversation = read("../app/conversation.tsx");
  /* The bubble the user sees and the entry in the queue carry the same client
     id, so a realtime echo from another device cannot reconcile the wrong row
     and a restart cannot duplicate the message. */
  assert.match(conversation, /id: `pending-\$\{entry\.id\}`/);
  assert.match(conversation, /messageIds\.has\(`local-\$\{entry\.id\}`\)/);
  assert.match(conversation, /messageIds\.has\(`pending-\$\{entry\.id\}`\)/);
  assert.match(conversation, /const outbox = useOutbox\(\);/);
});
