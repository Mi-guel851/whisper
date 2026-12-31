/**
 * PAYSTACK PRODUCTION RECOVERY — server-created purchases, the webhook, the
 * fallback verifier, and the admin reconciliation path, executed end to end.
 *
 * The production failure this file exists for: buyers paid real money, Paystack
 * recorded the charges as successful, and Whisper credited nothing. Two causes,
 * both covered here:
 *
 *   1. The webhook was never configured, so the only credit path was a browser
 *      callback that had to still be alive. A payment made in an app that was
 *      closed on the success screen was a payment Whisper never heard about.
 *   2. Nothing on Whisper's side recorded a purchase before the checkout
 *      opened, so a paid-but-uncredited charge had no owner, no quantity and
 *      no price to settle against — and no way to reconcile.
 *
 * What is exercised:
 *
 *   1. /api/paystack/initialize — the client asks for a quantity, the server
 *      prices it, writes the record and returns the reference + amount.
 *   2. /api/paystack/webhook — signature-verified, settles against that
 *      record, idempotent, retryable on transient failure, closes failed
 *      charges.
 *   3. /api/paystack/verify — the same settlement, bound to the session's user
 *      before Paystack is even called.
 *   4. Reconciliation classification — credited / legacy-credited / recoverable
 *      / ambiguous, and the guarantee that reading the report credits nothing.
 *   5. Admin recovery — explicit approval only, one named reference at a time,
 *      audited, and still exactly-once.
 *
 * Run: node tests/payment-recovery.test.mjs
 */
import assert from "node:assert/strict";
import { register } from "node:module";

register("./payment/hooks.mjs", import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://supabase.test";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
process.env.PAYSTACK_SECRET_KEY = "sk_test";
process.env.ADMIN_GRANT_PIN = "test-admin-pin";
process.env.ADMIN_EMAILS = "admin@whisper.test";

const { state, reset, seedUser, seedPurchase, seedProfile } = await import("./payment/stubs/supabase.mjs");
const { paystackSignature } = await import("@/lib/paystack/signature");
const { POST: initializePost } = await import("@/app/api/paystack/initialize/route");
const { POST: webhookPost } = await import("@/app/api/paystack/webhook/route");
const { POST: verifyPost } = await import("@/app/api/paystack/verify/route");
const { GET: adminReportGet, POST: adminRecoverPost } = await import(
  "@/app/api/admin/payments/reconciliation/route"
);
const { buildReconciliationReport } = await import("@/lib/paystack/reconciliation");

const OWNER = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";
const ADMIN = "33333333-3333-3333-3333-333333333333";
const MASKED = "whisper.anonymous.app@gmail.com";

let failures = 0;
function ok(name, check) {
  assert.ok(check, name);
  console.log(`  ok   ${name}`);
}
function section(title) {
  console.log(`\n${title}`);
}
function json(handler, body, headers = {}, url = "http://localhost/api/paystack") {
  return handler(
    new Request(url, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "Content-Type": "application/json", ...headers },
    })
  );
}
function signed(event) {
  const body = JSON.stringify(event);
  return { body, signature: paystackSignature(body, process.env.PAYSTACK_SECRET_KEY) };
}
function chargeSuccess({
  reference,
  coins,
  amount,
  region = "ngn",
  userId = null,
  currency = "NGN",
  status = "success",
  email = MASKED,
  id = 4242,
} = {}) {
  return signed({
    event: "charge.success",
    data: {
      id,
      reference,
      amount,
      currency,
      status,
      channel: "card",
      paid_at: "2026-11-19T10:00:00.000Z",
      metadata: { coins, region, ...(userId ? { user_id: userId } : {}) },
      customer: { email },
    },
  });
}
const hook = (body, signature) =>
  json(webhookPost, body, { "x-paystack-signature": signature });

/** Paystack's verify API, as the routes see it. */
function stubPaystack(handler) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return handler(String(url), options);
  };
  return { calls, restore: () => (globalThis.fetch = real) };
}
const verifyReply = (data) =>
  new Response(JSON.stringify({ status: true, message: "ok", data }), { status: 200 });

