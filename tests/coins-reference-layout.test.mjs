import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const web = read('app/premium/page.tsx');
const css = read('app/premium/coins.css');
const native = read('whisper-native/app/coins.tsx');
/* The native client factors the ledger and the price grid into shared modules —
   `components/coins/*` (the store and `app/coin-history.tsx` render the same two
   objects) and `lib/coins.ts` (the constants both clients mirror) — so "does it
   restate a price" and "does it have the tabs" have to be asked of the composed
   screen, not of one file. */
const nativeGrid = read('whisper-native/components/coins/CoinUnlockGrid.tsx');
const nativeLedger = read('whisper-native/components/coins/CoinHistoryList.tsx');
const nativeLib = read('whisper-native/lib/coins.ts');
const nativeAll = [native, nativeGrid, nativeLedger, nativeLib].join('\n');
/* …and the web side splits the same way: the tabs' labels and the bucket mapping
   live in `lib/wallet.ts`, the rows in `components/wallet/TransactionHistory.tsx`. */
const webLib = read('lib/wallet.ts');
const webHistory = read('components/wallet/TransactionHistory.tsx');
const webAll = [web, webLib, webHistory].join('\n');
test('the fintech wallet hierarchy matches on web and native', () => {
  /* The order the redesign prescribes, in both clients: identify the currency,
     name the card, state what the number is, show the number, offer the four
     actions, then the address, then what the money buys, then the price of
     buying it, then the ledger. A client that reorders these has drifted from
     the other one even if every string survives. */
  /* 'Whisper Coins' is deliberately NOT in this list. It stopped being a
     visible heading (2026-10-20): the header is a back control and the balance
     pill, and the words now only survive as the web `sr-only` h1 and the
     native header's accessibility label. The hierarchy below therefore starts
     at the section name, exactly as the eye reads it. */
  const labels = ['Premium Wallet', 'Buy Coins', 'Send Coins', 'History', 'More', 'Wallet Address', 'Copy Address', 'Transfer', 'What coins unlock', 'Via Paystack'];
  /* The native header is identified by its accessibility label rather than its
     style attribute: the header no longer has a visible title, and an anchor on
     `styles.header` would break the moment the row is laid out differently. */
  for (const [source, anchor] of [[web, '<header className="coins-header"'], [native, 'accessibilityLabel="Whisper Coins"']]) {
    const render = source.slice(source.indexOf(anchor));
    let previous = -1;
    for (const label of labels) {
      const next = render.indexOf(label, previous + 1);
      assert.ok(next > previous, `${label} follows the reference hierarchy`);
      previous = next;
    }
  }
});
test('the wallet header carries no visible text except the balance', () => {
  /* The report: the top of the coins page was three pieces of text in a 44px
     band — back, a centred "Whisper Coins", the pill. The title carried no
     information the pill does not, so it goes: back on the left, balance on
     the right, and nothing in between. The heading survives for assistive
     technology on both clients. */
  assert.match(web, /<h1 className="sr-only">Whisper Coins<\/h1>/, 'web keeps a screen-reader heading, not a visible one');
  /* No rule may style the heading back into view. */
  assert.doesNotMatch(css, /\.coins-header h1 \{[^}]*text-align:\s*center/);
  /* The pill owns the right edge now that the title's flexible centre is gone. */
  assert.match(css, /\.coins-header-actions \{[^}]*margin-left: auto/);

  const nativeHeader = native.slice(
    native.indexOf('accessibilityLabel="Whisper Coins"'),
    native.indexOf('{/* THE PILL IN THE HEADER')
  );
  assert.ok(nativeHeader.length > 0, 'the native header block is present');
  assert.doesNotMatch(nativeHeader, /<Text/, 'the native header renders no text of its own');
  assert.match(native, /headerSpacer: \{ flex: 1, minWidth: 0 \}/, 'a spacer keeps the pill pinned right');
  assert.doesNotMatch(native, /headerTitle/, 'the removed title style does not linger');
});

test('the balance appears once, in the header pill, on both clients', () => {
  /* The report: the page said the balance twice — once in the corner pill and
     once in a 42px figure under it — and the top carried a third piece of text
     in the wordmark. Now the pill is the ONLY balance: no figure, no
     "Current balance" label, no delta chip, no bloom lighting a number that
     does not exist. */
  for (const [name, source] of [["web", web], ["native", native]]) {
    assert.doesNotMatch(source, /Current balance/, `${name} has no balance label`);
    assert.doesNotMatch(source, /coins-balance/, `${name} renders no balance figure`);
  }
  assert.doesNotMatch(native, /GradientBalance|AnimatedBalance|balanceFigure/, "native's figure and its animation are gone");
  assert.doesNotMatch(web, /AnimatedBalance|balanceDelta/, "web's count-up and delta state are gone");
  assert.doesNotMatch(css, /\.coins-balance|--wallet-grad-balance/, "no dead figure styles remain on web");
  /* Both headers still mount the shared pill. */
  assert.match(web, /<CoinPill balance=\{balance\} \/>/);
  assert.match(native, /balance=\{wallet\?\.balance \?\? null\}/);
});

