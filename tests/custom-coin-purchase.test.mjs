/**
 * CUSTOM COIN PURCHASING (2026-11-02) — the fixed bundles are gone; the buyer
 * types a whole coin quantity (minimum 100) and the price is derived from
 * the central rate, never from a package table and never trusted from the
 * client.
 *
 * What this file pins, end to end:
 *
 *   1. the input parser and the purchasable range (min / max / whole numbers);
 *   2. the central-rate pricing math on both clients — charge in kobo, base
 *      price, local-currency display — including rounding and the old
 *      bundle prices being exactly the rate (backward compatibility);
 *   3. the server-side amount validation (validateAmount) for arbitrary
 *      quantities, both regions, with the FX-drift band;
 *   4. the settlement chain: a custom-quantity charge credits exactly the
 *      purchased coins, once, through the webhook AND the browser verify;
 *      below-minimum / above-hard-cap / tampered / replayed / forged charges
 *      never credit; legacy sub-minimum references still redeem;
 *   5. the source contract: both stores render the Enter Coin Amount flow,
 *      no COIN_PACKAGES anywhere, and the min/max constants are defined once
 *      per client.
 *
 * Run: node tests/custom-coin-purchase.test.mjs
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFile } from "node:fs/promises";

register("./payment/hooks.mjs", import.meta.url);

process.env.PAYSTACK_WEBHOOK_SECRET = "test-webhook-secret";
process.env.NEXT_PUBLIC_SUPABASE_URL = "http://supabase.test";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
process.env.PAYSTACK_SECRET_KEY = "sk_test";

const coinsLib = await import("@/lib/coins");
const shared = await import("@/lib/paystack/shared");
/* The REAL currency module (the hooks stub `@/lib/currency` for the payment
   routes; this relative import bypasses the stub so the display math below is
   the shipped code). Its internal `./coins` import resolves through the same
   hooks to the same module instance. */
const currency = await import("../lib/currency.ts");

/* The native libs import react-native, so they cannot be executed under Node.
   Parity is pinned instead by extracting each function's source from the
   native file and asserting it is identical to the web one — the web copy is
   the one executed above. */
const nativeCoinsSrc = await readFile(new URL("../whisper-native/lib/coins.ts", import.meta.url), "utf8");
const nativeCurrencySrc = await readFile(new URL("../whisper-native/lib/currency.ts", import.meta.url), "utf8");
const webCoinsSrc = await readFile(new URL("../lib/coins.ts", import.meta.url), "utf8");
const webCurrencySrc = await readFile(new URL("../lib/currency.ts", import.meta.url), "utf8");

/** Extracts `export function <name>(...) { ... }` (balanced to the closing
    brace at column 0) with comments and whitespace normalised. */
function extractFn(src, name) {
  const start = src.indexOf(`export function ${name}(`);
  assert.ok(start >= 0, `native/web source must export ${name}`);
  const end = src.indexOf("\n}\n", start);
  assert.ok(end > start, `${name} body must close`);
  return src
    .slice(start, end + 3)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1")
    .replace(/\s+/g, "");
}
function assertSameFn(name, webSrc, nativeSrc) {
  assert.equal(extractFn(nativeSrc, name), extractFn(webSrc, name), `${name} must be identical on web and native`);
  console.log(`  ok   ${name} is line-for-line identical on web and native`);
}

const { state, reset, seedUser, seedProfile } = await import("./payment/stubs/supabase.mjs");
const { paystackSignature } = await import("@/lib/paystack/signature");
const { POST: webhookPost } = await import("@/app/api/paystack/webhook/route");
const { POST: verifyPost } = await import("@/app/api/paystack/verify/route");

const OWNER = "11111111-1111-1111-1111-111111111111";
const MASKED = "whisper.anonymous.app@gmail.com";

let failures = 0;
function ok(name, check) {
  assert.ok(check, name);
  console.log(`  ok   ${name}`);
}
function section(title) {
  console.log(`\n${title}`);
}

function post(handler, body, headers = {}) {
  const request = new Request("http://localhost/api/paystack", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "Content-Type": "application/json", ...headers },
  });
  return handler(request);
}

function ipnSuccess({ reference, coins, amount, region = "ngn", userId = OWNER, email = MASKED } = {}) {
  const body = JSON.stringify({
    event: "charge.success",
    data: {
      reference,
      amount,
      currency: "NGN",
      status: "success",
      metadata: { coins, region, ...(userId ? { user_id: userId } : {}) },
      customer: { email },
    },
  });
  return { body, signature: paystackSignature(body, process.env.PAYSTACK_SECRET_KEY) };
}

