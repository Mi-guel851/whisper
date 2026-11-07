import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withReadDeadline } from '../lib/readDeadline.ts';

test('a completed read returns its result', async () => {
  assert.equal(await withReadDeadline(async () => 'ready', 100), 'ready');
});
test('a stalled read stops waiting and ignores late completion', async () => {
  let finish;
  const pending = withReadDeadline(() => new Promise(resolve => { finish = resolve; }), 5);
  await assert.rejects(pending, /Read timed out/);
  finish('late');
  assert.equal(await withReadDeadline(async () => 'retry', 100), 'retry');
});
test('a rejected loader preserves its actual failure', async () => {
  const failure = new Error('access denied');
  await assert.rejects(withReadDeadline(async () => { throw failure; }, 100), error => error === failure);
});
