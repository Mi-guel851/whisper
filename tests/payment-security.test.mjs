/**
 * Coin/Paystack security audit regressions — mock gateway, no real money.
 *
 * No Paystack test keys exist in this environment, so every gateway answer
 * here is simulated: signed webhook bodies are HMACed with a throwaway
 * secret exactly as Paystack signs them, and the verify/initialize APIs are
 * stubbed. What is proven:
 *
 *   * the price list is the account profile's, never the request's — the
 *     cheaper NGN list cannot be claimed by a USD-region buyer (and the
 *     reverse claim does not overcharge either), in initialize AND in
 *     legacy metadata;
 *   * exact server amounts per quantity (100 / 101 / 1,500 / 1,000,000
 *     coins on the NGN list; USD list converted at the stubbed rate);
 *   * forged webhook signatures and oversized bodies are refused;
 *   * metadata/reference disagreement about owner or quantity is refused;
 *   * refund.processed claws coins back (partial, then the rest), its
 *     replay debits nothing, and a charge.success redelivered after the
 *     refund does not re-credit;
 *   * double verify credits exactly once; another account's verify is 403;
 *   * test/live key-mode mismatches fail closed;
 *   * the store-policy channel gate: hosted native without a direct
 *     declaration and the Capacitor shell are refused by default, web and
 *     declared-direct native pass; the pure policy module agrees.
 *
 * Run: node tests/payment-security.test.mjs
 */
import assert from "node:assert/strict";
import { register } from "node:module";

register("./payment/hooks.mjs", import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://supabase.test";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
process.env.PAYSTACK_SECRET_KEY = "sk_test_audit";
process.env.PAYSTACK_SWEEP = "off";
delete process.env.WHISPER_EXTERNAL_COIN_PAYMENTS;
delete process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY;
delete process.env.VERCEL_ENV;

const { state, reset, seedUser, seedProfile, seedPurchase } =
  await import("./payment/stubs/supabase.mjs");
const { paystackSignature } = await import("@/lib/paystack/signature");
const { POST: webhookPost } = await import("@/app/api/paystack/webhook/route");
const { POST: verifyPost } = await import("@/app/api/paystack/verify/route");
const { POST: initializePost } = await import("@/app/api/paystack/initialize/route");
const { paystackConfigured, paystackModeProblem } = await import("@/lib/paystack/server");
const { externalCoinPurchaseAllowed } = await import("../shared/coinPurchasePolicy.ts");

const OWNER = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";
const MASKED = "whisper.anonymous.app@gmail.com";
const AUTH = { Authorization: "Bearer token-owner" };

function ok(name, check) {
  assert.ok(check, name);
  console.log(`  ok   ${name}`);
}
function post(handler, body, headers = {}) {
  return handler(new Request("http://localhost/api/paystack", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "Content-Type": "application/json", ...headers },
  }));
}
function signed(event, data) {
  const body = JSON.stringify({ event, data });
  return { body, signature: paystackSignature(body, process.env.PAYSTACK_SECRET_KEY) };
}
const hook = (event, data) => {
  const { body, signature } = signed(event, data);
  return post(webhookPost, body, { "x-paystack-signature": signature });
};
const chargeSuccess = (reference, coins, amount, extra = {}) => ({
  reference, amount, currency: "NGN", status: "success",
  metadata: { coins: String(coins), user_id: OWNER },
  customer: { email: MASKED }, ...extra,
});