/* --------------------------------------------------------------------- */
section("1. the Enter Coin Amount parser and the purchasable range");
/* --------------------------------------------------------------------- */
{
  const { parseCoinAmountInput, isPurchasableCoinAmount, MIN_COIN_PURCHASE, HARD_CAP_COIN_PURCHASE } = coinsLib;
  assert.equal(MIN_COIN_PURCHASE, 100);
  /* The product rule is a MINIMUM ONLY — no product maximum. The hard cap is
     a technical ceiling (DB guard + provider per-transaction limit). */
  assert.equal(HARD_CAP_COIN_PURCHASE, 1000000);
  assert.ok(!("MAX_COIN_PURCHASE" in coinsLib), "no product maximum constant exists");

  assert.equal(parseCoinAmountInput("1500"), 1500);
  assert.equal(parseCoinAmountInput("1,500"), 1500, "grouping comma is accepted");
  assert.equal(parseCoinAmountInput("1 500"), 1500, "grouping space is accepted");
  assert.equal(parseCoinAmountInput("1000"), 1000);
  assert.equal(parseCoinAmountInput(""), null, "empty field is null, not zero");
  assert.equal(parseCoinAmountInput("   "), null);
  assert.equal(parseCoinAmountInput("abc"), null);
  assert.equal(parseCoinAmountInput("10.5"), null, "decimals are rejected — coins are whole");
  assert.equal(parseCoinAmountInput("-5"), null);
  assert.equal(parseCoinAmountInput("1e3"), null, "exponent notation is rejected");
  assert.equal(parseCoinAmountInput("0x10"), null);
  assert.equal(parseCoinAmountInput("9".repeat(20)), null, "beyond safe-integer range is rejected");

  assert.ok(!isPurchasableCoinAmount(0));
  assert.ok(!isPurchasableCoinAmount(99), "below the 100 minimum");
  assert.ok(isPurchasableCoinAmount(100), "the minimum itself is allowed");
  assert.ok(isPurchasableCoinAmount(1500));
  assert.ok(isPurchasableCoinAmount(999999999), "no product maximum — huge whole quantities are purchasable");
  assert.ok(!isPurchasableCoinAmount(1000.5), "not a whole number");
  assert.ok(!isPurchasableCoinAmount("1500"), "a string is not a quantity");
  assert.ok(!isPurchasableCoinAmount(NaN));
  assert.ok(!isPurchasableCoinAmount(null));
  assert.ok(!isPurchasableCoinAmount(Number.MAX_SAFE_INTEGER + 1), "beyond safe-integer range is rejected");

  /* The native mirror is pinned identical at the source level (the web copy
     above is the one executed). */
  assert.match(nativeCoinsSrc, /export const MIN_COIN_PURCHASE = 100;/);
  assert.match(nativeCoinsSrc, /export const HARD_CAP_COIN_PURCHASE = 1000000;/);
  assert.doesNotMatch(nativeCoinsSrc, /MAX_COIN_PURCHASE/);
  assertSameFn("parseCoinAmountInput", webCoinsSrc, nativeCoinsSrc);
  assertSameFn("isPurchasableCoinAmount", webCoinsSrc, nativeCoinsSrc);
  assertSameFn("basePriceForCoins", webCoinsSrc, nativeCoinsSrc);
  assertSameFn("chargeKoboForCoins", webCoinsSrc, nativeCoinsSrc);
}

