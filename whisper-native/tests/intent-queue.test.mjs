/*
 * The global intent queue: the pure core (coalescing, ordering, transport vs
 * refusal, rollback decisions, account isolation) and the wiring that makes
 * the feed's like go through it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  drainIntents,
  enqueueIntent,
  intentKey,
  settleIntent,
} from "../lib/intentQueueCore.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const LIKE = "feed.like";
const OWNER = "user-a";

/** An in-memory store with the same shape the shell gives the core. */
function memoryStore(initial = []) {
  let value = initial;
  return {
    get: () => value,
    set: (next) => {
      value = next;
    },
  };
}

const transportError = () => new TypeError("Network request failed");
const refusal = () => new Error("row-level security: not allowed");
const isTransport = (error) => error instanceof TypeError;
const message = (error) => (error instanceof Error ? error.message : String(error));

let seqCounter = 0;
const tap = (queue, targetId, desired, ownerId = OWNER, now = 1_000 + seqCounter) => {
  seqCounter += 1;
  return enqueueIntent(queue, { kind: LIKE, ownerId, targetId, desired, seq: seqCounter, now });
};

test("one tap queues one intent for its key", () => {
  const queue = tap([], "post-1", true);
  assert.equal(queue.length, 1);
  assert.equal(queue[0].key, intentKey(LIKE, OWNER, "post-1"));
  assert.equal(queue[0].desired, true);
});

test("taps on the same target coalesce into the final desired state", () => {
  let queue = tap([], "post-1", true, OWNER, 1000);
  queue = tap(queue, "post-1", false, OWNER, 1100);
  queue = tap(queue, "post-1", true, OWNER, 1200);
  assert.equal(queue.length, 1, "three taps, one entry");
  assert.equal(queue[0].desired, true);
  assert.equal(queue[0].createdAt, 1000, "the first tap's time keeps the queue order");
});

test("enqueue never mutates the array it was given", () => {
  const before = tap([], "post-1", true);
  const snapshot = JSON.stringify(before);
  tap(before, "post-2", true);
  assert.equal(JSON.stringify(before), snapshot);
});

test("different targets and different owners do not coalesce", () => {
  let queue = tap([], "post-1", true);
  queue = tap(queue, "post-2", true);
  queue = tap(queue, "post-1", true, "user-b");
  assert.equal(queue.length, 3);
});

test("settling removes only the intent with the matching seq", () => {
  const queue = tap([], "post-1", true);
  const sent = queue[0];
  // The user tapped again while the first request was in flight:
  const newer = tap(queue, "post-1", false);
  const after = settleIntent(newer, sent.key, sent.seq);
  assert.equal(after.length, 1, "the newer tap must survive the older one's success");
  assert.equal(after[0].desired, false);
});

test("a drain sends in creation order and empties the queue on success", async () => {
  let queue = tap([], "post-1", true, OWNER, 1000);
  queue = tap(queue, "post-2", true, OWNER, 900);
  const store = memoryStore(queue);
  const order = [];
  const result = await drainIntents(store, async (intent) => order.push(intent.targetId), {
    ownerId: OWNER,
    isOnline: () => true,
    isTransport,
    errorMessage: message,
  });
  assert.deepEqual(order, ["post-2", "post-1"], "oldest first");
  assert.equal(result.sent.length, 2);
  assert.equal(store.get().length, 0);
});

test("a transport failure stops the drain and keeps everything queued", async () => {
  let queue = tap([], "post-1", true, OWNER, 1000);
  queue = tap(queue, "post-2", true, OWNER, 1100);
  const store = memoryStore(queue);
  let calls = 0;
  const result = await drainIntents(store, async () => {
    calls += 1;
    throw transportError();
  }, { ownerId: OWNER, isOnline: () => true, isTransport, errorMessage: message });
  assert.equal(calls, 1, "one attempt, not a burst against a dead radio");
  assert.equal(result.stoppedOnTransport, true);
  assert.equal(result.refused.length, 0, "transport is not a refusal");
  assert.equal(store.get().length, 2, "both intents stay queued");
  assert.equal(store.get()[0].attempts, 1);
});