/* --------------------------------------------------------------------- */
console.log("1. exact server amounts; the profile owns the price list");
/* --------------------------------------------------------------------- */
reset();
seedUser("token-owner", OWNER, 0);
{
  for (const [coins, kobo] of [[100, 100_000], [101, 101_000], [1500, 1_500_000], [1_000_000, 1_000_000_000]]) {
    const res = await post(initializePost, { coins }, AUTH);
    const body = await res.json();
    ok(`${coins} coins on the NGN list is exactly ${kobo} kobo`,
      res.status === 200 && body.amountKobo === kobo && body.region === "ngn");
  }
  /* NG profile claiming the USD list: still NGN pricing (no overcharge). */
  const claimUsd = await (await post(initializePost, { coins: 1000, region: "usd_via_ngn" }, AUTH)).json();
  ok("an NG profile claiming usd_via_ngn still pays the NGN list", claimUsd.amountKobo === 1_000_000);

  /* US profile claiming the cheaper NGN list: the arbitrage this audit
     closed. $0.01 × 1000 = $10 × stub 1600 = ₦16,000. */
  seedProfile(OWNER, "US");
  const claimNgn = await (await post(initializePost, { coins: 1000, region: "ngn" }, AUTH)).json();
  ok("a US profile claiming ngn cannot take the cheaper list",
    claimNgn.amountKobo === 1_600_000 && claimNgn.region === "usd_via_ngn");
  seedProfile(OWNER, "NG");

  /* Coerced quantities are not quantities (a pure digit string is exact
     and accepted; exponent/partial/boolean/array shapes are not). */
  for (const coins of ["1e3", "1000abc", 1000.5, true, [1000], null]) {
    const res = await post(initializePost, { coins }, AUTH);
    ok(`coins=${JSON.stringify(coins)} is refused`, res.status === 400);
  }
}

/* --------------------------------------------------------------------- */
console.log("2. store-policy channel gate at initialize");
/* --------------------------------------------------------------------- */
{
  const hostedNoDeclaration = await post(initializePost, { coins: 1000, hosted: true }, AUTH);
  ok("hosted native without a direct declaration is refused", hostedNoDeclaration.status === 403);

  const capacitor = await post(initializePost, { coins: 1000 }, { ...AUTH, "User-Agent": "WhisperApp/1.0 Android" });
  ok("the Capacitor shell is refused by default", capacitor.status === 403);

  /* Declared-direct native passes the gate and reaches the gateway stub. */
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (_url, options = {}) => new Response(JSON.stringify({
    status: true,
    data: {
      authorization_url: "https://checkout.paystack.com/audit",
      reference: JSON.parse(options.body).reference,
    },
  }), { status: 200 });
  try {
    const direct = await post(initializePost,
      { coins: 1000, hosted: true, distribution: "direct" }, AUTH);
    const directBody = await direct.json();
    ok("declared-direct native hosted checkout is allowed",
      direct.status === 200 && directBody.authorizationUrl === "https://checkout.paystack.com/audit");
  } finally {
    globalThis.fetch = realFetch;
  }

  /* Operator kill switch for store launch: web only. */
  process.env.WHISPER_EXTERNAL_COIN_PAYMENTS = "web";
  const directCut = await post(initializePost,
    { coins: 1000, hosted: true, distribution: "direct" }, AUTH);
  ok("WHISPER_EXTERNAL_COIN_PAYMENTS=web cuts old native builds server-side",
    directCut.status === 403);
  const webStill = await post(initializePost, { coins: 1000 }, AUTH);
  ok("…while web purchases keep working", webStill.status === 200);
  delete process.env.WHISPER_EXTERNAL_COIN_PAYMENTS;

  ok("policy: web always allowed",
    externalCoinPurchaseAllowed({ surface: "web" }) === true);
  ok("policy: native undeclared defaults to store rules",
    externalCoinPurchaseAllowed({ surface: "native", platform: "android" }) === false);
  ok("policy: direct Android allowed, direct iOS never",
    externalCoinPurchaseAllowed({ surface: "native", platform: "android", distribution: "direct" }) === true
    && externalCoinPurchaseAllowed({ surface: "native", platform: "ios", distribution: "direct" }) === false);
  ok("policy: capacitor only when declared direct",
    externalCoinPurchaseAllowed({ surface: "capacitor" }) === false
    && externalCoinPurchaseAllowed({ surface: "capacitor", distribution: "direct" }) === true);
}

