import test from 'node:test';
import assert from 'node:assert/strict';
import { activityKey, INACTIVITY_LIMIT_MS, isInactive } from '../lib/sessionActivity.ts';

test('active sessions are never expired before three weeks of inactivity', () => {
  const now = Date.UTC(2026, 8, 30);
  assert.equal(isInactive(String(now - 14 * 86400000), now), false);
  assert.equal(isInactive(String(now - INACTIVITY_LIMIT_MS + 1), now), false);
  assert.equal(isInactive(String(now - INACTIVITY_LIMIT_MS), now), true);
  assert.equal(isInactive(null, now), false);
  assert.equal(isInactive('invalid', now), false);
  assert.notEqual(activityKey('a'), activityKey('b'));
});