/* --------------------------------------------------------------------- */
section("2. central-rate pricing: charge kobo, base price, local display");
/* --------------------------------------------------------------------- */
{
  const { basePriceForCoins, chargeKoboForCoins, NGN_PER_100_COINS, USD_PER_100_COINS } = coinsLib;

  assert.deepEqual(basePriceForCoins(1500, true), { amount: 15000, currency: "NGN" });
  assert.deepEqual(basePriceForCoins(1500, false), { amount: 15, currency: "USD" });

  /* NGN region: exact — ₦10 per coin, so 1,500 coins = 1,500,000 kobo. */
  assert.equal(chargeKoboForCoins(1500, "ngn", 1600), 1500000);
  assert.equal(chargeKoboForCoins(1000, "ngn", 1600), 1000000);
  /* The old bundle prices were exactly this rate — nothing changes for them. */
  for (const [coins, kobo] of [[100, 100000], [300, 300000], [500, 500000], [1000, 1000000]]) {
    assert.equal(chargeKoboForCoins(coins, "ngn", 1550), kobo, `legacy ${coins}-coin price = the rate`);
  }

  /* USD region: $ price converted at the given NGN/USD rate, whole kobo. */
  assert.equal(chargeKoboForCoins(1500, "usd_via_ngn", 1600), 2400000); // $15 × 1600
  assert.equal(chargeKoboForCoins(1000, "usd_via_ngn", 1600), 1600000); // $10 × 1600
  /* Rounding lands on whole kobo and matches the formula exactly. */
  const odd = chargeKoboForCoins(1001, "usd_via_ngn", 1550.55);
  assert.equal(odd, Math.round(basePriceForCoins(1001, false).amount * 1550.55 * 100));
  assert.ok(Number.isSafeInteger(odd) && odd > 0);

  /* Native mirrors the math exactly — same source, already pinned above. */
  assert.equal(chargeKoboForCoins(1500, "ngn", 1600), 1500000);

  /* Local-currency display: symbol + formatting, conversion via live rates. */
  const { COUNTRY_CURRENCY, localPriceForCoins, convertForDisplay, formatLocalAmount } = currency;
  const NG = COUNTRY_CURRENCY.NG, US = COUNTRY_CURRENCY.US, GB = COUNTRY_CURRENCY.GB;
  assert.equal(localPriceForCoins(1500, NG, { NGN: 1600 }), formatLocalAmount(15000, "₦"));
  assert.equal(localPriceForCoins(1500, NG, { NGN: 1600 }), "₦15,000");
  assert.equal(localPriceForCoins(1500, US, { USD: 1, NGN: 1600 }), "$15", "USD region shows the base USD price");
  assert.equal(localPriceForCoins(1555, GB, { USD: 1, GBP: 0.8 }), "£12.44", "converted with symbol and 2dp");
  assert.equal(localPriceForCoins(1500, GB, { USD: 1, GBP: 0.8 }), "£12", "whole amounts format without decimals");
  /* A local currency with no rate falls back to the base currency 1:1 —
     never an invented rate. */
  const exotic = { name: "Nowhere", currency: "XXX", symbol: "X", ngnRegion: false };
  assert.equal(localPriceForCoins(1500, exotic, {}), "X15");
  assert.equal(convertForDisplay(15000, "NGN", "XXX", {}), 15000, "an unknown target currency falls back to 1:1 with the source — never an invented rate");
  /* Native mirror agrees — same source as the executed web copy. */
  assertSameFn("localPriceForCoins", webCurrencySrc, nativeCurrencySrc);
  console.log("  ok   local display price: symbol, formatting, fallback — web and native agree");
}

/* --------------------------------------------------------------------- */
section("3. server-side amount validation for arbitrary quantities");
/* --------------------------------------------------------------------- */
{
  const { validateAmount, claimedCoins } = shared;

  /* NGN region is exact: expected kobo = coins × ₦10 × 100. */
  assert.ok(await validateAmount("ngn", 1500, 1500000, 1600));
  assert.ok(!(await validateAmount("ngn", 1500, 1499999, 1600)), "one kobo short is refused");
  assert.ok(!(await validateAmount("ngn", 1500, 1500001, 1600)), "one kobo over is refused");
  assert.ok(!(await validateAmount("ngn", 0, 0, 1600)), "zero quantity refused");
  assert.ok(!(await validateAmount("ngn", 1500.5, 1500000, 1600)), "fractional quantity refused");
  assert.ok(!(await validateAmount("ngn", 1500, -1, 1600)));

  /* USD region: expected = $quant × rate, with a 5% drift band. */
  assert.ok(await validateAmount("usd_via_ngn", 1500, 2400000, 1600), "exact conversion accepted");
  assert.ok(await validateAmount("usd_via_ngn", 1500, 2280000, 1600), "-5% edge accepted");
  assert.ok(await validateAmount("usd_via_ngn", 1500, 2520000, 1600), "+5% edge accepted");
  assert.ok(!(await validateAmount("usd_via_ngn", 1500, 2279999, 1600)), "below the band refused");
  assert.ok(!(await validateAmount("usd_via_ngn", 1500, 2520001, 1600)), "above the band refused");
  /* No rate passed: the live-rate lookup runs (stubbed to NGN 1600 here). */
  assert.ok(await validateAmount("usd_via_ngn", 1000, 1600000));

  /* Metadata claim parsing: whole positive integers only. */
  assert.equal(claimedCoins({ coins: "1500" }), 1500);
  assert.equal(claimedCoins({ coins: 1500 }), 1500);
  assert.equal(claimedCoins({ coins: "1500.5" }), null);
  assert.equal(claimedCoins({ coins: "-3" }), null);
  assert.equal(claimedCoins({}), null);
  assert.equal(claimedCoins(null), null);
  console.log("  ok   validateAmount derives the expected charge from the central rate");
}