/* --------------------------------------------------------------------- */
console.log("3. webhook signature, body cap, metadata agreement");
/* --------------------------------------------------------------------- */
reset();
seedUser("token-owner", OWNER, 0);
seedProfile(OTHER, "NG");
{
  const forged = signed("charge.success", chargeSuccess("whisper_audit_forged", 1000, 1_000_000));
  const forgedRes = await post(webhookPost, forged.body, { "x-paystack-signature": "0".repeat(128) });
  ok("a forged signature is refused and credits nothing",
    forgedRes.status === 401 && state.wallets.get(OWNER) === 0);

  const big = signed("charge.success", {
    ...chargeSuccess("whisper_audit_big", 1000, 1_000_000),
    padding: "x".repeat(300_000),
  });
  const bigRes = await post(webhookPost, big.body, { "x-paystack-signature": big.signature });
  ok("an oversized webhook body is refused before parsing", bigRes.status === 413);

  /* Legacy reference encodes OTHER + 800; metadata claims OWNER + 800. */
  const crossed = await hook("charge.success", {
    reference: `whisper_${OTHER}_800_1751234567890`,
    amount: 800_000, currency: "NGN", status: "success",
    metadata: { coins: "800", user_id: OWNER },
    customer: { email: MASKED },
  });
  const crossedBody = await crossed.json();
  ok("metadata owner disagreeing with the reference owner is refused",
    crossedBody.credited === false && state.wallets.get(OWNER) === 0 && !state.wallets.get(OTHER));

  /* Metadata quantity disagrees with the reference quantity. */
  const qty = await hook("charge.success", {
    reference: `whisper_${OWNER}_800_1751234567890`,
    amount: 1_000_000, currency: "NGN", status: "success",
    metadata: { coins: "1000", user_id: OWNER },
    customer: { email: MASKED },
  });
  ok("metadata quantity disagreeing with the reference is refused",
    (await qty.json()).credited === false && state.wallets.get(OWNER) === 0);

  /* Legacy metadata region claim: US owner, metadata says ngn, NGN-list
     amount — refused; USD-list amount credits. */
  seedProfile(OWNER, "US");
  const cheap = await hook("charge.success", {
    ...chargeSuccess("whisper_audit_legacy_region", 1000, 1_000_000),
    metadata: { coins: "1000", region: "ngn", user_id: OWNER },
  });
  ok("legacy metadata cannot claim the cheaper list either",
    (await cheap.json()).credited === false && state.wallets.get(OWNER) === 0);
  seedProfile(OWNER, "NG");
}

/* --------------------------------------------------------------------- */
console.log("4. refunds claw back; replays never re-credit");
/* --------------------------------------------------------------------- */
reset();
seedUser("token-owner", OWNER, 0);
{
  seedPurchase({ reference: "whisper_audit_refund", user_id: OWNER, coins: 1000, amount_minor_units: 1_000_000 });
  const paid = await hook("charge.success", chargeSuccess("whisper_audit_refund", 1000, 1_000_000));
  ok("the purchase credits", (await paid.json()).credited === true && state.wallets.get(OWNER) === 1000);

  const partial = await hook("refund.processed", {
    reference: "rf_audit_1", amount: 250_000, currency: "NGN",
    transaction: { reference: "whisper_audit_refund" },
  });
  const partialBody = await partial.json();
  ok("a partial refund claws back its proportional share",
    partial.status === 200 && partialBody.coinsClawed === 250 && state.wallets.get(OWNER) === 750);

  const partialReplay = await hook("refund.processed", {
    reference: "rf_audit_1", amount: 250_000, currency: "NGN",
    transaction: { reference: "whisper_audit_refund" },
  });
  ok("the same refund redelivered debits nothing more",
    (await partialReplay.json()).replay === true && state.wallets.get(OWNER) === 750);

  const rest = await hook("refund.processed", {
    reference: "rf_audit_2", amount: 750_000, currency: "NGN",
    transaction: { reference: "whisper_audit_refund" },
  });
  ok("the remaining refund reverses the purchase fully",
    (await rest.json()).coinsClawed === 750 && state.wallets.get(OWNER) === 0
    && state.purchases.get("whisper_audit_refund").status === "reversed");

  const successReplay = await hook("charge.success", chargeSuccess("whisper_audit_refund", 1000, 1_000_000));
  ok("charge.success redelivered after the refund does not re-credit",
    (await successReplay.json()).credited === false && state.wallets.get(OWNER) === 0);

  /* charge.reversed with no refund event yet: full clawback, once. */
  seedPurchase({ reference: "whisper_audit_reversed", user_id: OWNER, coins: 500, amount_minor_units: 500_000 });
  await hook("charge.success", chargeSuccess("whisper_audit_reversed", 500, 500_000));
  ok("second purchase credits", state.wallets.get(OWNER) === 500);
  const reversed = await hook("charge.reversed", {
    reference: "whisper_audit_reversed", amount: 500_000, currency: "NGN", status: "reversed",
  });
  ok("charge.reversed claws the credited coins back",
    (await reversed.json()).coinsClawed === 500 && state.wallets.get(OWNER) === 0);
  const reversedReplay = await hook("charge.reversed", {
    reference: "whisper_audit_reversed", amount: 500_000, currency: "NGN", status: "reversed",
  });
  ok("charge.reversed replay debits nothing more",
    (await reversedReplay.json()).replay === true && state.wallets.get(OWNER) === 0);
}

