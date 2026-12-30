import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * THE COIN PAGE, PORTED FROM THE WEB — AND PINNED THERE.
 *
 * `app/coins/page.tsx` is the source of truth for the wallet. The native
 * store (`app/coins.tsx` plus `components/coins/*`) is a port of it, section by
 * section, and this suite is what keeps the two from drifting: the copy, the
 * order of the sections, and the measured numbers out of `coins.css` are
 * asserted against BOTH clients in the same test, so a change on one side fails
 * here instead of being discovered by a user with a phone.
 *
 * What is deliberately NOT asserted: layout primitives (a CSS grid and a flex
 * wrap are not the same object), CSS-only affordances (hover, focus rings,
 * transitions), and the four exceptions in
 * `docs/engineering-summary-coin-page-port.md`. Those are decisions, and the
 * last test in this file checks that the document still says so.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const read = (relative) => readFile(path.join(repo, relative), "utf8");

async function sources() {
  const [
    webPage,
    webPlans,
    webStatus,
    webLedger,
    webTransfer,
    webReceipt,
    nativeStore,
    nativePlans,
    nativeStatus,
    nativeLedger,
    nativeTransfer,
    nativeReceipt,
    nativePremium,
  ] = await Promise.all([
    read("app/coins/page.tsx"),
    read("components/wallet/CoinMembershipPlans.tsx"),
    read("components/wallet/CoinMembershipStatus.tsx"),
    read("components/wallet/TransactionHistory.tsx"),
    read("components/wallet/TransferCoinsModal.tsx"),
    read("components/wallet/WalletReceiptModal.tsx"),
    read("whisper-native/app/coins.tsx"),
    read("whisper-native/components/coins/CoinMembershipPlans.tsx"),
    read("whisper-native/components/coins/CoinMembershipStatus.tsx"),
    read("whisper-native/components/coins/CoinHistoryList.tsx"),
    read("whisper-native/components/TransferCoinsSheet.tsx"),
    read("whisper-native/components/CoinReceiptSheet.tsx"),
    read("whisper-native/components/coins/CoinPremiumCard.tsx"),
  ]);
  return {
    web: [webPage, webPlans, webStatus, webLedger, webTransfer, webReceipt].join("\n").replaceAll("&apos;", "'"),
    webPage,
    webLedger,
    native: [nativeStore, nativePlans, nativeStatus, nativeLedger, nativeTransfer, nativeReceipt, nativePremium].join("\n"),
    nativeStore,
    nativeLedger,
  };
}

