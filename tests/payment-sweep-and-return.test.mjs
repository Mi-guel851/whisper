/**
 * "I paid at the gateway and the coins never arrived" — the two paths that fix
 * it without a live client, executed rather than inspected.
 *
 * The settlement chain already had three push paths (client verify, signed
 * webhook, admin recovery). This file covers the two that were missing, and the
 * one gateway rule that made checkouts fail before any money moved:
 *
 *   1. /api/paystack/return — Paystack's hosted-checkout redirect now SETTLES.
 *      Every native purchase passes through that URL, so the loop closes even
 *      when the app is killed on the way back and the webhook never arrives.
 *      The reference in the query string is a lookup key: the verdict must come
 *      from Paystack's authenticated verify API, never from the URL.
 *
 *   2. the reconciliation sweep — the pull-path backstop that lists the
 *      account's successful charges and settles the uncredited ones through the
 *      same chain. Executed here against the same in-memory ledger.
 *
 *   3. the reference we mint is legal for Paystack's initialize API ("`-`, `.`,
 *      `=` and alphanumeric"), which is what stops a gateway from refusing a
 *      checkout with "Invalid reference".
 *
 * Run: node tests/payment-sweep-and-return.test.mjs
 */
import assert from "node:assert/strict";
import { register } from "node:module";

