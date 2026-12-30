import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

/**
 * DIRECT-DM LAUNCH, INSTANT OPEN.
 *
 * A cold bubble/deep link used to get a special launch surface that bypassed
 * the five-second floor. With the floor deleted there is nothing to bypass:
 * the conversation route is simply the first destination, the navigator
 * mounts immediately, and the root hides the OS frame on that destination's
 * first painted frame — the same path every launch takes. The transcript's
 * own skeleton owns any message-loading wait.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("no launch surface stands between a direct DM link and the conversation", () => {
  assert.ok(!existsSync(new URL("../components/ChatLaunchSurface.tsx", import.meta.url)),
    "the direct-chat launch surface is deleted, not bypassed");
  assert.ok(!existsSync(new URL("../components/BootSplash.tsx", import.meta.url)));
  assert.ok(!existsSync(new URL("../lib/startup.ts", import.meta.url)),
    "the splash phase machine is deleted");
  const root = read("../app/_layout.tsx");
  assert.doesNotMatch(root, /ChatLaunchSurface|BootSplash|isDirectChatRoute|directChat/);
  /* The navigator is unconditional: a deep link's route mounts on frame one,
     not after a shell/session/theme gate. */
  assert.match(root, /<AppNavigator contentStyle=\{navigatorStyle\} \/>/);
  assert.doesNotMatch(root, /const shellReady|showShell &&|NAVIGATOR_FAIL_OPEN/);
});

test("the OS frame lifts on the destination's first painted frame, conversation included", () => {
  const root = read("../app/_layout.tsx");
  /* A real destination segment with the session settled, then two frames so
     the commit has painted. `conversation` is not excluded — it is a
     destination like any other, and its skeleton is the loading state. */
  assert.match(root, /const destinationPainted =/);
  assert.match(root, /firstSegmentForPaint !== "index"/);
  assert.doesNotMatch(root, /firstSegmentForPaint !== "conversation"/);
  assert.match(root, /markFirstFramePainted\(\);\s*void SplashScreen\.hideAsync\(\)/);
  /* Fail-safe so a stalled session/route can never trap the app behind the
     OS frame — and it does not fake the first-frame signal consent waits on. */
  assert.match(root, /\}, 1_200\);/);
});
