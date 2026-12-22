import test from "node:test";
import assert from "node:assert/strict";
import { createLoginTermsStore, loginIdentity } from "../../shared/loginTerms.ts";
import { armFollowPrompt, followDecision, FOLLOW_APPEAR_DELAY_MS, FOLLOW_RETRY_MS } from "../../shared/followPromptSchedule.ts";

const session = (id, login, suffix = "signature") => ({ user: { id, last_sign_in_at: "2026-12-22T00:00:00Z" }, access_token: `header.${btoa(JSON.stringify({ session_id: login }))}.${suffix}` });
test("login identity is stable over refreshes and changes on real login or account switch", () => {
  assert.equal(loginIdentity(session("a", "login-1")), loginIdentity(session("a", "login-1", "new-token")));
  assert.notEqual(loginIdentity(session("a", "login-1")), loginIdentity(session("a", "login-2")));
  assert.notEqual(loginIdentity(session("a", "login-1")), loginIdentity(session("b", "login-1")));
  assert.equal(loginIdentity(null), null);
  assert.equal(loginIdentity({ user: { id: "a", last_sign_in_at: "timestamp" }, access_token: "malformed" }), "a:timestamp");
});
test("agreement survives a fresh JS runtime, not a new login; markers never store credentials", async () => {
  const values = new Map();
  const storage = { getItem: async key => values.get(key) ?? null, setItem: async (key, value) => values.set(key, value) };
  const store = () => createLoginTermsStore(storage, error => { throw error; });
  const login = loginIdentity(session("a", "login-1"));
  assert.equal(await store().hasAccepted("a", login), false);
  await store().accept("a", login);
  assert.equal(await store().hasAccepted("a", login), true);
  assert.equal(await store().hasAccepted("a", loginIdentity(session("a", "login-2"))), false);
  assert.equal(await store().hasAccepted("b", loginIdentity(session("b", "login-1"))), false);
  assert.equal(values.size, 1);
  assert.ok(!JSON.stringify([...values]).includes("signature"));
});
test("storage failures are reported and explicit acceptance still suppresses duplicates in the current runtime", async () => {
  const errors = [];
  const store = createLoginTermsStore({ getItem: async () => { throw Error("read"); }, setItem: async () => { throw Error("write"); } }, error => errors.push(error));
  assert.equal(await store.hasAccepted("a", "login"), false);
  await store.accept("a", "login");
  assert.equal(await store.hasAccepted("a", "login"), true);
  assert.equal(errors.length, 2);
});
function harness(overrides = {}) {
  let pending, shown = 0, settled = 0, calls = 0, active = true;
  const errors = [];
  const now = Date.parse("2026-12-22T00:00:00Z");
  const due = new Date(now + 30_000).toISOString();
  const stop = armFollowPrompt({
    now: () => now,
    schedule(callback, delay) { const task = { callback, delay }; pending = task; return () => { if (pending === task) pending = undefined; }; },
    eligible: () => active,
    claim: async () => { calls++; return { show: true, next_due_at: due, shown_count: 1 }; },
    show: () => shown++, settled: () => settled++, onError: error => errors.push(error), ...overrides,
  });
  return { stop, errors, get pending() { return pending; }, get shown() { return shown; }, get calls() { return calls; }, get settled() { return settled; }, active(value) { active = value; }, async tick() { const task = pending; pending = undefined; task.callback(); await new Promise(resolve => setImmediate(resolve)); } };
}
test("eligible follow prompt waits for the intro delay and server claim before rendering", async () => {
  const h = harness();
  assert.equal(h.pending.delay, FOLLOW_APPEAR_DELAY_MS);
  assert.equal(h.shown, 0);
  await h.tick();
  assert.equal(h.shown, 1); assert.equal(h.calls, 1);
  assert.equal(h.pending.delay, 30_000);
  h.stop(); assert.equal(h.pending, undefined);
});
test("background, auth/terms/call/route blockers do not consume follow opportunities", async () => {
  const h = harness(); h.active(false);
  await h.tick();
  assert.equal(h.calls, 0); assert.equal(h.shown, 0);
  assert.equal(h.pending.delay, FOLLOW_RETRY_MS);
  h.active(true); await h.tick();
  assert.equal(h.calls, 1); assert.equal(h.shown, 1);
  h.stop();
});
test("quota-denied schedule releases other prompts and a failure retries without inventing a showing", async () => {
  let attempts = 0;
  const h = harness({ claim: async () => { if (++attempts === 1) throw Error("offline/migration missing"); return { show: false, shown_count: 4, next_due_at: "2026-12-28T00:00:00Z" }; } });
  await h.tick();
  assert.equal(h.errors.length, 1); assert.equal(h.shown, 0); assert.equal(h.pending.delay, FOLLOW_RETRY_MS);
  await h.tick();
  assert.equal(h.shown, 0); assert.equal(h.settled, 2); assert.equal(h.pending.delay, 3600_000);
  h.stop();
});
test("unmount/logout cancels pending work and stale responses cannot show a different account's popup", async () => {
  let release;
  const h = harness({ claim: () => new Promise(resolve => { release = resolve; }) });
  await h.tick(); h.stop();
  release({ show: true, shown_count: 1, next_due_at: "2026-12-24T00:00:00Z" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.shown, 0); assert.equal(h.pending, undefined);
});
test("malformed schedule responses cannot silently bypass the quota", () => {
  for (const data of [null, [], {}, { show: true, next_due_at: "bad", shown_count: 1 }, { show: true, next_due_at: "2026-12-24T00:00:00Z", shown_count: 5 }]) {
    assert.throws(() => followDecision(data), /Invalid follow prompt/);
  }
  const row = { show: false, next_due_at: "2026-12-24T00:00:00Z", shown_count: 4 };
  assert.deepEqual(followDecision([row]), row);
});