/* --------------------------------------------------------------------- */
section("1. the server opens the purchase: quantity in, price out");
/* --------------------------------------------------------------------- */
reset();
seedUser("token-owner", OWNER, 0);
{
  const anon = await json(initializePost, { coins: 2000 });
  ok("an unauthenticated purchase request is refused", anon.status === 401);

  const badToken = await json(initializePost, { coins: 2000 }, { Authorization: "Bearer nope" });
  ok("an invalid session is refused", badToken.status === 401);

  const auth = { Authorization: "Bearer token-owner" };

  const below = await json(initializePost, { coins: 99 }, auth);
  const belowBody = await below.json();
  ok("below the 100-coin minimum is refused before anything is created",
    below.status === 400 && /100/.test(belowBody.error) && state.purchases.size === 0);

  const fractional = await json(initializePost, { coins: 1500.5 }, auth);
  ok("a fractional quantity is refused", fractional.status === 400);

  const huge = await json(initializePost, { coins: 1000001 }, auth);
  ok("above the hard per-payment cap is refused", huge.status === 400);

  const started = await json(initializePost, { coins: 2000, region: "ngn" }, auth);
  const opened = await started.json();
  ok("a valid purchase returns a reference and the exact kobo amount",
    started.status === 200
      /* Hyphenated on purpose: Paystack's initialize API documents its
         reference charset as "-", ".", "=" and alphanumerics — see
         tests/payment-sweep-and-return.test.mjs. Older underscore references
         stay redeemable. */
      && /^whisper-/.test(opened.reference)
      && opened.coins === 2000
      && opened.amountKobo === 2000000 // 2,000 coins × ₦10 = ₦20,000
      && opened.currency === "NGN");
  ok("the client is told the masked billing address, not its own email", opened.email === MASKED);

  const row = state.purchases.get(opened.reference);
  ok("a pending purchase record exists server-side before any charge",
    row && row.user_id === OWNER && row.coins === 2000 && row.status === "pending"
      && Number(row.amount_minor_units) === 2000000);

  /* The price list is the profile's, not the request's: a US profile prices
     on the USD list even when the body claims "ngn" (the cheaper list). */
  seedProfile(OWNER, "US");
  const foreign = await json(initializePost, { coins: 2000, region: "ngn" }, auth);
  const foreignBody = await foreign.json();
  /* $0.01/coin × 2,000 = $20, converted at the stubbed 1,600 NGN/USD. */
  ok("the USD list is priced from the server's own rate (stub 1,600)",
    foreign.status === 200 && foreignBody.amountKobo === 3200000
      && state.purchases.get(foreignBody.reference).region === "usd_via_ngn");

  seedProfile(OWNER, "NG");
  const spoofed = await json(initializePost, { coins: 2000, price: 1, amountKobo: 1 }, auth);
  const spoofedBody = await spoofed.json();
  ok("a client-supplied price is ignored entirely", spoofedBody.amountKobo === 2000000);
}

