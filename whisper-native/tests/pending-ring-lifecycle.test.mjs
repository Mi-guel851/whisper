import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const loadTsx = require("./helpers/load-tsx.cjs");
const file = fileURLToPath(new URL("../lib/calls/pendingRing.ts", import.meta.url));
const deferred = () => { let resolve; const promise = new Promise((yes) => { resolve = yes; }); return { promise, resolve }; };
const ring = { conversationId: "chat", callerId: "peer", callId: "call-1", callerName: null, callerAvatar: null };

function harness(overrides = {}) {
  const data = new Map();
  const storage = {
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => { data.set(key, value); },
    removeItem: async (key) => { data.delete(key); },
    ...overrides,
  };
  const api = loadTsx(file, { "@react-native-async-storage/async-storage": { __esModule: true, default: storage } });
  return { api, data };
}

test("a live notification action is delivered once and is not stashed for a later mount", async () => {
  const { api } = harness(); const received = [];
  const unsubscribe = api.subscribeIncomingCallRings((value, intent) => received.push({ value, intent }));
  if (!api.emitIncomingCallRing(ring, "accept")) await api.stashPendingRing(ring, "accept", "me");
  unsubscribe();
  assert.deepEqual(received, [{ value: ring, intent: "accept" }]);
  assert.equal(await api.takePendingRing({ ownerId: "me" }), null);
});

test("a cold tap's read waits for its slow write and preserves the original action", async () => {
  const started = deferred(); const unblock = deferred(); const data = new Map();
  const { api } = harness({
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => { started.resolve(); await unblock.promise; data.set(key, value); },
    removeItem: async (key) => { data.delete(key); },
  });
  assert.equal(api.emitIncomingCallRing(ring, "decline"), false);
  const write = api.stashPendingRing(ring, "decline", "me");
  await started.promise;
  const read = api.takePendingRing({ ownerId: "me" });
  unblock.resolve(); await write;
  const pending = await read;
  assert.equal(pending?.callId, "call-1");
  assert.equal(pending?.intent, "decline");
  assert.equal(await api.takePendingRing({ ownerId: "me" }), null);
});

test("a provider replaced during asynchronous removal restores the tap for its replacement", async () => {
  const removed = deferred(); const unblock = deferred(); const data = new Map(); let first = true;
  const { api } = harness({
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => { data.set(key, value); },
    removeItem: async (key) => {
      data.delete(key);
      if (first) { first = false; removed.resolve(); await unblock.promise; }
    },
  });
  await api.stashPendingRing(ring, "accept", "me");
  let alive = true;
  const original = api.takePendingRing({ ownerId: "me", canConsume: () => alive });
  await removed.promise;
  alive = false;
  const replacement = api.takePendingRing({ ownerId: "me" });
  unblock.resolve();
  assert.equal(await original, null);
  assert.equal((await replacement)?.intent, "accept");
  assert.equal(await api.takePendingRing({ ownerId: "me" }), null);
});

test("a canceled read leaves the stash intact, but another account cannot claim it", async () => {
  const { api, data } = harness();
  await api.stashPendingRing(ring, "accept", "account-a");
  assert.equal(await api.takePendingRing({ ownerId: "account-a", canConsume: () => false }), null);
  assert.equal(data.has(api.PENDING_RING_KEY), true);
  assert.equal(await api.takePendingRing({ ownerId: "account-b" }), null);
  assert.equal(data.has(api.PENDING_RING_KEY), false);
});

test("ownerless legacy stashes are not replayed into a newly restored account", async () => {
  const { api, data } = harness();
  data.set(api.PENDING_RING_KEY, JSON.stringify({ ...ring, intent: "accept", at: Date.now() }));
  assert.equal(await api.takePendingRing({ ownerId: "me" }), null);
  assert.equal(data.has(api.PENDING_RING_KEY), false);
});

test("sign-out can clear a pending tap without claiming an owner", async () => {
  const { api, data } = harness();
  await api.stashPendingRing(ring, null, "account-a");
  await api.takePendingRing();
  assert.equal(data.has(api.PENDING_RING_KEY), false);
});