/* --------------------------------------------------------------------- */
section("4. settlement: custom quantities credit exactly once, fraud does not");
/* --------------------------------------------------------------------- */

reset();
seedUser("token-owner", OWNER, 5);
{
  /* A 100-coin purchase — the product minimum — at ₦10/coin: ₦1,000, which
     Paystack records as 100,000 kobo. */
  const good = ipnSuccess({ reference: "whisper_custom_001", coins: "100", amount: 100000 });
  const r1 = await post(webhookPost, good.body, { "x-paystack-signature": good.signature });
  const d1 = await r1.json();
  ok("a 100-coin purchase credits the exact quantity", r1.status === 200 && d1.credited === true
    && state.wallets.get(OWNER) === 105 && state.credits[0].coin_amount === 100);

  /* Replay: same event again — no second credit. */
  await post(webhookPost, good.body, { "x-paystack-signature": good.signature });
  ok("a replayed webhook does not credit twice", state.wallets.get(OWNER) === 105 && state.credits.length === 1);

  /* A charge ALREADY PAID below today's minimum keeps redeeming. The minimum
     is a checkout rule; refusing money the buyer has handed over is the exact
     failure this system exists to end. 50 sits under the 100 floor. */
  const small = ipnSuccess({ reference: "whisper_custom_002", coins: "50", amount: 50000 });
  const r2 = await post(webhookPost, small.body, { "x-paystack-signature": small.signature });
  const d2 = await r2.json();
  ok("a charge already paid below the current minimum still credits", r2.status === 200 && d2.credited === true
    && state.wallets.get(OWNER) === 155 && state.credits[1].coin_amount === 50);

  /* Above the HARD CAP (technical ceiling, not a product maximum): one
     payment cannot settle more than HARD_CAP coins, so the charge is
     refused before the ledger. */
  const huge = ipnSuccess({ reference: "whisper_custom_003", coins: "1000001", amount: 1000001000 });
  const r3 = await post(webhookPost, huge.body, { "x-paystack-signature": huge.signature });
  const d3 = await r3.json();
  ok("an above-hard-cap charge is never credited", d3.credited === false && state.credits.length === 2);

  /* Large but within the hard cap — no product maximum: 500,000 coins. */
  const large = ipnSuccess({ reference: "whisper_custom_003b", coins: "500000", amount: 500000000 });
  const r3b = await post(webhookPost, large.body, { "x-paystack-signature": large.signature });
  const d3b = await r3b.json();
  ok("a large custom quantity (no product maximum) credits", d3b.credited === true
    && state.wallets.get(OWNER) === 500155 && state.credits[2].coin_amount === 500000);

  /* Tampered amount for the claimed quantity. */
  const tampered = ipnSuccess({ reference: "whisper_custom_004", coins: "1500", amount: 1499999 });
  const r4 = await post(webhookPost, tampered.body, { "x-paystack-signature": tampered.signature });
  const d4 = await r4.json();
  ok("a tampered amount is refused", d4.credited === false && state.wallets.get(OWNER) === 500155);

  /* Fractional coin claim. */
  const frac = ipnSuccess({ reference: "whisper_custom_005", coins: "1500.5", amount: 1500000 });
  const r5 = await post(webhookPost, frac.body, { "x-paystack-signature": frac.signature });
  const d5 = await r5.json();
  ok("a fractional coin claim is refused", d5.credited === false && state.credits.length === 3);

  /* USD-region custom quantity inside the drift band (stub rate 1600). The
     list is the owner's US profile; metadata.region no longer decides. */
  seedProfile(OWNER, "US");
  const usd = ipnSuccess({ reference: "whisper_custom_006", coins: "2500", amount: 4000000, region: "usd_via_ngn" });
  const r6 = await post(webhookPost, usd.body, { "x-paystack-signature": usd.signature });
  const d6 = await r6.json();
  ok("a foreign custom-quantity charge inside the band credits", d6.credited === true
    && state.wallets.get(OWNER) === 502655 && state.credits[3].coin_amount === 2500);

  /* …and outside the band. */
  const usdOut = ipnSuccess({ reference: "whisper_custom_007", coins: "2500", amount: 4400000, region: "usd_via_ngn" });
  const r7 = await post(webhookPost, usdOut.body, { "x-paystack-signature": usdOut.signature });
  const d7 = await r7.json();
  ok("a foreign charge outside the 5% band is refused", d7.credited === false && state.wallets.get(OWNER) === 502655);

  seedProfile(OWNER, "NG");
  /* Legacy reference-encoded purchase (no metadata user_id): a sub-minimum
     amount that was already paid keeps redeeming — purchased entitlements
     are preserved across the new minimum. */
  const legacy = ipnSuccess({
    reference: `whisper_${OWNER}_50_1700000000000`,
    coins: "50",
    amount: 50000,
    userId: null,
  });
  const r8 = await post(webhookPost, legacy.body, { "x-paystack-signature": legacy.signature });
  const d8 = await r8.json();
  ok("a legacy sub-minimum payment still redeems", d8.credited === true && state.wallets.get(OWNER) === 502705);
}