/* --------------------------------------------------------------------- */
section("2. the webhook credits a server-recorded purchase, exactly once");
/* --------------------------------------------------------------------- */
reset();
seedUser("token-owner", OWNER, 5);
{
  const reference = `whisper_${OWNER}_2000_rec001`;
  seedPurchase({ reference, user_id: OWNER, coins: 2000, amount_minor_units: 2000000 });

  const { body, signature } = chargeSuccess({ reference, coins: "2000", amount: 2000000 });
  const first = await hook(body, signature);
  const firstBody = await first.json();
  ok("a signed charge.success credits the recorded quantity",
    first.status === 200 && firstBody.credited === true && firstBody.coins === 2000
      && state.wallets.get(OWNER) === 2005);
  ok("the purchase record is completed, not left pending",
    state.purchases.get(reference).status === "credited"
      && Boolean(state.purchases.get(reference).credited_at));
  ok("the gateway's transaction id is stored for reconciliation",
    state.purchases.get(reference).provider_transaction_id === 4242);

  const replay = await hook(body, signature);
  const replayBody = await replay.json();
  ok("a replayed webhook credits nothing and reports success",
    replay.status === 200 && replayBody.credited === true && replayBody.replay === true
      && state.wallets.get(OWNER) === 2005 && state.credits.length === 1);

  /* The browser's own verify racing the IPN: same reference, same no-op. */
  const stubbed = stubPaystack(() =>
    verifyReply({
      id: 4242,
      reference,
      amount: 2000000,
      currency: "NGN",
      status: "success",
      metadata: { coins: "2000", region: "ngn", user_id: OWNER },
      customer: { email: MASKED },
    })
  );
  try {
    const verify = await json(verifyPost, { reference }, { Authorization: "Bearer token-owner" });
    const verifyBody = await verify.json();
    ok("the fallback verifier agrees and does not double-credit",
      verify.status === 200 && verifyBody.balance === 2005 && verifyBody.replay === true
        && state.wallets.get(OWNER) === 2005 && state.credits.length === 1);
  } finally {
    stubbed.restore();
  }

  /* Concurrent deliveries: five at once, still one credit. (The real
     serialization is the database's advisory lock + replay guard; see
     tests/sql/coin-purchase-records.check.mjs. This asserts the route layer
     does not credit before the database answers.) */
  const burstRef = `whisper_${OWNER}_1000_burst`;
  seedPurchase({ reference: burstRef, user_id: OWNER, coins: 1000, amount_minor_units: 1000000 });
  const burst = chargeSuccess({ reference: burstRef, coins: "1000", amount: 1000000 });
  const before = state.credits.length;
  const results = await Promise.all(
    Array.from({ length: 5 }, () => hook(burst.body, burst.signature).then((r) => r.status))
  );
  ok("five concurrent deliveries credit exactly once",
    results.every((status) => status === 200)
      && state.credits.length === before + 1
      && state.wallets.get(OWNER) === 3005);
}

/* --------------------------------------------------------------------- */
section("3. the webhook refuses what it cannot prove");
/* --------------------------------------------------------------------- */
reset();
seedUser("token-owner", OWNER, 0);
{
  const reference = `whisper_${OWNER}_1500_rec002`;
  seedPurchase({ reference, user_id: OWNER, coins: 1500, amount_minor_units: 1500000 });

  const short = chargeSuccess({ reference, coins: "1500", amount: 100 }); // tampered amount
  const shortRes = await hook(short.body, short.signature);
  const shortBody = await shortRes.json();
  ok("a charge that does not match the recorded amount is acked but not credited",
    shortRes.status === 200 && shortBody.credited === false
      && state.wallets.get(OWNER) === 0 && state.credits.length === 0);

  const wrongCurrency = chargeSuccess({ reference, coins: "1500", amount: 1500000, currency: "USD" });
  const currencyRes = await hook(wrongCurrency.body, wrongCurrency.signature);
  ok("a charge in the wrong currency is refused",
    currencyRes.status === 200 && (await currencyRes.json()).credited === false
      && state.credits.length === 0);

  const forged = await hook(short.body, "0".repeat(128));
  ok("a forged signature is refused before the body is read", forged.status === 401);

  const missing = await json(webhookPost, short.body);
  ok("a missing signature is refused", missing.status === 401);

  /* charge.failed closes the record and credits nothing. */
  const failedReference = `whisper_${OWNER}_1500_rec003`;
  seedPurchase({ reference: failedReference, user_id: OWNER, coins: 1500, amount_minor_units: 1500000 });
  const failed = signed({
    event: "charge.failed",
    data: { reference: failedReference, status: "failed", amount: 1500000, currency: "NGN", gateway_response: "Declined" },
  });
  const failedRes = await hook(failed.body, failed.signature);
  ok("charge.failed closes the purchase without crediting",
    failedRes.status === 200
      && state.purchases.get(failedReference).status === "failed"
      && state.credits.length === 0);

  /* A success after a failure is still honoured: the money is real. */
  const late = chargeSuccess({ reference: failedReference, coins: "1500", amount: 1500000 });
  const lateRes = await hook(late.body, late.signature);
  ok("a later success for the same reference still credits",
    (await lateRes.json()).credited === true && state.wallets.get(OWNER) === 1500);

  /* A transient database failure must be retried by Paystack, not acked. */
  const transientRef = `whisper_${OWNER}_1000_rec004`;
  seedPurchase({ reference: transientRef, user_id: OWNER, coins: 1000, amount_minor_units: 1000000 });
  const transient = chargeSuccess({ reference: transientRef, coins: "1000", amount: 1000000 });
  state.rpcError = "database unavailable";
  const retried = await hook(transient.body, transient.signature);
  ok("a settlement that cannot commit answers 503 so Paystack retries", retried.status === 503);
  state.rpcError = null;
  const recovered = await hook(transient.body, transient.signature);
  ok("the retry credits exactly once",
    (await recovered.json()).credited === true && state.wallets.get(OWNER) === 2500);
}

