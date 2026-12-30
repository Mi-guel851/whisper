import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const web = read('app/coins/page.tsx');
const webPlans = read('components/wallet/CoinMembershipPlans.tsx');
const webStatus = read('components/wallet/CoinMembershipStatus.tsx');
const css = read('app/premium/coins.css');
const membershipCss = read('app/premium/membership.css');
const native = read('whisper-native/app/coins.tsx');
const nativePlans = read('whisper-native/components/coins/CoinMembershipPlans.tsx');
const nativeStatus = read('whisper-native/components/coins/CoinMembershipStatus.tsx');
/* The native client factors the ledger and membership modules into shared components —
   `components/coins/*` — and `lib/coins.ts` (the constants both clients mirror). */
const nativeGrid = read('whisper-native/components/coins/CoinUnlockGrid.tsx');
const nativeLedger = read('whisper-native/components/coins/CoinHistoryList.tsx');
const nativeLib = read('whisper-native/lib/coins.ts');
const nativeAll = [native, nativePlans, nativeStatus, nativeLedger, nativeLib].join('\n');
/* …and the web side splits the same way: the tabs' labels and the bucket mapping
   live in `lib/wallet.ts`, the rows in `components/wallet/TransactionHistory.tsx`. */
const webLib = read('lib/wallet.ts');
const webHistory = read('components/wallet/TransactionHistory.tsx');
const webAll = [web, webPlans, webStatus, webLib, webHistory].join('\n');
test('the fintech wallet hierarchy matches on web and native', () => {
  /* Same reading order on both clients, with What coins unlock replaced by
     Membership Plans and Chat bubble styles replaced by Your membership. */
  const webOrder = [
    'Premium Wallet',
    'Buy Coins',
    'Wallet Address',
    '<CoinMembershipStatus',
    '<CoinMembershipPlans',
    'Add Coins',
    'wallet-history',
  ];
  const nativeOrder = [
    'Premium Wallet',
    'Buy Coins',
    'Wallet Address',
    '<CoinMembershipStatus',
    '<CoinMembershipPlans',
    'Add Coins',
    'historySection',
  ];
  for (const [source, anchor, labels] of [
    [web, '<header className="coins-header"', webOrder],
    [native, 'accessibilityLabel="Whisper Coins"', nativeOrder],
  ]) {
    const render = source.slice(source.indexOf(anchor));
    let previous = -1;
    for (const label of labels) {
      const next = render.indexOf(label, previous + 1);
      assert.ok(next > previous, `${label} follows the reference hierarchy`);
      previous = next;
    }
  }
  assert.doesNotMatch(web, /What coins unlock|<BubbleStylePicker/);
  assert.doesNotMatch(native, /CoinUnlockGrid|<BubbleStyleShelf/);
  assert.match(read('app/premium/page.tsx'), /export \{ default \} from "\.\.\/coins\/page"/);
  assert.match(read('whisper-native/app/premium.tsx'), /export \{ default \} from "\.\/coins"/);
});
test('the wallet header stays the fintech balance pill, not a title or sparkle', () => {
  assert.match(web, /<h1 className="sr-only">Whisper Coins<\/h1>/);
  assert.doesNotMatch(web, /coins-spark|Coins & Membership/);
  assert.doesNotMatch(css, /\.coins-header h1 \{[^}]*text-align:\s*center/);
  assert.match(css, /\.coins-header-actions \{[^}]*margin-left: auto/);
  assert.match(native, /accessibilityLabel="Whisper Coins"/);
  assert.doesNotMatch(native, /headerTitle|sparkles/);
  assert.match(nativeStatus, /This cycle/);
  assert.match(nativeStatus, /Your Usage/);
  assert.match(webStatus, /This cycle/);
  assert.match(webStatus, /Your Usage/);
  assert.match(webStatus, /coins-usage-head[\s\S]*coins-usage-mark[\s\S]*<h2>Your Usage<\/h2>/);
  assert.match(webStatus, /coins-usage-foot[\s\S]*<RefreshCw[\s\S]*<span>/);
  assert.match(css, /\.coins-usage-foot \{[^}]*display:\s*flex/);
  assert.match(css, /\.coins-usage-foot svg \{[^}]*flex:\s*0 0 14px/);
  assert.match(nativeStatus, /usageHead[\s\S]*usageMark[\s\S]*Your Usage/);
  assert.match(nativeStatus, /usageFoot[\s\S]*refresh-outline[\s\S]*usageFootText/);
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
  assert.doesNotMatch(css, /data-theme="light"|prefers-color-scheme: light/, "two dark themes only");
  /* 2026-11-02: the bundle grid is gone with the fixed packs; the unlock
     grid keeps the two flexible columns and the buy section is one full-width
     amount card. */
  assert.match(nativeGrid, /cell: \{ flexBasis: "48%", flexGrow: 1, minWidth: 0/);
  assert.match(native, /amountCard: \{[^}]*borderRadius: 16/);
  assert.doesNotMatch(native, /packageCell/, 'no bundle-cell style survives');
  assert.match(native, /canvas: \{ backgroundColor: walletBg\(\)/);
  assert.match(native, /@expo\/vector-icons\/Ionicons/);
});
test('the store never restates a price', () => {
  /* Every cost and every package price comes out of lib/coins.ts or shared/membership.ts. */
  assert.match(web, /Enter Coin Amount/, 'the web store renders the custom coin amount field');
  assert.match(web, /MIN_COIN_PURCHASE/, 'the web store reads the purchase minimum');
  for (const name of ['NGN_PER_100_COINS', 'USD_PER_100_COINS']) {
    assert.ok(web.includes(name), `the web store reads ${name}`);
    assert.ok(native.includes(name), `the native store reads ${name}`);
  }
  assert.match(native, /Enter Coin Amount/, 'the native store renders the custom coin amount field');
  assert.match(native, /MIN_COIN_PURCHASE/, 'the native store reads the purchase minimum');
  assert.match(webPlans, /MEMBERSHIP_POLICY/, 'web membership plans read shared policy');
  assert.match(nativePlans, /MEMBERSHIP_POLICY/, 'native membership plans read shared policy');

  /* Guard against the feature-icon overflow/alignment regression. */
  assert.match(css, /\.coins-plan-feature-icon\s*\{[^}]*width:\s*32px;[^}]*height:\s*32px;[^}]*display:\s*inline-flex;[^}]*align-items:\s*center;[^}]*justify-content:\s*center;[^}]*overflow:\s*hidden;/s);
  assert.doesNotMatch(membershipCss, /\.membership-benefits li>span\{/);
  assert.match(membershipCss, /\.membership-benefits li>\.benefit-label\{/);

  for (const [source, name] of [
    [web, 'app/coins/page.tsx'],
    [webPlans, 'components/wallet/CoinMembershipPlans.tsx'],
    [webStatus, 'components/wallet/CoinMembershipStatus.tsx'],
    [native, 'whisper-native/app/coins.tsx'],
    [nativePlans, 'whisper-native/components/coins/CoinMembershipPlans.tsx'],
    [nativeStatus, 'whisper-native/components/coins/CoinMembershipStatus.tsx'],
    [nativeLedger, 'whisper-native/components/coins/CoinHistoryList.tsx'],
  ]) {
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
  /* The native store reuses the same row/filter objects instead of re-drawing
     them (history is presented inline with the wallet). */
  assert.match(native, /<CoinHistoryRow/);
  assert.match(native, /<CoinFilterTabs/);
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

test('sending coins has exactly one button on each client — the rail slot, not the More sheet', () => {
  /* One action, one control. The "More" sheet used to repeat "Send Coins" under
     the rail's own Send slot, which read as two different features doing the
     same thing (and the sheet's copy — "Transfer" — named it a third). */
  const webMore = web.slice(web.indexOf('className="coins-more"'), web.indexOf("</Modal>", web.indexOf('className="coins-more"')));
  assert.ok(webMore.length > 0, "the web More sheet is still rendered");
  assert.doesNotMatch(webMore, /setTransferOpen/, "the web More sheet must not open the transfer dialog");
  assert.doesNotMatch(webMore, /Send Coins/, "the web More sheet must not repeat the Send row");

  const nativeMore = native.slice(native.indexOf("visible={moreOpen}"), native.indexOf("</Sheet>", native.indexOf("visible={moreOpen}")));
  assert.ok(nativeMore.length > 0, "the native Wallet sheet is still rendered");
  assert.doesNotMatch(nativeMore, /Send Coins/, "the native Wallet sheet must not repeat the Send row");
  assert.doesNotMatch(nativeMore, /setTransferOpen/, "the native Wallet sheet must not open the transfer sheet");

  /* The address strip is the other place it used to hide: a paper-plane
     "Transfer" button beside Copy, a third control for the same action. */
  const webAddress = web.slice(web.indexOf('className="coins-address"'), web.indexOf("</section>", web.indexOf('className="coins-address"')));
  assert.ok(webAddress.length > 0, "the web address strip is still rendered");
  assert.doesNotMatch(webAddress, /setTransferOpen/, "the web address strip must not open the transfer dialog");
  assert.match(webAddress, /copyAddress\(\)/, "the address strip still copies");

  const nativeAddressStart = native.indexOf("styles.addressCard");
  const nativeAddress = native.slice(nativeAddressStart, native.indexOf("<CoinMembershipStatus", nativeAddressStart));
  assert.ok(nativeAddress.length > 0, "the native address strip is still rendered");
  assert.doesNotMatch(nativeAddress, /setTransferOpen/, "the native address strip must not open the transfer sheet");
  assert.match(nativeAddress, /copyAddress\(\)/, "the address strip still copies");

  /* Neither client names a control "Transfer" outside the flows themselves. */
  assert.doesNotMatch(web, /aria-label="Transfer"/);
  assert.doesNotMatch(native, /accessibilityLabel="Transfer"/);

  /* And the one that stays is the rail slot, on both clients. */
  assert.match(web, /<span className="coins-action-label">Send Coins<\/span>/);
  assert.match(native, /label: "Send Coins"/);
});