test('both platforms keep two columns and theme-specific surfaces', () => {
  assert.match(css, /grid-template-columns: repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css, /data-theme="light"/);
  assert.match(css, /prefers-color-scheme: light/);
  /* 2026-11-02: the bundle grid is gone with the fixed packs; the unlock
     grid keeps the two flexible columns and the buy section is one full-width
     amount card. */
  assert.match(nativeGrid, /cell: \{ flexBasis: "48%", flexGrow: 1, minWidth: 0/);
  assert.match(native, /amountCard: \{[^}]*borderRadius: 16/);
  assert.doesNotMatch(native, /packageCell/, 'no bundle-cell style survives');
  assert.match(native, /canvas:.*GLASS.tint === "light"/);
  assert.match(native, /@expo\/vector-icons\/Ionicons/);
});
test('the store never restates a price', () => {
  /* Every cost and every package price comes out of lib/coins.ts. The number of
     digits in a Whisper Coin price is a policy the database enforces, so a
     literal in a view file is a price waiting to disagree with the server. */
  /* 2026-11-02: no bundles any more — the store renders the custom amount
     field, priced from the central constants. */
  assert.match(web, /Enter Coin Amount/, 'the web store renders the custom coin amount field');
  assert.match(web, /MIN_COIN_PURCHASE/, 'the web store reads the purchase minimum');
  /* Order-independent on purpose: which cost is listed first in a grid is a
     design decision, and a test that pins the order pins nothing worth pinning.
     Which costs are read at all is the part that must not regress. */
  const UNLOCK_CONSTANTS = ['FREE_MESSAGE_COUNT', 'UNLOCK_CHAT_COST', 'HINT_UNLOCK_COST', 'SEND_IMAGE_COST', 'SEND_VOICE_COST', 'FEED_PHOTO_POST_COST', 'FEED_POST_COST'];
  const webGrid = web.slice(web.indexOf('const unlockRows'));
  for (const name of UNLOCK_CONSTANTS) {
    assert.ok(webGrid.includes(name), `the web grid reads ${name}`);
  }
  /* The rate the packs are priced at is read by both stores' value line — and
     nowhere else in a view file. */
  for (const name of ['NGN_PER_100_COINS', 'USD_PER_100_COINS']) {
    assert.ok(web.includes(name), `the web store reads ${name}`);
    assert.ok(native.includes(name), `the native store reads ${name}`);
  }
  assert.match(native, /Enter Coin Amount/, 'the native store renders the custom coin amount field');
  assert.match(native, /MIN_COIN_PURCHASE/, 'the native store reads the purchase minimum');
  assert.match(native, /<CoinUnlockGrid[\s\S]*title="What coins unlock"/, 'the native store mounts the shared grid');
  assert.match(nativeGrid, /unlockRows\(\)/, 'the native grid builds its rows from the constants');
  const nativeGridBody = nativeLib.slice(nativeLib.indexOf('export function unlockRows'));
  for (const name of UNLOCK_CONSTANTS) {
    assert.ok(nativeGridBody.includes(name), `the native grid reads ${name}`);
  }
  assert.match(nativeGrid, /backgroundColor: walletCard\(\)/, 'the native chips wear the wallet card ink, resolved per palette');
  /* The view files only. `lib/coins.ts` on each client IS the table of prices —
     checking it for prices would be checking that the source of truth agrees
     with itself. */
  for (const [source, name] of [
    [web, 'app/premium/page.tsx'],
    [native, 'whisper-native/app/coins.tsx'],
    [nativeGrid, 'whisper-native/components/coins/CoinUnlockGrid.tsx'],
    [nativeLedger, 'whisper-native/components/coins/CoinHistoryList.tsx'],
  ]) {
    /* Comments are where a price legitimately appears in these files — as the
       sentence explaining what the constant means. Code is not. */
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
    const prices = code.match(/[\u20A6$]\s?\d/g) ?? [];
    assert.deepEqual(prices, [], `${name} must not type a package price by hand`);
    assert.doesNotMatch(code, /coins:\s*\d/, `${name} must not hardcode a pack size`);
  }
  assert.match(web, /localPriceForCoins/, 'the web store prices the amount from the central rate');
  assert.match(native, /localPriceForCoins/, 'the native store prices the amount from the central rate');
  assert.doesNotMatch(web, /COIN_PACKAGES/, 'no fixed bundles remain on web');
  assert.doesNotMatch(native, /COIN_PACKAGES/, 'no fixed bundles remain on native');
});

test('the ledger filters and the empty state exist on both clients', () => {
  assert.match(web, /HISTORY_FILTERS\.map/);
  assert.match(webLib, /export const HISTORY_FILTERS/);
  assert.match(webHistory, /transactionMatchesFilter/);
  assert.match(native, /<CoinFilterTabs active=\{historyFilter\} onChange=\{setHistoryFilter\} \/>/);
  for (const source of [webAll, nativeAll]) {
    for (const label of ['All', 'Received', 'Spent', 'Purchases']) {
      assert.ok(source.includes(label), `${label} is a tab on both clients`);
    }
  }
  /* The native history route exists, is registered on the stack, and reuses the
     row and filter objects instead of re-drawing them. */
  const historyRoute = read('whisper-native/app/coin-history.tsx');
  assert.match(historyRoute, /<CoinHistoryRow/);
  assert.match(historyRoute, /<CoinFilterTabs/);
  assert.match(historyRoute, /<RefreshControl/);
  assert.match(historyRoute, /<CoinHistoryEmpty/);
  assert.match(read('whisper-native/app/_layout.tsx'), /<Stack\.Screen name="coin-history"/);
  assert.match(css, /\.coins-filter-tab\.is-on \{[^}]*var\(--wallet-grad-action\)/);
  assert.match(css, /\.coins-empty /);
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
