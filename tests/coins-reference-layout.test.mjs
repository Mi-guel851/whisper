import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const web = read('app/premium/page.tsx');
const css = read('app/premium/coins.css');
const native = read('whisper-native/app/coins.tsx');
test('reference hierarchy matches on web and native', () => {
  for (const source of [web, native]) {
    const labels = ['Whisper Coins', 'Premium Wallet', 'Current balance', 'Copy Address', 'Transfer', 'Wallet Address', 'Buy Coins', 'Via Paystack'];
    const render = source.slice(source.indexOf(source === web ? '<header className="coins-header"' : '<View style={styles.header}>'));
    let previous = -1;
    for (const label of labels) {
      const next = render.indexOf(label, previous + 1);
      assert.ok(next > previous, `${label} follows the reference hierarchy`);
      previous = next;
    }
  }
});
test('both platforms keep two columns and theme-specific surfaces', () => {
  assert.match(css, /grid-template-columns: repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css, /data-theme="light"/);
  assert.match(css, /prefers-color-scheme: light/);
  assert.match(native, /packageCell: \{ width: "48.3%"/);
  assert.match(native, /canvas:.*GLASS.tint === "light"/);
  assert.match(native, /@expo\/vector-icons\/Ionicons/);
});
test('wallet controls remain wired to live flows', () => {
  for (const source of [web, native]) {
    assert.match(source, /copyAddress\(\)/);
    assert.match(source, /setTransferOpen\(true\)/);
    assert.match(source, /receiptLoadingId/);
    assert.match(source, /transfer_whisper_coins/);
  }
  assert.match(web, /scrollIntoView/);
  assert.match(native, /scrollRef.current\?\.scrollTo/);
});
