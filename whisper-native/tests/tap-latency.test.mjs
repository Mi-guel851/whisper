import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(here, relative), "utf8");

/**
 * A tap must do something on the frame it happens. These are the two places
 * where the app used to make the user wait for something it already knew.
 */

test("post-auth routing answers from the cache before it asks the server", () => {
  const profile = read("../lib/profile.ts");

  // The cached answer is consulted first.
  const fast = profile.slice(profile.indexOf("export async function fastDestinationAfterAuth"));
  const body = fast.slice(0, fast.indexOf("\n}\n"));
  const cacheRead = body.indexOf("cachedProfileComplete");
  const serverRead = body.indexOf("isProfileComplete");
  assert.ok(cacheRead > -1, "the fast path reads the cached verdict");
  assert.ok(serverRead > -1, "an account we have never seen still asks");
  assert.ok(
    cacheRead < serverRead,
    "the cache is consulted BEFORE the server round-trip, or it buys nothing"
  );
  assert.match(
    body,
    /if \(known === true\) return "\/\(tabs\)\/feed"/,
    "a cached 'yes' routes with no network call at all"
  );
  /* The temporary-password flag still outranks the destination: routing past it
     would show the feed to an account that may not see it. */
  assert.match(body, /mustChangePassword/);

  // The screens' entry point uses it, so no call site waits on the old path.
  const auth = read("../lib/googleAuth.ts");
  const fn = auth.slice(auth.indexOf("export async function destinationAfterAuth"));
  assert.match(
    fn.slice(0, fn.indexOf("\n}\n")),
    /return fastDestinationAfterAuth\(userId\)/,
    "destinationAfterAuth delegates to the fast path"
  );
});

test("a notification tap navigates on the first ready frame instead of 260 ms later", () => {
  const layout = read("../app/_layout.tsx");

  /* The fixed sleep is gone. It was too long for a warm tap and too short for a
     cold start (which silently dropped the push). */
  assert.ok(
    !/setTimeout\(navigate,\s*260\)/.test(layout),
    "the hardcoded navigation delay must not come back"
  );

  // It is replaced by a readiness gate driven by the navigator's own state.
  assert.match(layout, /useRootNavigationState\(\)/, "the navigator state is read");
  assert.match(layout, /pendingNavigation\.current = navigate/, "an early tap is remembered");
  assert.match(
    layout,
    /if \(rootNav\) \{\s*navigate\(\);\s*return;\s*\}/,
    "an already-ready navigator navigates immediately"
  );

  /* And the release path exists — without it a cold-start tap would queue
     forever, which is worse than the delay it replaced. */
  const release = layout.slice(layout.indexOf("const pending = pendingNavigation.current"));
  assert.match(release, /pending\(\)/, "the queued navigation is actually run");
  /* The release is an effect keyed on the navigator state, so it runs on the
     render where readiness flips — not on a timer. */
  const before = layout.slice(0, layout.indexOf("const pending = pendingNavigation.current"));
  assert.match(
    before.slice(-260),
    /useEffect\(\(\) => \{\s*if \(!rootNav\) return;/,
    "the release runs as an effect gated on readiness"
  );
});

test("instant open: no splash hand-off fade or artificial launch delay", () => {
  const layout = read("../app/_layout.tsx");
  /* The 240/260ms fade belonged to the deleted JS splash. The OS frame now
     lifts directly on the destination's first painted frame. */
  assert.doesNotMatch(layout, /setTimeout\(finish|LaunchOverlay|BootSplash|beginHide/);
  assert.match(layout, /requestAnimationFrame\(\(\) => \{\s*inner = requestAnimationFrame/);
});
