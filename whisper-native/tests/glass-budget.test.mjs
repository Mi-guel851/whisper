import test from 'node:test';
import assert from 'node:assert/strict';
import { allowsCardGlass } from '../lib/glassBudget.ts';
test('glass remains on dashboard and inbox, not feed or secondary routes', () => {
  for (const route of ['/feed', '/dashboard', '/inbox', '/notifications']) assert.equal(allowsCardGlass(route), true);
  for (const route of ['/public-feed', '/create-whisper', '/friends', '/discover', '/settings', '/conversation', '/profile']) assert.equal(allowsCardGlass(route), false);
});