test("the store speaks the web page's copy, word for word", async () => {
  const { web, native } = await sources();

  /* The per-coin rate line ("1 coin = ₦10", "₦ / 100") was retired from BOTH
     clients: the packs already state their price, and a rate per single coin
     invited misreading. Neither store may grow one back. */
  assert.doesNotMatch(web, /1 \$\{COIN_UNIT\.toLowerCase\(\)\} = ₦|₦ \/ 100/);
  assert.doesNotMatch(native, /1 \$\{COIN_UNIT\.toLowerCase\(\)\} = ₦|₦ \/ 100/);

  /* Every entry is a user-visible sentence, not an identifier. If a port has to
     paraphrase a sentence it does not belong in this list — the list is the
     contract, and the reason it is this long is that the two clients are the
     same product. */
  const shared = [
    // Hero rail, address row, section headings.
    "Buy Coins",
    "Send Coins",
    "History",
    "More",
    "Copy Address",
    "Transfer",
    "Current plan",
    "Popular",
    "All features",
    "Fewer features",
    "Keep connecting",
    "Confirm manual purchase",
    "Your membership",
    "This cycle",
    "Verification",
    "Nothing you’ve built gets left behind",
    // Buy section (2026-11-02: one custom amount field instead of a bundle grid).
    "Add Coins",
    "Choose how many coins you'd like to add.",
    "Enter Coin Amount",
    "Total to pay",
    "Continue to Payment",
    "Processing…",
    // More sheet.
    "Refresh balance",
    "Verified badge",
    "Live updates arrive on their own; this one is for when you are impatient.",
    // Ledger.
    "Wallet History",
    "No transactions yet",
    "The other tabs still have it; this one is only empty of this kind.",
    "Top up, send or receive — every one of those writes a row here, and every row opens a receipt.",
    "Show everything",
    "Show more",
    "Show less",
    // Transfer sheet.
    "Transfer Whisper Coins",
    "Send coins straight to another Whispers wallet.",
    "Available balance",
    "Recipient wallet address",
    "Amount",
    "Send max",
    "No transfer fee — the recipient gets the full amount.",
    "Transfers are instant and final.",
    // Receipt.
    "Successful",
    "Failed",
    "Transaction type",
    "Details",
    "New balance",
    "Try again",
    "Done",
    // Premium card. Titles are the state ("Verified" / "In review" /
    // "Verification"); the old essays are retired below.
    "Your Usage",
  ];

  const missing = shared.filter((copy) => !web.includes(copy) || !native.includes(copy));
  assert.deepEqual(
    missing,
    [],
    `copy that drifted between the web store and the native port: ${missing.join(", ")}`
  );
  assert.doesNotMatch(web + native, /Auto-renew only|Renew badge|VERIFICATION_COST/);
  for (const retired of [
    "Membership Plans",
    "days · manual renewal",
    "Connect More. Discover More. Stay Anonymous.",
    "Verified badge is live",
    "Review in progress",
    "Earn your verified badge",
    "Free to apply with eligible Premium or Gold. Separate human approval.",
  ]) {
    assert.ok(!web.includes(retired) && !native.includes(retired), `retired copy still rendered: ${retired}`);
  }
});

test("the sections render in the web page's order", async () => {
  const { webPage, nativeStore } = await sources();

  /* Markers, in the order the page reads top to bottom, with the search anchored
     at the render root so an import or a comment above it cannot satisfy the
     match. On the web the anchors are section class names and modal state;
     natively they are the component boundaries. */
  const webBeats = [
    'aria-label="Premium Wallet"',
    'className="coins-actions"',
    'className="coins-address"',
    'part="hero"',
    "<CoinMembershipPlans",
    'id="coin-packages"',
    'part="details"',
    'className="coins-history-toolbar"',
  ];
  const nativeBeats = [
    'accessibilityLabel="Premium Wallet"',
    "<CoinActionRail",
    "styles.addressCard",
    'part="hero"',
    "<CoinMembershipPlans",
    "styles.buySection",
    'part="details"',
    "styles.historyToolbar",
  ];

  const ordered = (haystack, beats, root) => {
    let cursor = haystack.indexOf(root);
    assert.ok(cursor >= 0, `${root} is missing`);
    return beats.map((beat) => {
      const index = haystack.indexOf(beat, cursor);
      assert.ok(index >= 0, `${beat} is missing after the previous section`);
      cursor = index + beat.length;
      return beat;
    });
  };

  assert.deepEqual(
    ordered(webPage, webBeats, '<div className="coins-shell">'),
    webBeats,
    "the web page's sections are out of order"
  );
  assert.deepEqual(
    ordered(nativeStore, nativeBeats, "<Screen padded"),
    nativeBeats,
    "the native store's sections are out of order"
  );

  /* One beat per beat: a section silently dropped from the port would otherwise
     just shorten a list that still reads in order. */
  assert.equal(nativeBeats.length, webBeats.length, "same number of sections on both clients");

  /* The overlays are not part of the scroll: their mount order has no visual
     meaning, so they are checked for presence, not sequence. */
  for (const overlay of ["<Modal open={moreOpen}", "<VerificationModal", "<TransferCoinsModal", "<WalletReceiptModal"]) {
    assert.ok(webPage.includes(overlay), `${overlay} is on the web page`);
  }
  for (const overlay of ["<Sheet visible={moreOpen}", "<LazyVerificationSheet", "<LazyTransferCoinsSheet", "<LazyCoinReceiptSheet"]) {
    assert.ok(nativeStore.includes(overlay), `${overlay} is on the native store`);
  }
});