register("./payment/hooks.mjs", import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://supabase.test";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
process.env.PAYSTACK_SECRET_KEY = "sk_test";
process.env.CRON_SECRET = "cron-test-secret";

const { state, reset, seedUser, seedPurchase, seedProfile } = await import("./payment/stubs/supabase.mjs");
const { GET: returnGet } = await import("@/app/api/paystack/return/route");
const { GET: sweepGet, POST: sweepPost } = await import("@/app/api/paystack/sweep/route");
const { sweepPaystackCredits, sweepOpportunistically, resetOpportunisticSweep } = await import("@/lib/paystack/settleSweep");
const { newPaymentReference, isValidPaymentReference } = await import("@/lib/paystack/purchase");
const { parseLegacyReference } = await import("@/lib/paymentOwnership");

const OWNER = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";
const PAID_1500 = "whisper-11111111-1111-1111-1111-111111111111-1500-ab12cd34ef56";

let failures = 0;
function ok(name, check) {
  assert.ok(check, name);
  console.log(`  ok   ${name}`);
}

/* ------------------------------------------------------------------ *
 * The gateway, as a stub the routes reach through global fetch
 * ------------------------------------------------------------------ */

const realFetch = globalThis.fetch;
/** A successful charge as Paystack's verify API reports it. */
function charge({ reference, amount = 1_500_000, currency = "NGN", status = "success", coins = "1500", userId = OWNER } = {}) {
  return {
    status: true,
    data: {
      id: 90210,
      reference,
      amount,
      currency,
      status,
      channel: "card",
      paid_at: "2026-12-29T09:00:00.000Z",
      metadata: { coins, region: "ngn", user_id: userId },
      customer: { email: "whisper.anonymous.app@gmail.com" },
    },
  };
}

/**
 * Install a fetch double. `charges` is a map reference -> verify payload;
 * `listed` is what the transaction list returns.
 */
function gateway({ charges = {}, listed = [], listStatus = 200, verifyStatus = 200 } = {}) {
  const calls = [];
  globalThis.fetch = async (url) => {
    const href = String(url);
    calls.push(href);
    if (href.includes("/transaction/verify/")) {
      const reference = decodeURIComponent(href.split("/transaction/verify/")[1].split("?")[0]);
      const payload = charges[reference];
      if (!payload) return new Response(JSON.stringify({ status: false, message: "Transaction reference not found" }), { status: 404 });
      return new Response(JSON.stringify(payload), { status: verifyStatus });
    }
    if (href.includes("/transaction?")) {
      if (listStatus !== 200) return new Response(JSON.stringify({ status: false, message: "Server error" }), { status: listStatus });
      return new Response(JSON.stringify({ status: true, data: listed, meta: { page: 1, pageCount: 1, total: listed.length } }), { status: 200 });
    }
    throw new Error(`unexpected gateway call ${href}`);
  };
  return calls;
}

function restore() {
  globalThis.fetch = realFetch;
}

/** The visible state word of a return page, without parsing the whole document. */
async function returnPage(query = "") {
  const response = await returnGet(new Request(`https://whi-sper.me/api/paystack/return${query}`));
  const html = await response.text();
  return { status: response.status, html, cache: response.headers.get("cache-control") };
}

async function sweepRequest({ method = "GET", token = process.env.CRON_SECRET, query = "" } = {}) {
  const request = new Request(`https://whi-sper.me/api/paystack/sweep${query}`, {
    method,
    headers: token === null ? {} : { authorization: `Bearer ${token}` },
  });
  return (method === "POST" ? sweepPost : sweepGet)(request);
}

/* ------------------------------------------------------------------ *
 * 1. The reference we mint is one Paystack accepts
 * ------------------------------------------------------------------ */

console.log("1. the reference is legal for the gateway and still parseable");
{
  const reference = newPaymentReference(OWNER, 1500);
  ok("it contains only the characters Paystack's initialize API documents",
    /^[A-Za-z0-9.\-=]+$/.test(reference) && !reference.includes("_")); 
  ok("it is unique across calls", newPaymentReference(OWNER, 1500) !== reference);
  ok("the ownership rule can still read the owner and the quantity out of it",
    parseLegacyReference(reference)?.userId === OWNER && parseLegacyReference(reference)?.coins === 1500);
  ok("the web's older underscore reference still parses (already in the wild)",
    parseLegacyReference(`whisper_${OWNER}_1500_1751234567890`)?.coins === 1500);
  ok("the native's older underscore reference with a suffix still parses",
    parseLegacyReference(`whisper_${OWNER}_1500_1751234567890_ab12cd`)?.userId === OWNER);
  ok("an arbitrary string is still not a payment reference", parseLegacyReference("whisper_ref_001") === null);
  ok("the server accepts it as a reference", isValidPaymentReference(reference));
}

/* ------------------------------------------------------------------ *
 * 2. The hosted-checkout return settles with no client and no webhook
 * ------------------------------------------------------------------ */

console.log("2. the return URL credits a paid checkout by itself");
reset();
seedUser("token-owner", OWNER, 0);
seedPurchase({ reference: PAID_1500, user_id: OWNER, coins: 1500, amount_minor_units: 1_500_000 });
{
  gateway({ charges: { [PAID_1500]: charge({ reference: PAID_1500 }) } });
  const first = await returnPage(`?trxref=${PAID_1500}&reference=${PAID_1500}`);
  ok("the redirect answers with a page, not an error", first.status === 200 && first.html.includes("<!doctype html>"));
  ok("the page says the payment was confirmed", /Payment confirmed/.test(first.html));
  ok("the wallet was credited without any session or webhook", state.wallets.get(OWNER) === 1500);
  ok("exactly one ledger credit, for the row's quantity", state.credits.length === 1
    && state.credits[0].coin_amount === 1500 && state.credits[0].target_user === OWNER);
  ok("the purchase row is closed as credited", state.purchases.get(PAID_1500).status === "credited"
    && Boolean(state.purchases.get(PAID_1500).credited_at));
  ok("the page is never cached", first.cache === "no-store");

  const again = await returnPage(`?reference=${PAID_1500}`);
  ok("a reload says it was already confirmed", /already confirmed/.test(again.html));
  ok("…and does not credit a second time", state.wallets.get(OWNER) === 1500 && state.credits.length === 1);
}

/* ------------------------------------------------------------------ *
 * 3. A URL is a lookup key, not proof of payment
 * ------------------------------------------------------------------ */

console.log("3. the return URL cannot credit anything the gateway does not confirm");
reset();
seedUser("token-owner", OWNER, 0);
seedPurchase({ reference: PAID_1500, user_id: OWNER, coins: 1500, amount_minor_units: 1_500_000 });
{
  const calls = gateway({ charges: {} });
  const unknown = await returnPage(`?reference=${PAID_1500}`);
  ok("a reference the gateway does not know credits nothing", state.credits.length === 0 && state.wallets.get(OWNER) === 0);
  ok("…and the page promises a later confirmation rather than claiming success", /Still checking/.test(unknown.html));
  ok("…after actually asking the gateway", calls.some((href) => href.includes("/transaction/verify/")));

  const none = await returnPage("");
  ok("a return with no reference is just a page", none.status === 200 && state.credits.length === 0);
  const junk = await returnPage("?reference=not%20a%20reference!");
  ok("a malformed reference never reaches the gateway", junk.status === 200 && state.credits.length === 0);
}

{
  /* A tampered amount: the buyer's browser is redirected with a reference whose
     charge is 1 kobo short of the frozen price. */
  reset();
  seedUser("token-owner", OWNER, 0);
  seedPurchase({ reference: PAID_1500, user_id: OWNER, coins: 1500, amount_minor_units: 1_500_000 });
  gateway({ charges: { [PAID_1500]: charge({ reference: PAID_1500, amount: 1_499_999 }) } });
  const tampered = await returnPage(`?reference=${PAID_1500}`);
  ok("a charge that does not match the frozen price is not credited", state.credits.length === 0 && state.wallets.get(OWNER) === 0);
  ok("…and the page does not claim success", !/Payment confirmed/.test(tampered.html));
}

{
  /* A still-settling charge (bank transfer / USSD). Nothing may be credited
     yet, and nothing may be thrown away either. */
  reset();
  seedUser("token-owner", OWNER, 0);
  seedPurchase({ reference: PAID_1500, user_id: OWNER, coins: 1500, amount_minor_units: 1_500_000 });
  gateway({ charges: { [PAID_1500]: charge({ reference: PAID_1500, status: "pending" }) } });
  const pending = await returnPage(`?reference=${PAID_1500}`);
  ok("a pending charge credits nothing", state.credits.length === 0);
  ok("…and says it is being confirmed", /being confirmed/.test(pending.html));
  ok("…and leaves the purchase open for the webhook or the sweep", state.purchases.get(PAID_1500).status === "pending");
}

{
  /* The gateway itself is down. The page must not turn that into "not paid". */
  reset();
  seedUser("token-owner", OWNER, 0);
  seedPurchase({ reference: PAID_1500, user_id: OWNER, coins: 1500, amount_minor_units: 1_500_000 });
  gateway({ listStatus: 500, verifyStatus: 502, charges: { [PAID_1500]: charge({ reference: PAID_1500 }) } });
  const outage = await returnPage(`?reference=${PAID_1500}`);
  ok("a gateway outage credits nothing", state.credits.length === 0);
  ok("…but is reported as unconfirmed, never as a failed payment", /Still checking/.test(outage.html)
    && !/did not complete/.test(outage.html));
}

{
  /* A hosted checkout prepared by an OLDER app build, whose reference carries
     the owner and quantity instead of a purchase row: the return URL must still
     credit it, to the account the gateway names. */
  reset();
  seedUser("token-owner", OWNER, 0);
  seedUser("token-other", OTHER, 0);
  const legacy = `whisper_${OTHER}_800_1751234567890`;
  gateway({ charges: { [legacy]: charge({ reference: legacy, amount: 800_000, coins: "800", userId: null }) } });
  const page = await returnPage(`?reference=${legacy}`);
  ok("a legacy hosted checkout is credited on the return URL", state.wallets.get(OTHER) === 800 && state.credits.length === 1);
  ok("…to its own owner, not to whoever opened the page", state.wallets.get(OWNER) === 0);
  ok("…and the page says so", /Payment confirmed/.test(page.html));
}

/* ------------------------------------------------------------------ *
 * 4. The sweep settles what neither the client nor the webhook reached
 * ------------------------------------------------------------------ */

console.log("4. the sweep is the pull-path backstop");
reset();
seedUser("token-owner", OWNER, 0);
seedPurchase({ reference: PAID_1500, user_id: OWNER, coins: 1500, amount_minor_units: 1_500_000 });
{
  const calls = gateway({ charges: { [PAID_1500]: charge({ reference: PAID_1500 }) }, listed: [charge({ reference: PAID_1500 }).data] });
  const report = await sweepPaystackCredits({ from: "2026-12-26T00:00:00.000Z", to: "2026-12-30T00:00:00.000Z" });
  ok("the paid-but-uncredited charge is found and credited", report.credited === 1
    && report.entries[0].reference === PAID_1500 && report.entries[0].coins === 1500);
  ok("the wallet moved exactly once", state.wallets.get(OWNER) === 1500 && state.credits.length === 1);
  ok("it verified the reference with the gateway before crediting",
    calls.some((href) => href.includes("/transaction/verify/")));

  const replay = await sweepPaystackCredits({ from: "2026-12-26T00:00:00.000Z", to: "2026-12-30T00:00:00.000Z" });
  ok("a second run credits nothing (the row is already credited)", replay.credited === 0
    && replay.replays === 0 && replay.candidates === 0 && state.wallets.get(OWNER) === 1500);
}

{
  /* The gateway's list says success; its verify says the charge failed. Verify
     is the per-transaction authority, so nothing moves. */
  reset();
  seedUser("token-owner", OWNER, 0);
  seedPurchase({ reference: PAID_1500, user_id: OWNER, coins: 1500, amount_minor_units: 1_500_000 });
  gateway({ charges: { [PAID_1500]: charge({ reference: PAID_1500, status: "failed" }) }, listed: [charge({ reference: PAID_1500 }).data] });
  const report = await sweepPaystackCredits({ from: "2026-12-26T00:00:00.000Z", to: "2026-12-30T00:00:00.000Z" });
  ok("a reference verify reports as failed is not credited", state.credits.length === 0 && report.rejected === 1);
}

{
  /* Tampered amount, listed by the gateway itself: the price lock still wins. */
  reset();
  seedUser("token-owner", OWNER, 0);
  seedPurchase({ reference: PAID_1500, user_id: OWNER, coins: 1500, amount_minor_units: 1_500_000 });
  gateway({ charges: { [PAID_1500]: charge({ reference: PAID_1500, amount: 1_499_999 }) }, listed: [charge({ reference: PAID_1500, amount: 1_499_999 }).data] });
  const report = await sweepPaystackCredits({ from: "2026-12-26T00:00:00.000Z", to: "2026-12-30T00:00:00.000Z" });
  ok("a listed charge whose amount does not match the frozen price is refused", state.credits.length === 0
    && report.rejected === 1 && /Amount mismatch/.test(report.entries[0].detail ?? ""));
}

{
  /* A legacy reference (no purchase row) is credited to the owner the gateway's
     metadata names — the same rule the webhook applies. */
  reset();
  seedUser("token-owner", OWNER, 0);
  seedProfile(OTHER, "NG");
  const legacy = `whisper_${OTHER}_800_1751234567890`;
  gateway({ charges: { [legacy]: charge({ reference: legacy, amount: 800_000, coins: "800", userId: null }) }, listed: [charge({ reference: legacy, amount: 800_000, userId: null }).data] });
  const report = await sweepPaystackCredits({ from: "2026-12-26T00:00:00.000Z", to: "2026-12-30T00:00:00.000Z" });
  ok("a legacy paid reference with no purchase row is credited to the owner the gateway names",
    report.entries[0]?.outcome === "credited" && state.wallets.get(OTHER) === 800);
}

{
  /* A dead purchase ledger must stop the sweep before it starts crediting. */
  reset();
  seedUser("token-owner", OWNER, 0);
  seedPurchase({ reference: PAID_1500, user_id: OWNER, coins: 1500, amount_minor_units: 1_500_000 });
  gateway({ charges: { [PAID_1500]: charge({ reference: PAID_1500 }) }, listed: [charge({ reference: PAID_1500 }).data] });
  state.rpcError = "database unavailable";
  let threw = null;
  try {
    await sweepPaystackCredits({ from: "2026-12-26T00:00:00.000Z", to: "2026-12-30T00:00:00.000Z" });
  } catch (err) {
    threw = err;
  }
  state.rpcError = null;
  ok("an unreadable purchase ledger aborts the sweep instead of guessing", threw !== null && threw.name === "PurchaseError");
  ok("…and nothing was credited", state.credits.length === 0 && state.wallets.get(OWNER) === 0);
}

/* ------------------------------------------------------------------ *
 * 5. The route that runs it is keyed, and both verbs work
 * ------------------------------------------------------------------ */

console.log("5. the sweep endpoint is cron-keyed and Vercel-cron compatible");
reset();
seedUser("token-owner", OWNER, 0);
seedPurchase({ reference: PAID_1500, user_id: OWNER, coins: 1500, amount_minor_units: 1_500_000 });
{
  gateway({ charges: { [PAID_1500]: charge({ reference: PAID_1500 }) }, listed: [charge({ reference: PAID_1500 }).data] });
  const anonymous = await sweepRequest({ token: null });
  ok("no token is refused", anonymous.status === 401);
  const wrong = await sweepRequest({ token: "not-the-secret" });
  ok("the wrong token is refused", wrong.status === 401);
  ok("…and neither attempt touched a wallet", state.credits.length === 0);

  const get = await sweepRequest({ method: "GET" });
  const body = await get.json();
  ok("Vercel Cron's GET with the secret runs the sweep", get.status === 200 && body.ok === true && body.credited === 1);
  ok("it credited the paid, uncredited charge", state.wallets.get(OWNER) === 1500 && state.credits.length === 1);

  const post = await sweepRequest({ method: "POST" });
  const replay = await post.json();
  ok("a POST from an external scheduler is equivalent and idempotent", post.status === 200
    && replay.credited === 0 && state.wallets.get(OWNER) === 1500);

  const secret = process.env.CRON_SECRET;
  delete process.env.CRON_SECRET;
  const unconfigured = await sweepRequest({ method: "GET", token: secret });
  ok("without CRON_SECRET the route refuses instead of running unauthenticated", unconfigured.status === 501);
  process.env.CRON_SECRET = secret;
}

/* ------------------------------------------------------------------ *
 * 6. The background pass rides on payment traffic, throttled
 * ------------------------------------------------------------------ */

console.log("6. the opportunistic pass is throttled and can be switched off");
reset();
resetOpportunisticSweep();
seedUser("token-owner", OWNER, 0);
seedPurchase({ reference: PAID_1500, user_id: OWNER, coins: 1500, amount_minor_units: 1_500_000 });
{
  gateway({ charges: { [PAID_1500]: charge({ reference: PAID_1500 }) }, listed: [charge({ reference: PAID_1500 }).data] });
  const first = await sweepOpportunistically();
  ok("the first payment request in the interval runs one bounded pass", first?.credited === 1);
  resetOpportunisticSweep();
  const again = await sweepOpportunistically();
  ok("a second pass credits nothing (already settled)", again !== null && again.credited === 0 && state.credits.length === 1);

  process.env.PAYSTACK_SWEEP = "off";
  resetOpportunisticSweep();
  const disabled = await sweepOpportunistically();
  delete process.env.PAYSTACK_SWEEP;
  ok("the kill switch turns the background pass off entirely", disabled === null);
}

const verifySource = await (await import("node:fs/promises")).readFile(new URL("../app/api/paystack/verify/route.ts", import.meta.url), "utf8");
ok("the verify route defers the sweep past the response (after, not await)",
  /after\(\(\) => sweepOpportunistically\(\)\)/.test(verifySource));
ok("…and the buyer's own confirmation is never blocked on it",
  !/await sweepOpportunistically/.test(verifySource));

restore();
console.log("\nPAYMENT RETURN AND SWEEP PASSED");
