import test from 'node:test';
import assert from 'node:assert/strict';
import { activityKey, INACTIVITY_LIMIT_MS, isInactive } from '../lib/sessionActivity.ts';

test('local inactivity never logs a user out, including after a month or a year', () => {
  const now = Date.UTC(2026, 8, 30);
  assert.equal(isInactive(String(now - 14 * 86400000), now), false);
  assert.equal(INACTIVITY_LIMIT_MS, Infinity);
  assert.equal(isInactive(String(now - 31 * 86400000), now), false);
  assert.equal(isInactive(String(now - 365 * 86400000), now), false);
  assert.equal(isInactive(null, now), false);
  assert.equal(isInactive('invalid', now), false);
  assert.notEqual(activityKey('a'), activityKey('b'));
});

