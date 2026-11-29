import test from 'node:test';
import assert from 'node:assert/strict';
import { loadStripped } from './helpers/load-stripped.mjs';
function harness() {
  let now = 0, id = 0; const timers = new Map();
  const api = loadStripped(new URL('../lib/localFirst/coordinator.ts', import.meta.url), {}, ['coordinated', 'clearCoordinatedReads', 'reads'], {
    Date: { now: () => now }, setTimeout: fn => { timers.set(++id, fn); return id; }, clearTimeout: id => timers.delete(id),
  });
  return { ...api, timers, advance: value => now += value };
}
test('a read slower than the reuse window stays deduplicated until it settles', async () => {
  const h = harness(); let calls = 0, resolve;
  const run = () => { calls++; return new Promise(done => resolve = done); };
  const first = h.coordinated('messages:owner:chat', run); await Promise.resolve();
  h.advance(5_000);
  assert.equal(h.coordinated('messages:owner:chat', run), first);
  assert.equal(calls, 1); resolve(['message']); await first;
  assert.equal(h.coordinated('messages:owner:chat', run), first);
  h.clearCoordinatedReads(); assert.equal(h.timers.size, 0);
});
test('settled snapshots release their retained payload when the freshness timer fires', async () => {
  const h = harness(); await h.coordinated('messages:owner:chat', async () => Array(1000).fill('history'));
  assert.equal(h.reads.size, 1); assert.equal(h.timers.size, 1);
  for (const callback of [...h.timers.values()]) callback();
  assert.equal(h.reads.size, 0); assert.equal(h.timers.size, 0);
});
test('logout clearing and late completions cannot remove a newer account read', async () => {
  const h = harness(); let reject;
  const old = h.coordinated('key', () => new Promise((_, no) => reject = no)); await Promise.resolve();
  h.clearCoordinatedReads();
  const next = h.coordinated('key', async () => 'new-account');
  reject(new Error('disconnected')); await assert.rejects(old); await next;
  assert.equal(h.coordinated('key', async () => 'wrong'), next);
  h.clearCoordinatedReads(); assert.equal(h.reads.size, 0); assert.equal(h.timers.size, 0);
});