/* The browser verify path, same rules. */
reset();
seedUser("token-owner", OWNER, 0);
{
  let paystackReply = null;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(paystackReply), { status: 200 });
  try {
    const auth = { Authorization: "Bearer token-owner" };

    paystackReply = { status: "success", data: { reference: "whisper_custom_v1", amount: 100000, currency: "NGN", status: "success", metadata: { coins: "100", region: "ngn", user_id: OWNER }, customer: { email: MASKED } } };
    const r1 = await post(verifyPost, { reference: "whisper_custom_v1" }, auth);
    const d1 = await r1.json();
    ok("verify accepts and credits a 100-coin purchase", r1.status === 200 && d1.success === true && d1.coins === 100 && state.wallets.get(OWNER) === 100);

    /* The same payment arriving via webhook afterwards: no double credit. */
    const ipn = ipnSuccess({ reference: "whisper_custom_v1", coins: "100", amount: 100000 });
    await post(webhookPost, ipn.body, { "x-paystack-signature": ipn.signature });
    ok("verify + webhook racing one payment credit exactly once", state.wallets.get(OWNER) === 100 && state.credits.length === 1);

    /* A charge in a currency this merchant account does not settle. */
    paystackReply = { status: "success", data: { reference: "whisper_custom_v2", amount: 99000, currency: "USD", status: "success", metadata: { coins: "99", region: "ngn", user_id: OWNER }, customer: { email: MASKED } } };
    const r2 = await post(verifyPost, { reference: "whisper_custom_v2" }, auth);
    ok("a non-NGN charge is refused on the verify path", r2.status === 400 && state.wallets.get(OWNER) === 100 && state.credits.length === 1);

    /* Tampered amount through verify. */
    paystackReply = { status: "success", data: { reference: "whisper_custom_v3", amount: 100, currency: "NGN", status: "success", metadata: { coins: "2500", region: "ngn", user_id: OWNER }, customer: { email: MASKED } } };
    const r3 = await post(verifyPost, { reference: "whisper_custom_v3" }, auth);
    ok("a manipulated amount is refused (never client-trusted)", r3.status === 400 && state.credits.length === 1);
  } finally {
    globalThis.fetch = realFetch;
  }
}