/* --------------------------------------------------------------------- */
section("4. the fallback verifier is bound to the session, not the reference");
/* --------------------------------------------------------------------- */
reset();
seedUser("token-owner", OWNER, 0);
seedUser("token-other", OTHER, 7);
{
  const reference = `whisper_${OWNER}_1000_rec010`;
  seedPurchase({ reference, user_id: OWNER, coins: 1000, amount_minor_units: 1000000 });

  /* Another signed-in account naming this reference: 403 before Paystack is
     called at all, so a reference cannot be probed. */
  const stubbed = stubPaystack(() => assert.fail("Paystack must not be called for a foreign reference"));
  try {
    const foreign = await json(verifyPost, { reference }, { Authorization: "Bearer token-other" });
    ok("another account cannot verify someone else's purchase", foreign.status === 403);
    ok("…and the gateway was never asked about it", stubbed.calls.length === 0);
  } finally {
    stubbed.restore();
  }

  /* Pending stays pending: no coins, and the reference is kept. */
  let pendingStub = stubPaystack(() => verifyReply({ reference, status: "pending", amount: 1000000, currency: "NGN" }));
  try {
    const pending = await json(verifyPost, { reference }, { Authorization: "Bearer token-owner" });
    const pendingBody = await pending.json();
    ok("a charge still settling answers 202 and credits nothing",
      pending.status === 202 && pendingBody.pending === true && state.wallets.get(OWNER) === 0);
  } finally {
    pendingStub.restore();
  }

  /* Gateway outage is not a failed payment. */
  let outage = stubPaystack(() => new Response("nope", { status: 502 }));
  try {
    const down = await json(verifyPost, { reference }, { Authorization: "Bearer token-owner" });
    ok("a gateway outage is retryable, never a rejection", down.status === 503);
  } finally {
    outage.restore();
  }

  /* Owner: confirmed and credited. */
  let live = stubPaystack(() =>
    verifyReply({
      id: 9001,
      reference,
      amount: 1000000,
      currency: "NGN",
      status: "success",
      channel: "card",
      paid_at: "2026-11-19T09:00:00.000Z",
      metadata: { coins: "1000", region: "ngn", user_id: OWNER },
      customer: { email: MASKED },
    })
  );
  try {
    const good = await json(verifyPost, { reference }, { Authorization: "Bearer token-owner" });
    const goodBody = await good.json();
    ok("the owner's completed payment credits exactly the recorded quantity",
      good.status === 200 && goodBody.success === true && goodBody.coins === 1000
        && goodBody.balance === 1000 && state.wallets.get(OWNER) === 1000);
  } finally {
    live.restore();
  }

  const anon = await json(verifyPost, { reference }, {});
  ok("an unauthenticated verify is refused", anon.status === 401);

  const bad = await json(verifyPost, { reference: "../../etc/passwd" }, { Authorization: "Bearer token-owner" });
  ok("a malformed reference is refused without touching the gateway", bad.status === 400);
}