test("offline before the first send sends nothing and reports the stop", async () => {
  const store = memoryStore(tap([], "post-1", true));
  let calls = 0;
  const result = await drainIntents(store, async () => {
    calls += 1;
  }, { ownerId: OWNER, isOnline: () => false, isTransport, errorMessage: message });
  assert.equal(calls, 0);
  assert.equal(result.stoppedOnTransport, true);
  assert.equal(store.get().length, 1);
});

test("a server refusal is dropped and returned for rollback, not retried", async () => {
  const store = memoryStore(tap([], "post-1", true));
  const result = await drainIntents(store, async () => {
    throw refusal();
  }, { ownerId: OWNER, isOnline: () => true, isTransport, errorMessage: message });
  assert.equal(store.get().length, 0, "a refusal must not loop forever");
  assert.equal(result.refused.length, 1);
  assert.equal(result.refused[0].rollback, true, "the screen should roll back");
  assert.match(result.refused[0].error, /row-level security/);
});

test("a refusal does not roll back when a newer tap for the same target is queued", async () => {
  const store = memoryStore(tap([], "post-1", true));
  const result = await drainIntents(store, async () => {
    // While this request is in flight, the user taps again.
    store.set(tap(store.get(), "post-1", false));
    throw refusal();
  }, { ownerId: OWNER, isOnline: () => true, isTransport, errorMessage: message });
  assert.equal(result.refused[0].rollback, false, "the newer tap is what the screen should show");
  assert.equal(store.get().length, 1, "the newer intent is still queued");
  assert.equal(store.get()[0].desired, false);
});

test("a drain only sends the signed-in owner's intents and leaves the rest queued", async () => {
  let queue = tap([], "post-1", true, "user-a", 1000);
  queue = tap(queue, "post-9", true, "user-b", 900);
  const store = memoryStore(queue);
  const sent = [];
  await drainIntents(store, async (intent) => sent.push(intent.ownerId), {
    ownerId: "user-a",
    isOnline: () => true,
    isTransport,
    errorMessage: message,
  });
  assert.deepEqual(sent, ["user-a"]);
  assert.equal(store.get().length, 1);
  assert.equal(store.get()[0].ownerId, "user-b", "another account's tap waits for its own sign-in");
});

test("an empty queue drains to a no-op", async () => {
  const result = await drainIntents(memoryStore([]), async () => {
    throw new Error("must not be called");
  }, { ownerId: OWNER, isOnline: () => true, isTransport, errorMessage: message });
  assert.equal(result.sent.length, 0);
  assert.equal(result.refused.length, 0);
  assert.equal(result.stoppedOnTransport, false);
});

test("replaying a desired-state intent is harmless: it sends the same state, never a flip", async () => {
  // The executor receives `desired`, not a toggle. Two sends of the same intent
  // carry the same value both times.
  const store = memoryStore(tap([], "post-1", true));
  const seen = [];
  const execute = async (intent) => seen.push(intent.desired);
  await drainIntents(store, execute, { ownerId: OWNER, isOnline: () => true, isTransport, errorMessage: message });
  store.set(tap(store.get(), "post-1", true));
  await drainIntents(store, execute, { ownerId: OWNER, isOnline: () => true, isTransport, errorMessage: message });
  assert.deepEqual(seen, [true, true]);
});

test("the shell refuses to queue a kind that has no desired-state executor", () => {
  const shell = read("../lib/intentQueue.ts");
  assert.match(shell, /no executor registered for "\$\{kind\}"; a toggle must not be queued/);
});

test("the shell persists the queue and merges a tap recorded before the load", () => {
  const shell = read("../lib/intentQueue.ts");
  assert.match(shell, /AsyncStorage\.setItem\(STORAGE_KEY/);
  assert.match(shell, /const liveKeys = new Set\(queue\.map/);
  assert.match(shell, /if \(!owner \|\| !isOnline\(\)\) return;/);
});

test("the feed's like rides the queue and the account boundary is wired", () => {
  const engagement = read("../lib/useFeedEngagement.ts");
  assert.match(engagement, /recordIntent\(FEED_LIKE_KIND, post\.id, optimistic\.liked, viewerId\)/);
  const session = read("../lib/deviceSession.ts");
  assert.match(session, /setIntentOwner\(userId\);/);
  assert.match(session, /setIntentOwner\(null\);/);
  const layout = read("../app/_layout.tsx");
  assert.match(layout, /startIntentQueue\(\)/);
});