/* --------------------------------------------------------------------- */
section("5. the source contract: both stores sell the amount field, no bundles");
/* --------------------------------------------------------------------- */
{
  const webPage = await readFile(new URL("../app/coins/page.tsx", import.meta.url), "utf8");
  const webCss = await readFile(new URL("../app/premium/coins.css", import.meta.url), "utf8");
  const nativeScreen = await readFile(new URL("../whisper-native/app/coins.tsx", import.meta.url), "utf8");
  const webLib = await readFile(new URL("../lib/coins.ts", import.meta.url), "utf8");
  const nativeLib = await readFile(new URL("../whisper-native/lib/coins.ts", import.meta.url), "utf8");
  const sharedSrc = await readFile(new URL("../lib/paystack/shared.ts", import.meta.url), "utf8");
  const creditSrc = await readFile(new URL("../app/api/paystack/credit.ts", import.meta.url), "utf8");
  const nativePaystack = await readFile(new URL("../whisper-native/lib/paystack.ts", import.meta.url), "utf8");

  for (const [name, src, paySrc] of [["web", webPage, webPage], ["native", nativeScreen, nativePaystack]]) {
    ok(`${name} store renders the Enter Coin Amount flow`,
      src.includes("Enter Coin Amount") && src.includes("Total to pay") && src.includes("Continue to Payment"));
    ok(`${name} store reads the central constants, not a package table`,
      !/COIN_PACKAGES/.test(src) && src.includes("MIN_COIN_PURCHASE") && src.includes("parseCoinAmountInput"));
    ok(`${name} store derives the local price from the lib and never prices the charge itself`,
      src.includes("localPriceForCoins")
        && (name === "web"
          ? src.includes('fetch("/api/paystack/initialize"')
          : paySrc.includes("chargeKoboForCoins")));
    ok(`${name} store omits verbose Paystack charging clutter`,
      !src.includes("Via Paystack")
      && !src.includes("Charged securely via Paystack")
      && !/charged as \$\{chargeNairaText\} NGN/.test(src));
    /* No hardcoded pack size in view code (comments stripped). */
    const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
    assert.doesNotMatch(code, /coins:\s*\d/, `${name} must not hardcode a coin quantity`);
  }

  ok("no fixed bundles remain anywhere in the purchasing code",
    !/COIN_PACKAGES/.test(webLib) && !/COIN_PACKAGES/.test(nativeLib) && !/COIN_PACKAGES/.test(nativePaystack)
    && !/COIN_PACKAGES/.test(sharedSrc) && !/coins-packages|coins-package\b/.test(webCss));
  ok("the minimum is defined once per client and the two agree; no product maximum exists",
    (webLib.match(/MIN_COIN_PURCHASE = 100/g) || []).length === 1
    && (nativeLib.match(/MIN_COIN_PURCHASE = 100/g) || []).length === 1
    && !/MAX_COIN_PURCHASE/.test(webLib) && !/MAX_COIN_PURCHASE/.test(nativeLib)
    && !/MAX_COIN_PURCHASE/.test(webPage) && !/MAX_COIN_PURCHASE/.test(nativeScreen)
    && (webLib.match(/HARD_CAP_COIN_PURCHASE = 1000000/g) || []).length === 1
    && (nativeLib.match(/HARD_CAP_COIN_PURCHASE = 1000000/g) || []).length === 1);
  ok("the server validates the amount from the central rate, not a package list",
    sharedSrc.includes("basePriceForCoins") && !/COIN_PACKAGES/.test(sharedSrc));
  ok("the minimum is enforced when a purchase is OPENED, and the hard cap when it settles",
    (await readFile(new URL("../app/api/paystack/initialize/route.ts", import.meta.url), "utf8")).includes("createCoinPurchase")
    && (await readFile(new URL("../lib/paystack/purchase.ts", import.meta.url), "utf8")).includes("isPurchasableCoinAmount")
    && creditSrc.includes("HARD_CAP_COIN_PURCHASE"));
  ok("the web store's price and the server's charge use the same function family",
    webPage.includes("localPriceForCoins") && sharedSrc.includes("basePriceForCoins")
    && (await readFile(new URL("../lib/paystack/purchase.ts", import.meta.url), "utf8")).includes("chargeKoboForCoins"));
  ok("an over-cap amount is invalid in the UI, not just rejected at checkout",
    /coinAmountValid = isPurchasableCoinAmount\(coinAmount\) && coinAmount <= HARD_CAP_COIN_PURCHASE/.test(webPage)
    && /coinAmountValid = isPurchasableCoinAmount\(coinAmount\) && coinAmount <= HARD_CAP_COIN_PURCHASE/.test(nativeScreen)
    && webPage.includes("A single payment can settle at most")
    && nativeScreen.includes("A single payment can settle at most"));
  ok("web CSS owns the amount card, and the old package grid is gone",
    /\.coins-amount-card \{/.test(webCss) && /\.coins-amount-input \{/.test(webCss) && !/\.coins-package/.test(webCss));
}

console.log("\nCUSTOM COIN PURCHASE PASSED");
