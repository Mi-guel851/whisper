import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const coins = read('app/premium/coins.css');
const notifications = read('app/notifications/notifications.css');
const bubbles = read('components/wallet/BubbleStylePicker.tsx');
const alerts = read('components/NotificationActivityList.tsx');
const whispers = read('app/notifications/page.tsx');

test('wallet grid tracks can shrink and keep icon/copy in separate vertical tracks', () => {
  assert.match(coins, /\.coins-top, \.coins-top-main \{ grid-template-columns: minmax\(0,1fr\); min-width: 0;/);
  assert.match(coins, /\.coins-unlock-chip \{[^}]*flex-direction: column/);
  assert.match(coins, /\.coins-unlock-icon \{ width: 32px; height: 32px; flex-shrink: 0;/);
  assert.match(coins, /\.coins-action \{[^}]*flex-direction: column/);
  /* The hero has no figure and therefore no delta row to reserve height for
     (2026-10-20); the pill owns the balance and cannot reflow the page. */
  assert.match(coins, /\.coins-header-actions \{[^}]*margin-left: auto/, 'the pill is pinned to the right edge');
  assert.doesNotMatch(coins, /\.coins-balance-meta/, 'no orphaned reserve-height rule');
});
test('bubble styles no longer inherit package-number typography', () => {
  assert.doesNotMatch(bubbles, /className="coins-package-amount/);
  assert.match(bubbles, /className="coins-bubble-name"/);
  assert.match(coins, /\.coins-bubble-name \{ display: flex; align-items: center; justify-content: space-between; gap: 8px/);
  assert.match(coins, /\.coins-bubble-preview \{[^}]*height: 30px/);
});
test('both activity lists share fixed icon, flexible text, and dismiss slots', () => {
  for (const markup of [alerts, whispers]) {
    for (const slot of ['notification-row-icon', 'notification-row-copy', 'notification-row-title', 'notification-row-body', 'notification-row-date', 'notification-row-dismiss', 'notification-unread-dot']) assert.ok(markup.includes(slot), slot);
  }
  assert.match(notifications, /\.notification-row-icon \{[^}]*width: 40px; height: 40px; flex: 0 0 40px/);
  assert.match(notifications, /\.notification-row-copy \{[^}]*flex: 1; min-width: 0; padding: 0 12px/);
  assert.match(notifications, /\.notification-row-dismiss \{[^}]*flex: 0 0 24px/);
  assert.match(notifications, /\.notification-unread-dot \{[^}]*width: 8px; height: 8px/);
  assert.match(notifications, /\.notification-row-body \{[^}]*-webkit-line-clamp: 2/);
});
