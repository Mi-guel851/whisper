import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * PRESENCE LIFECYCLE — the contract.
 *
 * Presence is the one piece of realtime state that belongs to an *account*,
 * and the presence key is fixed when the channel is created. Two consequences
 * follow, and both are the difference between "who is online works" and "who is
 * online lies to everybody else in the app":
 *
 *   1. a sign-out must disconnect. Nothing else tears the channel down — the
 *      app's own screens unmount, but the socket does not — so the departed
 *      user stayed marked online for every other client.
 *   2. a different account on the same device must rebuild, not reuse. A live
 *      channel would keep announcing the previous user and never announce the
 *      new one.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("signing out disconnects presence instead of leaving a ghost dot behind", () => {
  const presence = read("../lib/presence.ts");
  /* Every sign-out goes through the single guarded auth subscription helper,
     so settings, inactivity and bans all reach this lifecycle hook. */
  assert.match(presence, /this\.authSub = subscribeToAuthChanges\(\(event\) => \{/);
  assert.match(presence, /if \(event === "SIGNED_OUT"\) \{\s*void this\.disconnect\(\)\.catch/);
  assert.match(presence, /async disconnect\(\): Promise<void> \{/);
  /* The channel is what announces the device; it must actually be removed and
     the wait honoured (the leave is what frees the topic). */
  assert.match(presence, /private async close\(\): Promise<void> \{/);
  assert.match(presence, /await supabase\.removeChannel\(channel\);/);
  /* Timers must not survive the disconnect: a retry or a re-affirm after
     sign-out would re-track the departed account. */
  assert.match(presence, /this\.clearRetry\(\);\n    this\.stopReaffirming\(\);/);
  /* And the subscribers are told, now, rather than at the next sync. */
  assert.match(presence, /this\.users = \[\];\n      this\.emit\(true\);/);
});

test("a different account on the same device rebuilds the channel", () => {
  const presence = read("../lib/presence.ts");
  /* The presence key is set once, at creation — so an account change cannot be
     repaired by re-tracking, only by replacing the channel. */
  assert.match(
    presence,
    /if \(this\.userId !== userId && \(this\.channel \|\| this\.live\)\) \{\n      await this\.disconnect\(\);\n    \}/
  );
  assert.match(presence, /this\.userId = userId;\n    if \(this\.live && this\.channel\) return;/);
  /* And the rebuild waits for any in-flight removal: realtime-js returns the
     OLD, already-joined channel for a topic whose leave has not cleared, and
     `.on()` on a joined channel throws. */
  assert.match(presence, /if \(this\.closing\) await this\.closing;\n    if \(this\.channel\) await this\.close\(\);/);
  /* One code path removes a channel, so a rebuild and a disconnect cannot drift
     apart on whether they waited for the leave. */
  assert.match(presence, /\{ config: \{ presence: \{ key: userId \} \} \}/);
  assert.equal(
    (presence.match(/await supabase\.removeChannel\(/g) || []).length,
    1,
    "channel removal lives in exactly one place"
  );
});

test("presence never subscribes twice to its own topic", () => {
  const presence = read("../lib/presence.ts");
  const realtime = read("../lib/realtime.ts");
  /* A fixed topic is correct here (all clients must share it) and that is
     exactly why the manager, not a screen, owns it: realtime-js dedupes by
     topic, so a second `channel(whisper-presence)` returns the joined one. */
  assert.equal((presence.match(/supabase\.channel\(/g) || []).length, 1);
  assert.match(presence, /const CHANNEL_TOPIC = GLOBAL_PRESENCE_TOPIC;/);
  assert.match(read("../lib/presenceTopicCore.ts"), /GLOBAL_PRESENCE_TOPIC = "whisper-presence"/);
  /* Screens subscribe to the manager, never to the channel. */
  for (const screen of ["../screens/InboxScreen.tsx", "../app/(tabs)/discover.tsx", "../app/friends.tsx", "../app/conversation.tsx"]) {
    const source = read(screen);
    assert.ok(
      source.includes("presenceManager.subscribe(") || source.includes("presenceManager.subscribeInterest("),
      `${screen} reads presence through the manager`
    );
    assert.ok(
      !source.includes("whisper-presence"),
      `${screen} must not open its own presence channel`
    );
  }
  assert.match(realtime, /Presence and broadcast tracks that MUST share a topic/);
});