test("the measured numbers are the stylesheet's, not a native invention", async () => {
  const css = await read("app/premium/coins.css");
  const { nativeStore, nativeLedger } = await sources();
  const unlock = await read("whisper-native/components/coins/CoinUnlockGrid.tsx");
  const rail = await read("whisper-native/components/coins/CoinActionRail.tsx");
  const premium = await read("whisper-native/components/coins/CoinPremiumCard.tsx");
  const pill = await read("whisper-native/components/coins/CoinPill.tsx");

  /* Each pair is: the web rule that defines the number, then the native line
     that must carry the same number. Kept adjacent so a CSS edit shows up as a
     single failing pair rather than a mystery number in a far-away file. */
  /* 2026-11-02: the bundle grid is replaced by one custom-amount card. The
     pairs below are the web rule and the native line that must carry the same
     number, in the same spirit as the pairs around them. */
  assert.match(css, /\.coins-amount-card \{[^}]*border: 1px solid var\(--wallet-card-line\)/);
  assert.match(nativeStore, /amountCard: \{[^}]*borderColor: cardLine\(\)/);
  assert.match(nativeStore, /amountCard: \{[^}]*backgroundColor: walletCard\(\)/);

  assert.match(css, /\.coins-amount-input \{[^}]*font-size: 20px/);
  assert.match(nativeStore, /amountInput: \{[\s\S]*?fontSize: 20/);
  assert.match(css, /\.coins-amount-unit \{[^}]*right: 14px/);
  assert.match(nativeStore, /amountUnit: \{[^}]*right: 14/);
  assert.match(css, /\.coins-amount-total strong \{[^}]*font-size: 17px/);
  assert.match(nativeStore, /amountTotalValue: \{[^}]*fontSize: 17/);

  assert.match(css, /\.coins-buy-button \{[^}]*min-height: 40px; height: 40px/);
  assert.match(nativeStore, /buyButton: \{[^}]*minHeight: 40/);
  assert.match(css, /\.coins-add-head \{ display: flex; align-items: center; gap: 10px/);
  assert.match(nativeStore, /addHead: \{[^}]*flexDirection: "row"/);
  assert.match(nativeStore, /addTitle: \{[^}]*fontSize: 16/);
  assert.match(css, /\.coins-buy-button \{ display: inline-flex; align-items: center; justify-content: center; gap: 8px/);
  assert.match(nativeStore, /buyRow: \{[^}]*flexDirection: "row"/);

  assert.match(css, /\.coins-header \.coin-pill \{ height: 34px; min-height: 34px; max-width: 148px; gap: 5px; padding: 0 9px/);
  assert.match(pill, /walletPill: \{ minHeight: 34, paddingLeft: 9, paddingRight: 9, gap: 5, maxWidth: 148 \}/);

  assert.match(css, /\.coins-actions \{ display: grid; grid-template-columns: repeat\(4,minmax\(0,1fr\)\); gap: 10px; margin-top: 22px; \}/);
  assert.match(rail, /railWrap: \{ flexDirection: "row", gap: 10, marginTop: 22 \}/);
  assert.match(css, /\.coins-action-well \{[\s\S]*?width: 52px;\s*height: 52px/);
  assert.match(rail, /well: \{[^}]*width: 52,[^}]*height: 52/);
  assert.match(css, /\.coins-action-well svg \{ width: 20px; height: 20px; \}/);
  assert.match(rail, /size=\{width <= 360 \? 18 : 20\}/);

  assert.match(css, /\.coins-unlock-chip \{[^}]*min-height: 152px; padding: 14px/);
  assert.match(unlock, /chip: \{[^}]*minHeight: 152,[^}]*padding: 14/);
  assert.match(css, /\.coins-unlock-icon \{ width: 32px; height: 32px/);
  assert.match(unlock, /well: \{[^}]*width: 32,[^}]*height: 32/);
  assert.match(css, /\.coins-unlock-chip\.is-free \.coins-unlock-cost \{[^}]*background: var\(--wallet-hero-fill\); border-color: var\(--wallet-card-line\)/);
  assert.match(unlock, /costFree: \{ borderColor: cardLine\(\), backgroundColor: heroFill\(\) \}/);

  assert.match(css, /\.coins-history-row \{[^}]*min-height: 58px; padding: 10px 12px/);
  assert.match(nativeLedger, /row: \{[\s\S]*?paddingHorizontal: 12,[\s\S]*?paddingVertical: 10,[\s\S]*?minHeight: 58/);
  assert.match(css, /\.coins-ledger-heading > span \{ font-size: 11px/);
  assert.match(nativeLedger, /headingCount: \{[^}]*fontSize: 11/);
  assert.match(css, /\.coins-filter-tabs \{[^}]*background: var\(--wallet-card\)/);
  assert.match(nativeLedger, /tabs: \{[\s\S]*?backgroundColor: walletCard\(\)/);

  assert.match(css, /\.coins-empty \{[^}]*padding: 28px 20px/);
  assert.match(nativeLedger, /empty: \{[^}]*paddingVertical: 28, paddingHorizontal: 20/);

  /* The premium card is a plain card — no radial bloom, no gradient rim, not a
     glass panel. */
  assert.match(css, /\.coins-premium \{[^}]*background: var\(--wallet-card\); border: 1px solid var\(--wallet-card-line\)/);
  assert.doesNotMatch(css, /\.coins-premium::before/);
  assert.match(premium, /walletCard\(\)/);
  assert.doesNotMatch(premium, /RadialGradient/);
  assert.doesNotMatch(premium, /<GlassCard/, "the premium card is not a glass panel");
});

test("the four platform exceptions are documented, and no others are smuggled in", async () => {
  const { nativeStore } = await sources();
  const doc = await read("docs/engineering-summary-coin-page-port.md");

  /* Each heading in the exception section has to survive; the doc is the only
     place where "the web has it, native does not" is allowed to be true. */
  for (const heading of [
    "BottomNavigation",
    "Grant Coins",
    "Bubble styles",
    "FlyingCoins",
  ]) {
    assert.ok(doc.includes(heading), `the port doc explains the ${heading} exception`);
  }

  /* The dock is a tab layout in this app, not a page component: a root-stack
     route cannot host it without a second navigation system. */
  assert.doesNotMatch(nativeStore, /<BottomNavigation/);

  /* There is no admin surface in the client at all — no `app/admin`, and no
     role helper — so a client-side "Grant Coins" card would either be dead or,
     worse, a client-only gate pretending to be a permission. */
  assert.doesNotMatch(nativeStore, /isAdminEmail/);
  await assert.rejects(read("whisper-native/app/admin/page.tsx"));

  /* One gesture the web page does not have. It is decoration on a successful
     purchase, not a state: the balance still comes from the server and the
     toast still fires, so it cannot make the two clients disagree. */
  assert.match(nativeStore, /<LazyFlyingCoins/);
});

test("the wallet uses the active badge expiry, not a newer application's expiry", async () => {
  const { webPage, nativeStore } = await sources();
  const nativeCard = await read("whisper-native/components/coins/CoinPremiumCard.tsx");
  assert.match(webPage, /verification\?\.verified && isLiveExpiry\(verification\.expires_at\)/);
  assert.match(nativeStore, /verification\?\.verified && isLiveExpiry\(verification\.expires_at\)/);
  assert.match(nativeCard, /status\?\.verified && isLiveExpiry\(status\.expires_at\)/);
});

test("verification applications are free on both web and native", async () => {
  const [webVerification, nativeVerification] = await Promise.all([
    read("lib/verification.ts"),
    read("whisper-native/lib/verification.ts"),
  ]);
  assert.match(webVerification, /export const VERIFICATION_COST = 0;/);
  assert.match(nativeVerification, /export const VERIFICATION_COST = 0;/);
});