/* --------------------------------------------------------------------- */
console.log("5. double verify and wrong-account verify");
/* --------------------------------------------------------------------- */
reset();
seedUser("token-owner", OWNER, 0);
seedUser("token-other", OTHER, 0);
{
  seedPurchase({ reference: "whisper_audit_verify", user_id: OWNER, coins: 1000, amount_minor_units: 1_000_000 });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    status: true, data: chargeSuccess("whisper_audit_verify", 1000, 1_000_000),
  }), { status: 200 });
  try {
    const wrong = await post(verifyPost, { reference: "whisper_audit_verify" },
      { Authorization: "Bearer token-other" });
    ok("another account cannot verify (or claim) this purchase", wrong.status === 403);

    const first = await post(verifyPost, { reference: "whisper_audit_verify" }, AUTH);
    const second = await post(verifyPost, { reference: "whisper_audit_verify" }, AUTH);
    ok("double verify credits exactly once",
      first.status === 200 && second.status === 200 && state.wallets.get(OWNER) === 1000);
  } finally {
    globalThis.fetch = realFetch;
  }
}

/* --------------------------------------------------------------------- */
console.log("6. test/live key mode fails closed");
/* --------------------------------------------------------------------- */
{
  const saved = { ...process.env };
  try {
    process.env.PAYSTACK_SECRET_KEY = "sk_test_audit";
    process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY = "pk_live_audit";
    ok("public/secret mode mismatch is a configuration problem",
      paystackConfigured() === false && /mode does not match/.test(paystackModeProblem() ?? ""));

    process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY = "pk_test_audit";
    process.env.VERCEL_ENV = "production";
    ok("test keys on Vercel production are refused without opt-in",
      paystackConfigured() === false && /test Paystack keys/.test(paystackModeProblem() ?? ""));
    process.env.PAYSTACK_ALLOW_TEST_KEYS = "1";
    ok("…and allowed only with the explicit opt-in", paystackConfigured() === true);
    delete process.env.PAYSTACK_ALLOW_TEST_KEYS;

    process.env.PAYSTACK_SECRET_KEY = "not-a-paystack-key";
    delete process.env.VERCEL_ENV;
    ok("a malformed secret key fails closed", paystackConfigured() === false);
  } finally {
    for (const key of ["PAYSTACK_SECRET_KEY", "NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY", "VERCEL_ENV", "PAYSTACK_ALLOW_TEST_KEYS"]) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

console.log("\nPAYMENT SECURITY (SIMULATED GATEWAY) PASSED");