/* --------------------------------------------------------------------- */
section("5. reconciliation classifies, and never credits");
/* --------------------------------------------------------------------- */
reset();
seedUser("token-owner", OWNER, 0);
{
  const creditedRef = `whisper_${OWNER}_1000_r1`;
  const recoverableRef = `whisper_${OWNER}_2000_r2`;
  const mismatchRef = `whisper_${OWNER}_3000_r3`;
  const orphanRef = "an_unknown_reference";
  const legacyRef = `whisper_${OWNER}_1500_1700000000000`;

  seedPurchase({ reference: creditedRef, user_id: OWNER, coins: 1000, amount_minor_units: 1000000 });
  state.wallets.set(OWNER, 1000);
  state.creditedReferences.add(creditedRef);
  state.credits.push({
    target_user: OWNER,
    payment_reference: creditedRef,
    coin_amount: 1000,
    amount_minor_units: 1000000,
    currency_code: "NGN",
  });
  state.purchases.get(creditedRef).status = "credited";
  state.purchases.get(creditedRef).credited_at = new Date().toISOString();

  seedPurchase({ reference: recoverableRef, user_id: OWNER, coins: 2000, amount_minor_units: 2000000 });
  seedPurchase({ reference: mismatchRef, user_id: OWNER, coins: 3000, amount_minor_units: 3000000 });

  const ledger = await (await import("./payment/stubs/supabase.mjs")).createClient().rpc(
    "coin_payment_reconciliation",
    {}
  );
  const report = await buildReconciliationReport({
    from: "2026-01-01T00:00:00.000Z",
    to: "2026-12-31T00:00:00.000Z",
    ngnPerUsd: 1600,
    ledger: ledger.data,
    transactions: [
      { id: 1, reference: creditedRef, amount: 1000000, currency: "NGN", status: "success", metadata: { coins: "1000", user_id: OWNER }, customer: { email: MASKED } },
      { id: 2, reference: recoverableRef, amount: 2000000, currency: "NGN", status: "success", metadata: { coins: "2000", user_id: OWNER }, customer: { email: MASKED } },
      /* Paystack recorded less than the price the server froze at checkout:
         never auto-recoverable, because the quantity is in doubt. */
      { id: 3, reference: mismatchRef, amount: 2500000, currency: "NGN", status: "success", metadata: { coins: "3000", user_id: OWNER }, customer: { email: MASKED } },
      { id: 4, reference: orphanRef, amount: 500000, currency: "NGN", status: "success", metadata: {}, customer: { email: MASKED } },
      { id: 5, reference: legacyRef, amount: 1500000, currency: "NGN", status: "success", metadata: { coins: "1500" }, customer: { email: MASKED } },
      { id: 6, reference: "declined_charge", amount: 100000, currency: "NGN", status: "failed", metadata: {}, customer: { email: MASKED } },
    ],
  });

  const verdict = (reference) => report.entries.find((entry) => entry.reference === reference)?.verdict;

  ok("a purchase with a matching credit is reported credited", verdict(creditedRef) === "credited");
  ok("a paid purchase with no credit is recoverable", verdict(recoverableRef) === "recoverable");
  ok("…and the report states the path the recovery would take",
    report.entries.find((entry) => entry.reference === recoverableRef)?.path === "purchase");
  /* The recorded amount disagrees with the gateway → never auto-recoverable. */
  ok("a purchase whose amount disagrees with Paystack is ambiguous",
    verdict(mismatchRef) === "ambiguous"
      && report.entries.find((entry) => entry.reference === mismatchRef)?.action === "review");
  ok("a charge with no resolvable owner is ambiguous, never guessed",
    verdict(orphanRef) === "ambiguous");
  ok("a legacy charge with a resolvable owner and price is recoverable",
    verdict(legacyRef) === "recoverable"
      && report.entries.find((entry) => entry.reference === legacyRef)?.path === "legacy");
  ok("a non-successful charge is not a recovery candidate",
    verdict("declined_charge") === "not_successful");
  ok("the report counts what is outstanding",
    report.summary.recoverable === 2
      && report.summary.credited === 1
      && report.summary.ambiguous === 2
      && report.summary.coinsPendingRecovery === 3500);
  ok("reading the report credits nothing",
    state.wallets.get(OWNER) === 1000 && state.credits.length === 1);
}

/* --------------------------------------------------------------------- */
section("6. admin recovery: explicit approval, one reference at a time, audited");
/* --------------------------------------------------------------------- */
reset();
seedUser("token-admin", ADMIN, 0, "admin@whisper.test");
seedUser("token-owner", OWNER, 0);
{
  const paidRef = `whisper_${OWNER}_2000_admin1`;
  const alreadyRef = `whisper_${OWNER}_1000_admin2`;
  seedPurchase({ reference: paidRef, user_id: OWNER, coins: 2000, amount_minor_units: 2000000 });
  seedPurchase({ reference: alreadyRef, user_id: OWNER, coins: 1000, amount_minor_units: 1000000 });
  state.wallets.set(OWNER, 1000);
  state.creditedReferences.add(alreadyRef);
  state.credits.push({
    target_user: OWNER,
    payment_reference: alreadyRef,
    coin_amount: 1000,
    amount_minor_units: 1000000,
    currency_code: "NGN",
  });
  state.purchases.get(alreadyRef).status = "credited";
  state.purchases.get(alreadyRef).credited_at = new Date().toISOString();

  const adminHeaders = { Authorization: "Bearer token-admin", "x-admin-pin": "test-admin-pin" };

  const notAdmin = await json(
    adminRecoverPost,
    { references: [paidRef], confirm: "credit-verified-payments" },
    { Authorization: "Bearer token-owner", "x-admin-pin": "test-admin-pin" }
  );
  ok("a normal account cannot run a recovery", notAdmin.status === 403 || notAdmin.status === 401);

  const noConfirm = await json(adminRecoverPost, { references: [paidRef] }, adminHeaders);
  ok("recovery without the explicit approval literal is refused", noConfirm.status === 400);

  const noReferences = await json(
    adminRecoverPost,
    { references: [], confirm: "credit-verified-payments" },
    adminHeaders
  );
  ok("recovery without named references is refused — nothing is implicit", noReferences.status === 400);

  const stubbed = stubPaystack((url) => {
    if (url.includes("/transaction?") || url.endsWith("/transaction")) {
      return new Response(
        JSON.stringify({
          status: true,
          message: "ok",
          data: [
            {
              id: 9001,
              reference: paidRef,
              amount: 2000000,
              currency: "NGN",
              status: "success",
              metadata: { coins: "2000", region: "ngn", user_id: OWNER },
              customer: { email: MASKED },
            },
          ],
          meta: { page: 1, pageCount: 1, total: 1 },
        }),
        { status: 200 }
      );
    }
    const reference = url.split("/transaction/verify/")[1];
    const amount = reference === paidRef ? 2000000 : 1000000;
    const coins = reference === paidRef ? "2000" : "1000";
    return verifyReply({
      reference,
      amount,
      currency: "NGN",
      status: "success",
      metadata: { coins, region: "ngn", user_id: OWNER },
      customer: { email: MASKED },
    });
  });

  try {
    const recovered = await json(
      adminRecoverPost,
      { references: [paidRef, alreadyRef], confirm: "credit-verified-payments", reason: "test recovery" },
      adminHeaders
    );
    const recoveredBody = await recovered.json();
    ok("the approved reference is credited and the already-settled one replays",
      recovered.status === 200
        && recoveredBody.summary.credited === 1
        && recoveredBody.summary.replayed === 1
        && state.wallets.get(OWNER) === 3000);
    ok("…and the purchase record is completed",
      state.purchases.get(paidRef).status === "credited");
    ok("each recovery is written to the admin audit log",
      state.rpcCalls.some((call) => call.fn === "admin_log"));

    /* Running it again is a replay, not a second credit. */
    const again = await json(
      adminRecoverPost,
      { references: [paidRef], confirm: "credit-verified-payments" },
      adminHeaders
    );
    const againBody = await again.json();
    ok("repeating the recovery credits nothing further",
      againBody.summary.replayed === 1 && state.wallets.get(OWNER) === 3000);

    /* The read-only report: same window, no credit side effects. */
    const reportResponse = await adminReportGet(
      new Request("http://localhost/api/admin/payments/reconciliation?pages=1", {
        method: "GET",
        headers: adminHeaders,
      })
    );
    const reportBody = await reportResponse.json();
    ok("the report is admin-only for reads too",
      reportResponse.status === 200 && Array.isArray(reportBody.entries));
    ok("loading the report credits nothing", state.wallets.get(OWNER) === 3000);

    const unauthorisedRead = await adminReportGet(
      new Request("http://localhost/api/admin/payments/reconciliation", {
        method: "GET",
        headers: { Authorization: "Bearer token-owner", "x-admin-pin": "test-admin-pin" },
      })
    );
    ok("a normal account cannot read the reconciliation report",
      unauthorisedRead.status === 401 || unauthorisedRead.status === 403);
  } finally {
    stubbed.restore();
  }
}

console.log("\nPAYMENT RECOVERY FLOW PASSED");
